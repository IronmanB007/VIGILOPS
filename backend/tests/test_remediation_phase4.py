"""
Comprehensive unit and FastAPI route tests for Phase 4 of VIGILOPS:
Controlled Remediation, Human Approval, Idempotency Guards, and Recovery Verification.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from pydantic import SecretStr

BACKEND_ROOT = Path(__file__).resolve().parents[1]
TESTS_ROOT = Path(__file__).resolve().parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))
if str(TESTS_ROOT) not in sys.path:
    sys.path.insert(0, str(TESTS_ROOT))

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402
from app.security import OPERATOR_API_KEY_HEADER  # noqa: E402
from app.services.approval_service import (  # noqa: E402
    ApprovalConflictError,
    ApprovalPartialFailureError,
    decide_approval,
    parse_utc_iso,
    request_approval,
    to_utc_iso,
)
from app.services.remediation_service import (  # noqa: E402
    RemediationConflictError,
    RemediationPartialFailureError,
    SimulatedActionOutcome,
    execute_incident_remediation,
)
from app.services.simulation_service import launch_simulation  # noqa: E402
from app.services.telemetry_service import generate_post_action_telemetry  # noqa: E402
from app.supabase_client import get_supabase  # noqa: E402
from test_simulation_domain import FakeSupabaseClient, _FakeResponse, _FakeTableQuery  # noqa: E402


class FakePostgrestUniqueViolation(RuntimeError):
    """Simulates PostgreSQL 23505 unique constraint error from PostgREST."""

    def __init__(self, constraint_name: str) -> None:
        self.code = "23505"
        self.message = f'duplicate key value violates unique constraint "{constraint_name}"'
        self.details = f"Key violates partial unique index {constraint_name}."
        super().__init__(self.message)


class FakeTriggerViolation(RuntimeError):
    """Simulates a PostgreSQL trigger exception from 001_initial_schema.sql."""

    def __init__(self, message: str, *, code: str = "P0001") -> None:
        self.code = code
        self.message = message
        self.details = ""
        super().__init__(message)


class _Phase4TableQuery(_FakeTableQuery):
    def __init__(
        self,
        tables: dict[str, list[dict]],
        table_name: str,
        *,
        fault_injector=None,
        skip_precheck_unique_on_insert: set[str] | None = None,
    ) -> None:
        super().__init__(tables, table_name)
        self._update_payload: dict | None = None
        self._fault_injector = fault_injector
        self._skip_precheck = skip_precheck_unique_on_insert or set()

    def update(self, payload: dict) -> _Phase4TableQuery:
        self._op = "update"
        self._update_payload = dict(payload)
        return self

    def _matches(self, row: dict) -> bool:
        ok = all(row.get(col) == val for col, val in self._filters)
        if ok:
            ok = all(row.get(col) in vals for col, vals in self._in_filters)
        return ok

    def _enforce_003_indexes(
        self,
        candidate: dict,
        *,
        exclude_id: str | None = None,
    ) -> None:
        if self._table_name == "approvals" and candidate.get("status") == "pending":
            for existing in self._tables.get("approvals", []):
                if exclude_id and existing.get("id") == exclude_id:
                    continue
                if (
                    existing.get("status") == "pending"
                    and existing.get("incident_id") == candidate.get("incident_id")
                    and existing.get("requested_action_key") == candidate.get("requested_action_key")
                ):
                    raise FakePostgrestUniqueViolation("uq_approvals_pending_incident_action")

        if self._table_name == "runbook_executions":
            if candidate.get("status") in ("queued", "running"):
                for existing in self._tables.get("runbook_executions", []):
                    if exclude_id and existing.get("id") == exclude_id:
                        continue
                    if (
                        existing.get("status") in ("queued", "running")
                        and existing.get("incident_id") == candidate.get("incident_id")
                    ):
                        raise FakePostgrestUniqueViolation("uq_runbook_executions_active_incident")

            if candidate.get("approval_id") is not None and candidate.get("status") in (
                "queued",
                "running",
                "succeeded",
            ):
                for existing in self._tables.get("runbook_executions", []):
                    if exclude_id and existing.get("id") == exclude_id:
                        continue
                    if (
                        existing.get("approval_id") == candidate.get("approval_id")
                        and existing.get("status") in ("queued", "running", "succeeded")
                    ):
                        raise FakePostgrestUniqueViolation("uq_runbook_executions_single_use_approval")

    def _enforce_001_triggers_on_insert(self, record: dict) -> None:
        if self._table_name == "approvals":
            if record.get("status") != "pending":
                raise FakeTriggerViolation("New approvals must be pending.")
            if record.get("decided_at") is not None or record.get("reviewer_identifier"):
                raise FakeTriggerViolation("Pending approvals must not pre-set decision fields.")
            inc = next(
                (i for i in self._tables.get("incidents", []) if i["id"] == record.get("incident_id")),
                None,
            )
            if not inc or inc.get("priority") == "P1" or inc.get("status") == "resolved":
                raise FakeTriggerViolation("P1 or resolved incidents cannot receive approvals.")
            rb = next(
                (r for r in self._tables.get("runbooks", []) if r["id"] == record.get("runbook_id")),
                None,
            )
            if not rb or rb.get("approval_policy") == "human_led_only" or not rb.get("is_active"):
                raise FakeTriggerViolation("Runbook cannot receive approvals.")

        if self._table_name == "runbook_executions":
            if (
                record.get("status") != "queued"
                or record.get("verification_status") != "unverified"
                or record.get("started_at") is not None
                or record.get("completed_at") is not None
                or record.get("verified_at") is not None
                or record.get("execution_result") != {}
                or record.get("verification_result") != {}
                or record.get("rollback_result") != {}
                or record.get("error_message") is not None
            ):
                raise FakeTriggerViolation("Invalid initial runbook_executions state.")
            inc = next(
                (i for i in self._tables.get("incidents", []) if i["id"] == record.get("incident_id")),
                None,
            )
            if not inc or inc.get("priority") == "P1" or inc.get("status") == "resolved":
                raise FakeTriggerViolation("P1 or resolved incidents cannot execute runbooks.")
            rb = next(
                (r for r in self._tables.get("runbooks", []) if r["id"] == record.get("runbook_id")),
                None,
            )
            if not rb or rb.get("approval_policy") == "human_led_only" or not rb.get("is_active"):
                raise FakeTriggerViolation("Runbook cannot execute.")
            if record.get("execution_mode") == "human_approved":
                app_row = next(
                    (a for a in self._tables.get("approvals", []) if a["id"] == record.get("approval_id")),
                    None,
                )
                if not app_row or app_row.get("status") != "approved":
                    raise FakeTriggerViolation("human_approved requires approved approval.")
            elif record.get("execution_mode") == "p4_auto_approved":
                if (
                    record.get("approval_id") is not None
                    or inc.get("priority") != "P4"
                    or not rb.get("auto_executable")
                    or rb.get("risk_level") != "low"
                    or rb.get("approval_policy") != "auto_if_low_risk_p4"
                ):
                    raise FakeTriggerViolation("p4_auto_approved guard failed.")

    def _enforce_001_triggers_on_update(self, old: dict, new: dict) -> None:
        if self._table_name == "incidents":
            if old.get("status") == "resolved":
                raise FakeTriggerViolation(
                    f"Resolved incident ({old.get('id')}) is immutable; create a new incident for recurring issues"
                )
            if new.get("status") == "resolved":
                execs = [
                    e
                    for e in self._tables.get("runbook_executions", [])
                    if e.get("incident_id") == new.get("id")
                ]
                if any(e.get("status") in ("queued", "running") for e in execs):
                    raise FakeTriggerViolation("Cannot resolve incident while a runbook execution is queued or running")
                if any(e.get("status") == "succeeded" and e.get("verification_status") == "unverified" for e in execs):
                    raise FakeTriggerViolation(
                        "Cannot resolve incident while a succeeded runbook execution remains unverified"
                    )
                if not new.get("recovery_verified") or not new.get("recovery_verified_at") or not new.get("resolved_at"):
                    raise FakeTriggerViolation("Resolved incident requires recovery_verified and timestamps.")
                det = parse_utc_iso(new.get("detected_at"))
                ver = parse_utc_iso(new.get("recovery_verified_at"))
                res = parse_utc_iso(new.get("resolved_at"))
                if det and ver and res and not (det <= ver <= res):
                    raise FakeTriggerViolation("Invalid resolution timestamps ordering.")

        if self._table_name == "approvals":
            if old.get("status") in ("approved", "rejected", "expired"):
                raise FakeTriggerViolation("Terminal approval is immutable.")
            if new.get("status") in ("approved", "rejected"):
                if not new.get("reviewer_identifier") or not new.get("decided_at"):
                    raise FakeTriggerViolation("Decision requires reviewer_identifier and decided_at.")

        if self._table_name == "runbook_executions":
            old_status = old.get("status")
            new_status = new.get("status")
            if old_status == "queued" and new_status not in ("queued", "running", "cancelled"):
                raise FakeTriggerViolation(f"Invalid transition {old_status} -> {new_status}")
            if old_status == "running" and new_status not in ("running", "succeeded", "failed", "cancelled"):
                raise FakeTriggerViolation(f"Invalid transition {old_status} -> {new_status}")
            if old_status in ("succeeded", "failed", "cancelled") and new_status != old_status:
                raise FakeTriggerViolation(f"Terminal status {old_status} immutable.")
            if new_status in ("failed", "cancelled") and not new.get("completed_at"):
                raise FakeTriggerViolation("Failed or cancelled execution requires completed_at.")
            if new_status == "succeeded" and (not new.get("started_at") or not new.get("completed_at")):
                raise FakeTriggerViolation("Succeeded execution requires started_at and completed_at.")
            if new.get("verification_status") in ("passed", "failed"):
                if (
                    new_status not in ("succeeded", "failed")
                    or not new.get("completed_at")
                    or not new.get("verified_at")
                    or not new.get("verification_result")
                ):
                    raise FakeTriggerViolation("Verification status requires non-empty verification_result and verified_at.")
                if new.get("verification_status") == "passed" and new_status != "succeeded":
                    raise FakeTriggerViolation("Verification passed requires status succeeded.")

    def execute(self) -> _FakeResponse:
        if self._fault_injector is not None:
            self._fault_injector(self._table_name, self._op)

        if self._op == "select" and self._table_name in self._skip_precheck:
            # Used explicitly in 23505 / DB-trigger race tests to bypass service pre-checks
            if any(col in ("status", "approval_id", "incident_id") for col, _ in self._filters) or any(
                col in ("status", "approval_id", "incident_id") for col, _ in self._in_filters
            ):
                return _FakeResponse([], count=0 if self._want_count else None)

        if self._op == "insert":
            assert self._payload is not None
            now_iso = to_utc_iso(datetime.now(timezone.utc))
            record = dict(self._payload)
            record.setdefault("id", str(uuid4()))
            record.setdefault("created_at", now_iso)
            record.setdefault("updated_at", now_iso)
            if self._table_name == "incidents":
                for existing in self._tables.setdefault("incidents", []):
                    if existing["incident_key"] == record["incident_key"]:
                        raise FakePostgrestUniqueViolation("incidents_incident_key_key")
            self._enforce_001_triggers_on_insert(record)
            self._enforce_003_indexes(record)
            self._tables.setdefault(self._table_name, []).append(record)
            return _FakeResponse([dict(record)])

        if self._op == "update":
            assert self._update_payload is not None
            rows = self._tables.setdefault(self._table_name, [])
            updated_rows: list[dict] = []
            now_iso = to_utc_iso(datetime.now(timezone.utc))
            for row in rows:
                if self._matches(row):
                    candidate = dict(row)
                    candidate.update(self._update_payload)
                    candidate["updated_at"] = now_iso
                    self._enforce_001_triggers_on_update(row, candidate)
                    self._enforce_003_indexes(candidate, exclude_id=row.get("id"))
                    row.update(candidate)
                    updated_rows.append(dict(row))
            return _FakeResponse(updated_rows)

        return super().execute()


class Phase4FakeSupabaseClient(FakeSupabaseClient):
    """
    Phase-4-aware in-memory Supabase stub with full 002 seeded runbooks,
    001 trigger invariants, 003 partial unique indexes, and failure injection.
    """

    def __init__(self) -> None:
        super().__init__()
        self.tables["approvals"] = []
        self.tables["runbook_executions"] = []
        self.fail_rules: list[tuple[str, str, int]] = []
        self.skip_precheck_tables: set[str] = set()

        # Enrich seeded runbooks with exact 002 allowed_parameters, verification_steps, rollback_steps.
        seeded_enrichments = {
            "RB-CPU-001": {
                "allowlisted_actions": [
                    {
                        "action_key": "mitigate_test_workload",
                        "summary": "Throttle or drain runaway synthetic test workload on Payment API",
                        "auto_executable": False,
                        "allowed_parameters": {"service_slug": ["payment-api"], "mode": ["throttle", "drain"]},
                    }
                ],
                "rollback_steps": [
                    "Restore normal Payment API worker concurrency limits if traffic drops below baseline.",
                    "Re-enable paused non-critical background jobs once CPU remains under 65%.",
                ],
                "verification_steps": [
                    {"metric": "cpu_utilization_pct", "operator": "<", "threshold": 65.0, "label": "CPU utilization < 65%"},
                    {"metric": "avg_latency_ms", "operator": "<", "threshold": 350.0, "label": "API latency < 350 ms"},
                    {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Payment API operational"},
                ],
            },
            "RB-DISK-001": {
                "allowlisted_actions": [
                    {
                        "action_key": "cleanup_simulated_logs",
                        "summary": "Rotate and prune diagnostic log segments on Inventory Database",
                        "auto_executable": False,
                        "allowed_parameters": {
                            "service_slug": ["inventory-database"],
                            "target_scope": ["simulated_diagnostic_logs"],
                        },
                    }
                ],
                "rollback_steps": [
                    "Verify database write-ahead logging and diagnostic log rotation remain healthy.",
                    "Escalate to storage team for volume expansion if disk utilization rebounds above 80%.",
                ],
                "verification_steps": [
                    {"metric": "disk_utilization_pct", "operator": "<", "threshold": 75.0, "label": "Disk utilization < 75%"},
                    {"metric": "write_latency_ms", "operator": "<", "threshold": 100.0, "label": "Database write latency < 100 ms"},
                    {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Inventory Database operational"},
                ],
            },
            "RB-SVC-001": {
                "allowlisted_actions": [
                    {
                        "action_key": "restart_managed_service",
                        "summary": "Human-led managed restart of Authentication Service",
                        "auto_executable": False,
                        "allowed_parameters": {
                            "service_slug": ["authentication-service"],
                            "strategy": ["graceful_restart"],
                        },
                    }
                ],
                "rollback_steps": [
                    "Capture thread dump and socket diagnostics before rollback or failover.",
                    "Fail over authentication traffic or escalate to Identity & Access on-call lead.",
                ],
                "verification_steps": [
                    {"metric": "health_check_passing", "operator": "==", "threshold": True, "label": "Health-check probes passing"},
                    {"metric": "error_rate_pct", "operator": "<", "threshold": 1.0, "label": "Connection error rate < 1%"},
                    {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Authentication Service operational"},
                ],
            },
            "RB-MEM-001": {
                "allowlisted_actions": [
                    {
                        "action_key": "mitigate_test_workload",
                        "summary": "Shed and drain synthetic test workload to relieve Application Server memory pressure",
                        "auto_executable": False,
                        "allowed_parameters": {"service_slug": ["application-server"], "mode": ["drain", "throttle"]},
                    }
                ],
                "rollback_steps": [
                    "Restore worker pool admission limits once memory headroom stabilizes below 70%.",
                    "Trigger diagnostic heap capture and escalate if memory pressure recurs.",
                ],
                "verification_steps": [
                    {"metric": "memory_utilization_pct", "operator": "<", "threshold": 70.0, "label": "Memory utilization < 70%"},
                    {"metric": "avg_latency_ms", "operator": "<", "threshold": 350.0, "label": "Response latency < 350 ms"},
                    {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Application Server operational"},
                ],
            },
            "RB-API-001": {
                "allowlisted_actions": [
                    {
                        "action_key": "mitigate_simulated_traffic",
                        "summary": "Apply bounded traffic-shaping policy to simulated burst traffic on Payment API",
                        "auto_executable": True,
                        "allowed_parameters": {
                            "service_slug": ["payment-api"],
                            "mode": ["rate_limit_burst", "shed_synthetic_load"],
                        },
                    }
                ],
                "rollback_steps": [
                    "Remove temporary burst rate-limit shaping policy if legitimate traffic is throttled.",
                    "Escalate to Payments Platform on-call engineer if latency stays above 350 ms.",
                ],
                "verification_steps": [
                    {"metric": "avg_latency_ms", "operator": "<", "threshold": 350.0, "label": "Average API latency < 350 ms"},
                    {"metric": "queue_depth", "operator": "<", "threshold": 30, "label": "Request queue depth < 30"},
                    {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Payment API operational"},
                ],
            },
        }
        for rb in self.tables["runbooks"]:
            rb.update(seeded_enrichments[rb["code"]])

    def fail_on(
        self,
        table_name: str,
        op: str,
        *,
        remaining: int = 1,
        exc: Exception | None = None,
    ) -> None:
        self.fail_rules.append((table_name, op, remaining, exc))

    def _check_fault(self, table_name: str, op: str) -> None:
        for idx, (t_name, t_op, count, exc) in enumerate(self.fail_rules):
            if t_name == table_name and t_op == op and count > 0:
                if count == 1:
                    self.fail_rules.pop(idx)
                else:
                    self.fail_rules[idx] = (t_name, t_op, count - 1, exc)
                if exc is not None:
                    raise exc
                raise RuntimeError(f"Simulated Supabase {op} failure on {table_name}.")

    def table(self, name: str) -> _Phase4TableQuery:
        return _Phase4TableQuery(
            self.tables,
            name,
            fault_injector=self._check_fault,
            skip_precheck_unique_on_insert=self.skip_precheck_tables,
        )


class Phase4RemediationRouteAndDomainTests(unittest.TestCase):
    def setUp(self) -> None:
        self.db = Phase4FakeSupabaseClient()
        app.dependency_overrides[get_supabase] = lambda: self.db
        self.client = TestClient(app)
        self.headers = {OPERATOR_API_KEY_HEADER: "phase4-op-secret"}

    def tearDown(self) -> None:
        app.dependency_overrides.clear()

    def _make_p4_api_latency_incident(self) -> dict:
        launch_simulation(self.db, "api_latency")
        inc = self.db.tables["incidents"][-1]
        # Downgrade simulated snapshot priority cleanly to P4 for P4 auto-execution tests
        inc["priority"] = "P4"
        inc["telemetry_evidence"]["policy_mode"] = "p4_auto_approved"
        inc["telemetry_evidence"]["requires_human_approval"] = False
        inc["telemetry_evidence"]["auto_execution_permitted"] = True
        return inc

    def test_auth_required_on_all_phase4_endpoints(self) -> None:
        fake_id = str(uuid4())
        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            endpoints = [
                ("POST", f"/api/v1/incidents/{fake_id}/approvals", {"action_key": "mitigate_test_workload", "requested_by": "op1"}),
                ("GET", "/api/v1/approvals", None),
                ("GET", f"/api/v1/incidents/{fake_id}/approvals", None),
                ("POST", f"/api/v1/approvals/{fake_id}/decision", {"decision": "approve", "reviewer_identifier": "rev1"}),
                ("POST", f"/api/v1/incidents/{fake_id}/remediate", {"action_key": "mitigate_test_workload", "triggered_by": "op1"}),
                ("GET", f"/api/v1/incidents/{fake_id}/executions", None),
                ("POST", f"/api/v1/incidents/{fake_id}/resolve", {"resolved_by": "op1", "recovery_verified": True, "resolution_notes": "Verified manual recovery complete."}),
                ("POST", f"/api/v1/incidents/{fake_id}/escalate", {"escalated_by": "op1", "reason": "Manual escalation needed."}),
            ]
            for method, path, body in endpoints:
                if method == "GET":
                    resp = self.client.get(path)
                else:
                    resp = self.client.post(path, json=body)
                self.assertEqual(resp.status_code, 401, f"{method} {path} returned {resp.status_code}")

    def test_p1_blocks_approval_and_remediation_but_allows_verified_manual_resolve(self) -> None:
        launched = launch_simulation(self.db, "service_unavailable")
        incident_id = launched["incident"]["id"]
        self.assertEqual(launched["incident"]["priority"], "P1")

        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            app_resp = self.client.post(
                f"/api/v1/incidents/{incident_id}/approvals",
                headers=self.headers,
                json={
                    "action_key": "restart_managed_service",
                    "action_parameters": {"service_slug": "authentication-service", "strategy": "graceful_restart"},
                    "requested_by": "alice.ops",
                },
            )
            self.assertEqual(app_resp.status_code, 403)
            self.assertEqual(len(self.db.tables["approvals"]), 0)

            rem_resp = self.client.post(
                f"/api/v1/incidents/{incident_id}/remediate",
                headers=self.headers,
                json={
                    "action_key": "restart_managed_service",
                    "action_parameters": {"service_slug": "authentication-service", "strategy": "graceful_restart"},
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(rem_resp.status_code, 403)
            self.assertEqual(len(self.db.tables["runbook_executions"]), 0)

            # High CPU P1 must also block approvals and remediation
            high_cpu = launch_simulation(self.db, "high_cpu")
            p1_cpu_id = high_cpu["incident"]["id"]
            self.assertEqual(
                self.client.post(
                    f"/api/v1/incidents/{p1_cpu_id}/approvals",
                    headers=self.headers,
                    json={"action_key": "mitigate_test_workload", "requested_by": "alice.ops"},
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.post(
                    f"/api/v1/incidents/{p1_cpu_id}/remediate",
                    headers=self.headers,
                    json={"action_key": "mitigate_test_workload", "triggered_by": "alice.ops"},
                ).status_code,
                403,
            )

            # P1 manual resolution rejected when recovery_verified=False or notes too short
            bad_res = self.client.post(
                f"/api/v1/incidents/{incident_id}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "incident.commander",
                    "recovery_verified": False,
                    "resolution_notes": "Restarted service manually and checked health probes.",
                },
            )
            self.assertEqual(bad_res.status_code, 422)

            short_res = self.client.post(
                f"/api/v1/incidents/{incident_id}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "incident.commander",
                    "recovery_verified": True,
                    "resolution_notes": "fixed",
                },
            )
            self.assertEqual(short_res.status_code, 422)

            # P1 verified manual resolution succeeds
            ok_res = self.client.post(
                f"/api/v1/incidents/{incident_id}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "incident.commander",
                    "recovery_verified": True,
                    "resolution_notes": "Human commander restarted auth service and confirmed 3/3 probes passing.",
                },
            )
            self.assertEqual(ok_res.status_code, 200, ok_res.text)
            body = ok_res.json()
            self.assertEqual(body["incident"]["status"], "resolved")
            self.assertTrue(body["incident"]["recovery_verified"])
            self.assertIsNotNone(body["incident"]["resolved_at"])

            # Resolved incident cannot be resolved or escalated again
            self.assertEqual(
                self.client.post(
                    f"/api/v1/incidents/{incident_id}/escalate",
                    headers=self.headers,
                    json={"escalated_by": "alice.ops", "reason": "Too late escalation"},
                ).status_code,
                409,
            )

    def test_p2_p3_approval_lifecycle_and_verified_recovery(self) -> None:
        launched = launch_simulation(self.db, "low_disk")
        incident_id = launched["incident"]["id"]
        self.assertEqual(launched["incident"]["priority"], "P2")

        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            # P2 remediation without approval fails with 403
            no_app = self.client.post(
                f"/api/v1/incidents/{incident_id}/remediate",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(no_app.status_code, 403)

            # Create approval request
            req_resp = self.client.post(
                f"/api/v1/incidents/{incident_id}/approvals",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "requested_by": "alice.ops",
                    "justification": "Disk at 97.2%; prune simulated diagnostic log segments.",
                },
            )
            self.assertEqual(req_resp.status_code, 200, req_resp.text)
            approval_id = req_resp.json()["approval"]["id"]
            self.assertEqual(req_resp.json()["approval"]["status"], "pending")
            self.assertEqual(req_resp.json()["incident"]["status"], "awaiting_approval")

            # Pending approval cannot authorize remediation yet
            pending_rem = self.client.post(
                f"/api/v1/incidents/{incident_id}/remediate",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "approval_id": approval_id,
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(pending_rem.status_code, 409)

            # Duplicate pending approval returns 409 Conflict
            dup_resp = self.client.post(
                f"/api/v1/incidents/{incident_id}/approvals",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "requested_by": "bob.ops",
                },
            )
            self.assertEqual(dup_resp.status_code, 409)

            # List approvals globally and per incident
            list_global = self.client.get("/api/v1/approvals?status=pending", headers=self.headers)
            self.assertEqual(list_global.status_code, 200)
            self.assertEqual(list_global.json()["total"], 1)

            list_inc = self.client.get(f"/api/v1/incidents/{incident_id}/approvals", headers=self.headers)
            self.assertEqual(list_inc.status_code, 200)
            self.assertEqual(list_inc.json()["total"], 1)

            # Human approves request
            dec_resp = self.client.post(
                f"/api/v1/approvals/{approval_id}/decision",
                headers=self.headers,
                json={
                    "decision": "approve",
                    "reviewer_identifier": "lead.sre",
                    "decision_notes": "Approved log cleanup after checking WAL safety.",
                },
            )
            self.assertEqual(dec_resp.status_code, 200, dec_resp.text)
            self.assertEqual(dec_resp.json()["approval"]["status"], "approved")
            self.assertEqual(dec_resp.json()["incident"]["status"], "triaging")

            # Re-deciding an approved approval returns 409 Conflict
            redecide = self.client.post(
                f"/api/v1/approvals/{approval_id}/decision",
                headers=self.headers,
                json={"decision": "reject", "reviewer_identifier": "other.sre"},
            )
            self.assertEqual(redecide.status_code, 409)

            # Parameter mismatch against approved scope returns 409
            mismatch_param = self.client.post(
                f"/api/v1/incidents/{incident_id}/remediate",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {},
                    "approval_id": approval_id,
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(mismatch_param.status_code, 409)

            # Execute controlled remediation with approved approval_id
            rem_resp = self.client.post(
                f"/api/v1/incidents/{incident_id}/remediate",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "approval_id": approval_id,
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(rem_resp.status_code, 200, rem_resp.text)
            body = rem_resp.json()
            self.assertTrue(body["simulated"])
            self.assertTrue(body["recovered"])
            self.assertEqual(body["execution"]["execution_mode"], "human_approved")
            self.assertEqual(body["execution"]["status"], "succeeded")
            self.assertEqual(body["execution"]["verification_status"], "passed")
            self.assertTrue(body["verification"]["passed"])
            self.assertEqual(len(body["verification"]["checks"]), 3)
            self.assertEqual(body["incident"]["status"], "resolved")
            self.assertTrue(body["incident"]["recovery_verified"])
            # Original fault metrics preserved alongside post_action_metrics
            self.assertEqual(body["incident"]["telemetry_evidence"]["fault_metrics"]["disk_used_pct"], 97.2)
            self.assertLess(body["incident"]["telemetry_evidence"]["post_action_metrics"]["disk_used_pct"], 75.0)
            self.assertEqual(len(body["incident"]["telemetry_evidence"]["telemetry_series"]), 6)

            # Execution history endpoint returns recorded execution
            exec_list = self.client.get(f"/api/v1/incidents/{incident_id}/executions", headers=self.headers)
            self.assertEqual(exec_list.status_code, 200)
            self.assertEqual(exec_list.json()["total"], 1)

            # Replaying the consumed approval fails with 409
            replay_resp = self.client.post(
                f"/api/v1/incidents/{incident_id}/remediate",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "approval_id": approval_id,
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(replay_resp.status_code, 409)

    def test_approval_rejection_expiry_cross_incident_and_version_drift(self) -> None:
        # 1. Rejection blocks remediation
        mem_inc = launch_simulation(self.db, "high_memory")["incident"]
        t0 = datetime(2026, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        req1 = request_approval(
            self.db,
            mem_inc["id"],
            action_key="mitigate_test_workload",
            action_parameters={"service_slug": "application-server", "mode": "drain"},
            requested_by="alice.ops",
            now=t0,
        )
        rejected = decide_approval(
            self.db,
            req1["approval"]["id"],
            decision="reject",
            reviewer_identifier="lead.sre",
            decision_notes="Hold drain until batch window completes.",
            now=t0 + timedelta(minutes=2),
        )
        self.assertEqual(rejected["approval"]["status"], "rejected")
        self.assertEqual(rejected["incident"]["status"], "triaging")
        with self.assertRaises(RemediationConflictError):
            execute_incident_remediation(
                self.db,
                mem_inc["id"],
                action_key="mitigate_test_workload",
                action_parameters={"service_slug": "application-server", "mode": "drain"},
                approval_id=req1["approval"]["id"],
                triggered_by="alice.ops",
                now=t0 + timedelta(minutes=3),
            )

        # 2. Expired pending approval transitions to expired & blocks approval
        req2 = request_approval(
            self.db,
            mem_inc["id"],
            action_key="mitigate_test_workload",
            action_parameters={"service_slug": "application-server", "mode": "throttle"},
            requested_by="alice.ops",
            expires_in_minutes=5,
            now=t0 + timedelta(minutes=4),
        )
        with self.assertRaises(ApprovalConflictError):
            decide_approval(
                self.db,
                req2["approval"]["id"],
                decision="approve",
                reviewer_identifier="lead.sre",
                now=t0 + timedelta(minutes=15),
            )
        expired_row = next(a for a in self.db.tables["approvals"] if a["id"] == req2["approval"]["id"])
        self.assertEqual(expired_row["status"], "expired")

        # 3. Cross-incident approval rejected & runbook version drift rejected
        mem_inc_2 = launch_simulation(self.db, "high_memory")["incident"]
        req3 = request_approval(
            self.db,
            mem_inc["id"],
            action_key="mitigate_test_workload",
            action_parameters={"service_slug": "application-server", "mode": "throttle"},
            requested_by="alice.ops",
            now=t0 + timedelta(minutes=20),
        )
        dec3 = decide_approval(
            self.db,
            req3["approval"]["id"],
            decision="approve",
            reviewer_identifier="lead.sre",
            now=t0 + timedelta(minutes=21),
        )
        with self.assertRaises(RemediationConflictError):
            execute_incident_remediation(
                self.db,
                mem_inc_2["id"],
                action_key="mitigate_test_workload",
                action_parameters={"service_slug": "application-server", "mode": "throttle"},
                approval_id=dec3["approval"]["id"],
                triggered_by="alice.ops",
                now=t0 + timedelta(minutes=22),
            )

        # Bump RB-MEM-001 version -> old approved approval must fail on version drift
        mem_rb = next(r for r in self.db.tables["runbooks"] if r["code"] == "RB-MEM-001")
        mem_rb["version"] = 2
        with self.assertRaises(RemediationConflictError):
            execute_incident_remediation(
                self.db,
                mem_inc["id"],
                action_key="mitigate_test_workload",
                action_parameters={"service_slug": "application-server", "mode": "throttle"},
                approval_id=dec3["approval"]["id"],
                triggered_by="alice.ops",
                now=t0 + timedelta(minutes=22),
            )

    def test_p4_auto_execution_allowed_and_ineligible_cases(self) -> None:
        p4_inc = self._make_p4_api_latency_incident()

        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            # Eligible P4 auto-execution succeeds without approval_id
            resp = self.client.post(
                f"/api/v1/incidents/{p4_inc['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"service_slug": "payment-api", "mode": "rate_limit_burst"},
                    "triggered_by": "vigilops-auto-policy",
                },
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            body = resp.json()
            self.assertEqual(body["execution"]["execution_mode"], "p4_auto_approved")
            self.assertIsNone(body["execution"]["approval_id"])
            self.assertEqual(body["execution"]["status"], "succeeded")
            self.assertEqual(body["execution"]["verification_status"], "passed")
            self.assertEqual(body["incident"]["status"], "resolved")

            # Ineligible P4 (low_disk uses approval_required medium-risk runbook) -> 403 without approval
            disk_p4 = launch_simulation(self.db, "low_disk")["incident"]
            self.db.tables["incidents"][-1]["priority"] = "P4"
            blocked = self.client.post(
                f"/api/v1/incidents/{disk_p4['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "triggered_by": "vigilops-auto-policy",
                },
            )
            self.assertEqual(blocked.status_code, 403)

            # Ineligible P4 when RB-API-001 action auto_executable is disabled -> 403
            p4_inc_2 = launch_simulation(self.db, "api_latency")["incident"]
            self.db.tables["incidents"][-1]["priority"] = "P4"
            api_rb = next(r for r in self.db.tables["runbooks"] if r["code"] == "RB-API-001")
            api_rb["allowlisted_actions"][0]["auto_executable"] = False
            blocked_2 = self.client.post(
                f"/api/v1/incidents/{p4_inc_2['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"service_slug": "payment-api", "mode": "rate_limit_burst"},
                    "triggered_by": "vigilops-auto-policy",
                },
            )
            self.assertEqual(blocked_2.status_code, 403)

    def test_arbitrary_action_parameter_injection_and_extra_fields_rejected(self) -> None:
        p4_inc = self._make_p4_api_latency_incident()

        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            # Arbitrary action rejected 422 and logged as denied
            bad_action = self.client.post(
                f"/api/v1/incidents/{p4_inc['id']}/remediate",
                headers=self.headers,
                json={"action_key": "arbitrary_shell_exec", "triggered_by": "alice.ops"},
            )
            self.assertEqual(bad_action.status_code, 422)

            # Disallowed parameter key rejected 422
            bad_param_key = self.client.post(
                f"/api/v1/incidents/{p4_inc['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"command": "rm -rf /"},
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(bad_param_key.status_code, 422)

            # Disallowed parameter value rejected 422
            bad_param_val = self.client.post(
                f"/api/v1/incidents/{p4_inc['id']}/approvals",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"mode": "drop_all_traffic"},
                    "requested_by": "alice.ops",
                },
            )
            self.assertEqual(bad_param_val.status_code, 422)

            # Client attempting to override policy fields rejected by extra="forbid" (422)
            override_attempt = self.client.post(
                f"/api/v1/incidents/{p4_inc['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "triggered_by": "alice.ops",
                    "priority": "P4",
                    "execution_mode": "p4_auto_approved",
                },
            )
            self.assertEqual(override_attempt.status_code, 422)

            denied_audits = [a for a in self.db.tables["audit_logs"] if a["outcome"] == "denied"]
            self.assertGreaterEqual(len(denied_audits), 3)

    def test_failed_verification_escalates_and_failed_action_marks_failed(self) -> None:
        # 1. Execution succeeds, verification fails -> incident escalated, never resolved
        p4_unrecovered = self._make_p4_api_latency_incident()

        def failing_telemetry_collector(**kwargs):
            return generate_post_action_telemetry(
                scenario_key=kwargs["scenario_key"],
                service_slug=kwargs["service_slug"],
                service_name=kwargs["service_name"],
                incident_key=kwargs["incident_key"],
                action_key=kwargs["action_key"],
                prior_series=kwargs["prior_series"],
                verified_at=kwargs["verified_at"],
                recovered=False,
            )

        res_unrec = execute_incident_remediation(
            self.db,
            p4_unrecovered["id"],
            action_key="mitigate_simulated_traffic",
            action_parameters={"service_slug": "payment-api", "mode": "rate_limit_burst"},
            approval_id=None,
            triggered_by="vigilops-auto-policy",
            telemetry_collector=failing_telemetry_collector,
        )
        self.assertFalse(res_unrec["recovered"])
        self.assertEqual(res_unrec["execution"]["status"], "succeeded")
        self.assertEqual(res_unrec["execution"]["verification_status"], "failed")
        self.assertFalse(res_unrec["verification"]["passed"])
        self.assertGreaterEqual(len(res_unrec["verification"]["failed_checks"]), 1)
        self.assertGreaterEqual(len(res_unrec["verification"]["rollback_steps"]), 1)
        self.assertEqual(res_unrec["incident"]["status"], "escalated")
        self.assertFalse(res_unrec["incident"]["recovery_verified"])

        # 2. Execution itself fails -> execution failed, incident failed, never resolved
        p4_fail_exec = self._make_p4_api_latency_incident()

        def failing_executor(*_args):
            return SimulatedActionOutcome(
                succeeded=False,
                summary="[SIMULATED] Rate limiter policy rejected by simulated target agent.",
                details={"simulated": True, "exit_state": "error"},
                error_message="Simulated rate-limit agent returned timeout.",
            )

        res_fail = execute_incident_remediation(
            self.db,
            p4_fail_exec["id"],
            action_key="mitigate_simulated_traffic",
            action_parameters={"service_slug": "payment-api", "mode": "shed_synthetic_load"},
            approval_id=None,
            triggered_by="vigilops-auto-policy",
            action_executor=failing_executor,
        )
        self.assertFalse(res_fail["recovered"])
        self.assertIsNone(res_fail["verification"])
        self.assertEqual(res_fail["execution"]["status"], "failed")
        self.assertEqual(res_fail["execution"]["verification_status"], "unverified")
        self.assertEqual(res_fail["incident"]["status"], "failed")
        self.assertFalse(res_fail["incident"]["recovery_verified"])

    def test_23505_unique_index_guards_and_concurrent_execution_conflict(self) -> None:
        disk_inc = launch_simulation(self.db, "low_disk")["incident"]

        # Simulate DB-level race on uq_approvals_pending_incident_action by bypassing service pre-check
        request_approval(
            self.db,
            disk_inc["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            requested_by="alice.ops",
        )
        self.db.skip_precheck_tables.add("approvals")
        with self.assertRaises(ApprovalConflictError):
            request_approval(
                self.db,
                disk_inc["id"],
                action_key="cleanup_simulated_logs",
                action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
                requested_by="bob.ops",
            )
        self.db.skip_precheck_tables.clear()

        # Simulate active queued/running execution blocking concurrent execution (003 index)
        p4_inc = self._make_p4_api_latency_incident()
        rb_api = next(r for r in self.db.tables["runbooks"] if r["code"] == "RB-API-001")
        self.db.tables["runbook_executions"].append(
            {
                "id": str(uuid4()),
                "incident_id": p4_inc["id"],
                "runbook_id": rb_api["id"],
                "runbook_version": 1,
                "approval_id": None,
                "execution_mode": "p4_auto_approved",
                "action_key": "mitigate_simulated_traffic",
                "action_parameters": {},
                "status": "running",
                "verification_status": "unverified",
                "triggered_by": "op1",
                "target_agent_identifier": "payment-api-01",
                "execution_result": {},
                "verification_result": {},
                "rollback_result": {},
                "error_message": None,
                "queued_at": to_utc_iso(datetime.now(timezone.utc)),
                "started_at": to_utc_iso(datetime.now(timezone.utc)),
                "completed_at": None,
                "verified_at": None,
                "created_at": to_utc_iso(datetime.now(timezone.utc)),
                "updated_at": to_utc_iso(datetime.now(timezone.utc)),
            }
        )
        # Pre-check blocks with 409
        with self.assertRaises(RemediationConflictError):
            execute_incident_remediation(
                self.db,
                p4_inc["id"],
                action_key="mitigate_simulated_traffic",
                action_parameters={},
                approval_id=None,
                triggered_by="op2",
            )
        # Bypass pre-check to test DB 23505 uq_runbook_executions_active_incident catch path directly
        self.db.skip_precheck_tables.add("runbook_executions")
        with self.assertRaises(RemediationConflictError):
            execute_incident_remediation(
                self.db,
                p4_inc["id"],
                action_key="mitigate_simulated_traffic",
                action_parameters={},
                approval_id=None,
                triggered_by="op2",
            )
        self.db.skip_precheck_tables.clear()

    def test_partial_database_write_failures_raise_502_and_surface_exact_step(self) -> None:
        # 1. Approval created, incident_events insert fails -> ApprovalPartialFailureError / 502
        disk_inc = launch_simulation(self.db, "low_disk")["incident"]
        self.db.fail_on("incident_events", "insert", remaining=1)
        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            resp = self.client.post(
                f"/api/v1/incidents/{disk_inc['id']}/approvals",
                headers=self.headers,
                json={
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {
                        "service_slug": "inventory-database",
                        "target_scope": "simulated_diagnostic_logs",
                    },
                    "requested_by": "alice.ops",
                },
            )
            self.assertEqual(resp.status_code, 502)

        # 2. Remediation execution created, runbook_executions update fails -> RemediationPartialFailureError + compensation + failure audit
        p4_inc = self._make_p4_api_latency_incident()
        self.db.fail_on("runbook_executions", "update", remaining=1)
        with self.assertRaises(RemediationPartialFailureError) as exc_ctx:
            execute_incident_remediation(
                self.db,
                p4_inc["id"],
                action_key="mitigate_simulated_traffic",
                action_parameters={"service_slug": "payment-api", "mode": "rate_limit_burst"},
                approval_id=None,
                triggered_by="vigilops-auto-policy",
            )
        self.assertEqual(exc_ctx.exception.failed_step, "runbook_executions_running")
        self.assertTrue(exc_ctx.exception.compensation_attempted)
        self.assertTrue(exc_ctx.exception.compensation_succeeded)
        self.assertEqual(exc_ctx.exception.execution_status, "cancelled")
        error_audits = [a for a in self.db.tables["audit_logs"] if a["outcome"] == "error"]
        self.assertEqual(len(error_audits), 1)

    def test_escalate_endpoint_persists_escalation_and_blocks_while_executing(self) -> None:
        cpu_inc = launch_simulation(self.db, "high_cpu")["incident"]
        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            resp = self.client.post(
                f"/api/v1/incidents/{cpu_inc['id']}/escalate",
                headers=self.headers,
                json={
                    "escalated_by": "oncall.operator",
                    "reason": "Escalating P1 compute saturation to Payments Tier-1 Commander.",
                },
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            self.assertEqual(resp.json()["incident"]["status"], "escalated")
            self.assertEqual(resp.json()["events"][0]["event_type"], "escalation")

            # Escalate blocked with 409 while an execution is running
            p4_inc = self._make_p4_api_latency_incident()
            rb_api = next(r for r in self.db.tables["runbooks"] if r["code"] == "RB-API-001")
            self.db.tables["runbook_executions"].append(
                {
                    "id": str(uuid4()),
                    "incident_id": p4_inc["id"],
                    "runbook_id": rb_api["id"],
                    "runbook_version": 1,
                    "approval_id": None,
                    "execution_mode": "p4_auto_approved",
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {},
                    "status": "running",
                    "verification_status": "unverified",
                    "triggered_by": "op1",
                    "target_agent_identifier": "payment-api-01",
                    "execution_result": {},
                    "verification_result": {},
                    "rollback_result": {},
                    "error_message": None,
                    "queued_at": to_utc_iso(datetime.now(timezone.utc)),
                    "started_at": to_utc_iso(datetime.now(timezone.utc)),
                    "completed_at": None,
                    "verified_at": None,
                    "created_at": to_utc_iso(datetime.now(timezone.utc)),
                    "updated_at": to_utc_iso(datetime.now(timezone.utc)),
                }
            )
            blocked = self.client.post(
                f"/api/v1/incidents/{p4_inc['id']}/escalate",
                headers=self.headers,
                json={
                    "escalated_by": "oncall.operator",
                    "reason": "Attempt escalation while execution is running.",
                },
            )
            self.assertEqual(blocked.status_code, 409)

    def test_direct_23505_single_use_approval_race_blocked(self) -> None:
        disk_inc = launch_simulation(self.db, "low_disk")["incident"]
        req = request_approval(
            self.db,
            disk_inc["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            requested_by="alice.ops",
        )
        dec = decide_approval(
            self.db,
            req["approval"]["id"],
            decision="approve",
            reviewer_identifier="lead.sre",
        )
        approval_id = dec["approval"]["id"]

        # First execution succeeds action, fails verification -> incident escalated (not resolved),
        # so approval_id is already consumed by a `succeeded` execution.
        def unrecovered_collector(**kwargs):
            return generate_post_action_telemetry(
                scenario_key=kwargs["scenario_key"],
                service_slug=kwargs["service_slug"],
                service_name=kwargs["service_name"],
                incident_key=kwargs["incident_key"],
                action_key=kwargs["action_key"],
                prior_series=kwargs["prior_series"],
                verified_at=kwargs["verified_at"],
                recovered=False,
            )

        res1 = execute_incident_remediation(
            self.db,
            disk_inc["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            approval_id=approval_id,
            triggered_by="alice.ops",
            telemetry_collector=unrecovered_collector,
        )
        self.assertEqual(res1["execution"]["status"], "succeeded")
        self.assertEqual(res1["incident"]["status"], "escalated")

        # Bypass service pre-check to test DB 23505 uq_runbook_executions_single_use_approval directly
        self.db.skip_precheck_tables.add("runbook_executions")
        with self.assertRaises(RemediationConflictError):
            execute_incident_remediation(
                self.db,
                disk_inc["id"],
                action_key="cleanup_simulated_logs",
                action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
                approval_id=approval_id,
                triggered_by="alice.ops",
            )
        self.db.skip_precheck_tables.clear()

        conflict_audits = [
            a
            for a in self.db.tables["audit_logs"]
            if a.get("action") == "execution_idempotency_conflict"
        ]
        self.assertEqual(len(conflict_audits), 1)
        self.assertEqual(
            conflict_audits[0]["metadata"].get("constraint_name"),
            "uq_runbook_executions_single_use_approval",
        )

    def test_resolve_blocked_while_queued_running_or_unverified_and_trigger_conflict_mapping(self) -> None:
        rb_disk = next(r for r in self.db.tables["runbooks"] if r["code"] == "RB-DISK-001")
        now_iso = to_utc_iso(datetime.now(timezone.utc))

        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            # 1. Queued execution blocks resolve (409)
            inc_q = launch_simulation(self.db, "low_disk")["incident"]
            self.db.tables["runbook_executions"].append(
                {
                    "id": str(uuid4()),
                    "incident_id": inc_q["id"],
                    "runbook_id": rb_disk["id"],
                    "runbook_version": 1,
                    "approval_id": None,
                    "execution_mode": "p4_auto_approved",
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {},
                    "status": "queued",
                    "verification_status": "unverified",
                    "triggered_by": "op1",
                    "target_agent_identifier": "inventory-db-01",
                    "execution_result": {},
                    "verification_result": {},
                    "rollback_result": {},
                    "error_message": None,
                    "queued_at": now_iso,
                    "started_at": None,
                    "completed_at": None,
                    "verified_at": None,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
            )
            r_queued = self.client.post(
                f"/api/v1/incidents/{inc_q['id']}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "op1",
                    "recovery_verified": True,
                    "resolution_notes": "Attempt resolution while execution is queued.",
                },
            )
            self.assertEqual(r_queued.status_code, 409)

            # 2. Running execution blocks resolve (409), both via pre-check and DB P0001 trigger race
            inc_r = launch_simulation(self.db, "low_disk")["incident"]
            self.db.tables["runbook_executions"].append(
                {
                    "id": str(uuid4()),
                    "incident_id": inc_r["id"],
                    "runbook_id": rb_disk["id"],
                    "runbook_version": 1,
                    "approval_id": None,
                    "execution_mode": "p4_auto_approved",
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {},
                    "status": "running",
                    "verification_status": "unverified",
                    "triggered_by": "op1",
                    "target_agent_identifier": "inventory-db-01",
                    "execution_result": {},
                    "verification_result": {},
                    "rollback_result": {},
                    "error_message": None,
                    "queued_at": now_iso,
                    "started_at": now_iso,
                    "completed_at": None,
                    "verified_at": None,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
            )
            r_running = self.client.post(
                f"/api/v1/incidents/{inc_r['id']}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "op1",
                    "recovery_verified": True,
                    "resolution_notes": "Attempt resolution while execution is running.",
                },
            )
            self.assertEqual(r_running.status_code, 409)

            self.db.skip_precheck_tables.add("runbook_executions")
            r_running_trigger = self.client.post(
                f"/api/v1/incidents/{inc_r['id']}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "op1",
                    "recovery_verified": True,
                    "resolution_notes": "Concurrent race hitting 001 resolve trigger.",
                },
            )
            self.db.skip_precheck_tables.clear()
            self.assertEqual(r_running_trigger.status_code, 409)

            # 3. Succeeded + unverified execution blocks resolve (409), both via pre-check and DB trigger race
            inc_u = launch_simulation(self.db, "low_disk")["incident"]
            self.db.tables["runbook_executions"].append(
                {
                    "id": str(uuid4()),
                    "incident_id": inc_u["id"],
                    "runbook_id": rb_disk["id"],
                    "runbook_version": 1,
                    "approval_id": None,
                    "execution_mode": "p4_auto_approved",
                    "action_key": "cleanup_simulated_logs",
                    "action_parameters": {},
                    "status": "succeeded",
                    "verification_status": "unverified",
                    "triggered_by": "op1",
                    "target_agent_identifier": "inventory-db-01",
                    "execution_result": {"simulated": True},
                    "verification_result": {},
                    "rollback_result": {},
                    "error_message": None,
                    "queued_at": now_iso,
                    "started_at": now_iso,
                    "completed_at": now_iso,
                    "verified_at": None,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
            )
            r_unverified = self.client.post(
                f"/api/v1/incidents/{inc_u['id']}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "op1",
                    "recovery_verified": True,
                    "resolution_notes": "Attempt resolution before verification completes.",
                },
            )
            self.assertEqual(r_unverified.status_code, 409)

            self.db.skip_precheck_tables.add("runbook_executions")
            r_unverified_trigger = self.client.post(
                f"/api/v1/incidents/{inc_u['id']}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "op1",
                    "recovery_verified": True,
                    "resolution_notes": "Concurrent race hitting 001 unverified trigger.",
                },
            )
            self.db.skip_precheck_tables.clear()
            self.assertEqual(r_unverified_trigger.status_code, 409)

            # 4. Concurrent P0001 resolved-immutability race on escalate -> 409,
            #    while unrelated DB failure -> 503 (never 409)
            inc_race = launch_simulation(self.db, "high_cpu")["incident"]
            self.db.fail_on(
                "incidents",
                "update",
                remaining=1,
                exc=FakeTriggerViolation(
                    f"Resolved incident ({inc_race['id']}) is immutable; create a new incident for recurring issues",
                    code="P0001",
                ),
            )
            esc_race = self.client.post(
                f"/api/v1/incidents/{inc_race['id']}/escalate",
                headers=self.headers,
                json={
                    "escalated_by": "op1",
                    "reason": "Escalation racing with concurrent manual resolve.",
                },
            )
            self.assertEqual(esc_race.status_code, 409)

            self.db.fail_on("incidents", "update", remaining=1)
            res_db_err = self.client.post(
                f"/api/v1/incidents/{inc_race['id']}/resolve",
                headers=self.headers,
                json={
                    "resolved_by": "op1",
                    "recovery_verified": True,
                    "resolution_notes": "Valid verification notes with unrelated DB outage.",
                },
            )
            self.assertEqual(res_db_err.status_code, 503)

            self.db.fail_on("incidents", "update", remaining=1)
            esc_db_err = self.client.post(
                f"/api/v1/incidents/{inc_race['id']}/escalate",
                headers=self.headers,
                json={
                    "escalated_by": "op1",
                    "reason": "Valid escalation reason with unrelated DB outage.",
                },
            )
            self.assertEqual(esc_db_err.status_code, 503)

    def test_new_approval_after_expiry_and_lazy_expiry_partial_failure(self) -> None:
        disk_inc = launch_simulation(self.db, "low_disk")["incident"]
        t0 = datetime(2026, 7, 1, 10, 0, 0, tzinfo=timezone.utc)

        first_req = request_approval(
            self.db,
            disk_inc["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            requested_by="alice.ops",
            expires_in_minutes=5,
            now=t0,
        )
        first_id = first_req["approval"]["id"]

        # Re-requesting after expiry lazily expires first approval and issues a fresh pending approval
        second_req = request_approval(
            self.db,
            disk_inc["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            requested_by="bob.ops",
            expires_in_minutes=30,
            now=t0 + timedelta(minutes=10),
        )
        self.assertNotEqual(second_req["approval"]["id"], first_id)
        self.assertEqual(second_req["approval"]["status"], "pending")
        self.assertEqual(second_req["incident"]["status"], "awaiting_approval")

        first_row = next(a for a in self.db.tables["approvals"] if a["id"] == first_id)
        self.assertEqual(first_row["status"], "expired")

        # Downstream persistence failure during lazy expiry wraps in ApprovalPartialFailureError / 502
        # while preserving approval.status == 'expired'
        disk_inc_2 = launch_simulation(self.db, "low_disk")["incident"]
        exp_req = request_approval(
            self.db,
            disk_inc_2["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            requested_by="alice.ops",
            expires_in_minutes=5,
            now=t0,
        )
        self.db.fail_on("incident_events", "insert", remaining=1)
        with self.assertRaises(ApprovalPartialFailureError) as exp_ctx:
            request_approval(
                self.db,
                disk_inc_2["id"],
                action_key="cleanup_simulated_logs",
                action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
                requested_by="bob.ops",
                now=t0 + timedelta(minutes=10),
            )
        self.assertEqual(exp_ctx.exception.failed_step, "expiry_incident_events")
        self.assertEqual(exp_ctx.exception.approval_status, "expired")
        exp_row = next(a for a in self.db.tables["approvals"] if a["id"] == exp_req["approval"]["id"])
        self.assertEqual(exp_row["status"], "expired")

    def test_p3_api_latency_and_p4_human_approved_paths(self) -> None:
        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            # 1. P3 api_latency requires approval -> approve -> remediate -> verified & resolved
            p3_launched = launch_simulation(self.db, "api_latency")
            p3_inc = p3_launched["incident"]
            self.assertEqual(p3_inc["priority"], "P3")

            no_app = self.client.post(
                f"/api/v1/incidents/{p3_inc['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"service_slug": "payment-api", "mode": "shed_synthetic_load"},
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(no_app.status_code, 403)

            p3_app = self.client.post(
                f"/api/v1/incidents/{p3_inc['id']}/approvals",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"service_slug": "payment-api", "mode": "shed_synthetic_load"},
                    "requested_by": "alice.ops",
                },
            )
            self.assertEqual(p3_app.status_code, 200, p3_app.text)
            p3_app_id = p3_app.json()["approval"]["id"]

            p3_dec = self.client.post(
                f"/api/v1/approvals/{p3_app_id}/decision",
                headers=self.headers,
                json={"decision": "approve", "reviewer_identifier": "lead.sre"},
            )
            self.assertEqual(p3_dec.status_code, 200, p3_dec.text)

            p3_rem = self.client.post(
                f"/api/v1/incidents/{p3_inc['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_simulated_traffic",
                    "action_parameters": {"service_slug": "payment-api", "mode": "shed_synthetic_load"},
                    "approval_id": p3_app_id,
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(p3_rem.status_code, 200, p3_rem.text)
            self.assertEqual(p3_rem.json()["execution"]["execution_mode"], "human_approved")
            self.assertEqual(p3_rem.json()["execution"]["verification_status"], "passed")
            self.assertEqual(p3_rem.json()["incident"]["status"], "resolved")
            self.assertTrue(p3_rem.json()["incident"]["recovery_verified"])

            # 2. P4 incident under approval_required runbook (RB-MEM-001) executes via human_approved path
            p4_mem = launch_simulation(self.db, "high_memory")["incident"]
            self.db.tables["incidents"][-1]["priority"] = "P4"

            p4_auto_blocked = self.client.post(
                f"/api/v1/incidents/{p4_mem['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_test_workload",
                    "action_parameters": {"service_slug": "application-server", "mode": "drain"},
                    "triggered_by": "vigilops-auto-policy",
                },
            )
            self.assertEqual(p4_auto_blocked.status_code, 403)

            p4_app = self.client.post(
                f"/api/v1/incidents/{p4_mem['id']}/approvals",
                headers=self.headers,
                json={
                    "action_key": "mitigate_test_workload",
                    "action_parameters": {"service_slug": "application-server", "mode": "drain"},
                    "requested_by": "alice.ops",
                },
            )
            self.assertEqual(p4_app.status_code, 200, p4_app.text)
            p4_app_id = p4_app.json()["approval"]["id"]
            self.assertEqual(p4_app.json()["approval"]["priority_snapshot"], "P4")

            p4_dec = self.client.post(
                f"/api/v1/approvals/{p4_app_id}/decision",
                headers=self.headers,
                json={"decision": "approve", "reviewer_identifier": "lead.sre"},
            )
            self.assertEqual(p4_dec.status_code, 200, p4_dec.text)

            p4_rem = self.client.post(
                f"/api/v1/incidents/{p4_mem['id']}/remediate",
                headers=self.headers,
                json={
                    "action_key": "mitigate_test_workload",
                    "action_parameters": {"service_slug": "application-server", "mode": "drain"},
                    "approval_id": p4_app_id,
                    "triggered_by": "alice.ops",
                },
            )
            self.assertEqual(p4_rem.status_code, 200, p4_rem.text)
            self.assertEqual(p4_rem.json()["execution"]["execution_mode"], "human_approved")
            self.assertEqual(p4_rem.json()["execution"]["verification_status"], "passed")
            self.assertEqual(p4_rem.json()["incident"]["status"], "resolved")

    def test_decide_approval_rejects_matched_runbook_drift_without_fallback(self) -> None:
        disk_inc = launch_simulation(self.db, "low_disk")["incident"]
        req = request_approval(
            self.db,
            disk_inc["id"],
            action_key="cleanup_simulated_logs",
            action_parameters={"service_slug": "inventory-database", "target_scope": "simulated_diagnostic_logs"},
            requested_by="alice.ops",
        )
        old_rb = next(r for r in self.db.tables["runbooks"] if r["code"] == "RB-DISK-001")
        alt_rb = dict(old_rb)
        alt_rb["id"] = str(uuid4())
        alt_rb["code"] = "RB-DISK-002"
        self.db.tables["runbooks"].append(alt_rb)
        self.db.tables["incidents"][-1]["matched_runbook_id"] = alt_rb["id"]

        with self.assertRaises(ApprovalConflictError):
            decide_approval(
                self.db,
                req["approval"]["id"],
                decision="approve",
                reviewer_identifier="lead.sre",
            )
        app_row = next(a for a in self.db.tables["approvals"] if a["id"] == req["approval"]["id"])
        self.assertEqual(app_row["status"], "pending")

    def test_remediation_partial_failure_compensation_and_preserved_succeeded_state(self) -> None:
        # 1. Failure at incidents_executing -> queued execution compensated to cancelled
        p4_inc_1 = self._make_p4_api_latency_incident()
        self.db.fail_on("incidents", "update", remaining=1)
        with self.assertRaises(RemediationPartialFailureError) as ctx1:
            execute_incident_remediation(
                self.db,
                p4_inc_1["id"],
                action_key="mitigate_simulated_traffic",
                action_parameters={"service_slug": "payment-api", "mode": "rate_limit_burst"},
                approval_id=None,
                triggered_by="vigilops-auto-policy",
            )
        self.assertEqual(ctx1.exception.failed_step, "incidents_executing")
        self.assertEqual(ctx1.exception.execution_status, "cancelled")
        self.assertTrue(ctx1.exception.compensation_attempted)
        self.assertTrue(ctx1.exception.compensation_succeeded)
        exec1 = self.db.tables["runbook_executions"][-1]
        self.assertEqual(exec1["status"], "cancelled")
        self.assertIsNotNone(exec1["completed_at"])
        self.assertFalse(p4_inc_1["recovery_verified"])
        self.assertEqual(p4_inc_1["telemetry_evidence"]["fault_metrics"]["latency_ms"], 2800)

        # 2. Failure at execution_started_log -> running execution compensated to failed,
        #    incident moved to failed, partial audit logged
        p4_inc_2 = self._make_p4_api_latency_incident()
        self.db.fail_on("incident_events", "insert", remaining=1)
        with self.assertRaises(RemediationPartialFailureError) as ctx2:
            execute_incident_remediation(
                self.db,
                p4_inc_2["id"],
                action_key="mitigate_simulated_traffic",
                action_parameters={"service_slug": "payment-api", "mode": "rate_limit_burst"},
                approval_id=None,
                triggered_by="vigilops-auto-policy",
            )
        self.assertEqual(ctx2.exception.failed_step, "execution_started_log")
        self.assertEqual(ctx2.exception.execution_status, "failed")
        self.assertEqual(ctx2.exception.incident_status, "failed")
        self.assertTrue(ctx2.exception.compensation_succeeded)
        exec2 = self.db.tables["runbook_executions"][-1]
        self.assertEqual(exec2["status"], "failed")
        self.assertIsNotNone(exec2["completed_at"])
        self.assertIn("execution_started_log", exec2["error_message"])
        self.assertEqual(p4_inc_2["status"], "failed")
        self.assertFalse(p4_inc_2["recovery_verified"])
        started_partial_audits = [
            a
            for a in self.db.tables["audit_logs"]
            if a.get("action") == "remediation_partial_failure"
            and a.get("execution_id") == exec2["id"]
        ]
        self.assertEqual(len(started_partial_audits), 1)

        # 3. Failure in telemetry collector -> RemediationPartialFailureError / 502,
        #    succeeded execution with unverified recovery is PRESERVED (never compensated)
        p4_inc_3 = self._make_p4_api_latency_incident()

        def crashing_collector(**_kwargs):
            raise RuntimeError("Simulated telemetry probe failure.")

        with patch.object(settings, "vigilops_operator_api_key", SecretStr("phase4-op-secret")):
            with self.assertRaises(RemediationPartialFailureError) as ctx3:
                execute_incident_remediation(
                    self.db,
                    p4_inc_3["id"],
                    action_key="mitigate_simulated_traffic",
                    action_parameters={"service_slug": "payment-api", "mode": "rate_limit_burst"},
                    approval_id=None,
                    triggered_by="vigilops-auto-policy",
                    telemetry_collector=crashing_collector,
                )
        self.assertEqual(ctx3.exception.failed_step, "post_action_telemetry_collection")
        self.assertFalse(ctx3.exception.compensation_attempted)
        self.assertEqual(ctx3.exception.execution_status, "succeeded")
        self.assertEqual(ctx3.exception.incident_status, "verifying")
        exec3 = self.db.tables["runbook_executions"][-1]
        self.assertEqual(exec3["status"], "succeeded")
        self.assertEqual(exec3["verification_status"], "unverified")
        self.assertEqual(p4_inc_3["status"], "verifying")
        self.assertFalse(p4_inc_3["recovery_verified"])
        self.assertEqual(p4_inc_3["telemetry_evidence"]["fault_metrics"]["latency_ms"], 2800)

        # 4. Compensation failure is explicitly recorded in RemediationPartialFailureError and audit log
        p4_inc_4 = self._make_p4_api_latency_incident()
        self.db.fail_on("runbook_executions", "update", remaining=2)
        with self.assertRaises(RemediationPartialFailureError) as ctx4:
            execute_incident_remediation(
                self.db,
                p4_inc_4["id"],
                action_key="mitigate_simulated_traffic",
                action_parameters={"service_slug": "payment-api", "mode": "rate_limit_burst"},
                approval_id=None,
                triggered_by="vigilops-auto-policy",
            )
        self.assertEqual(ctx4.exception.failed_step, "runbook_executions_running")
        self.assertTrue(ctx4.exception.compensation_attempted)
        self.assertFalse(ctx4.exception.compensation_succeeded)
        self.assertTrue(any("execution_cancel:RuntimeError" in e for e in ctx4.exception.compensation_errors))
        exec4 = self.db.tables["runbook_executions"][-1]
        comp_audits = [
            a
            for a in self.db.tables["audit_logs"]
            if a.get("action") == "remediation_partial_failure"
            and a.get("execution_id") == exec4["id"]
        ]
        self.assertEqual(len(comp_audits), 1)
        self.assertFalse(comp_audits[0]["metadata"]["compensation"]["succeeded"])
        self.assertIn("execution_cancel:RuntimeError", comp_audits[0]["metadata"]["compensation"]["errors"])


if __name__ == "__main__":
    unittest.main()
