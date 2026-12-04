"""
Unit tests for VIGILOPS Phase 2 backend simulation engine, telemetry, policy,
and mocked Supabase repository workflows.
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sys
import unittest
from uuid import uuid4

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.incident_service import (  # noqa: E402
    IncidentNotFoundError,
    get_incident_detail_with_relations,
    list_incidents_with_relations,
)
from app.services.policy_service import (  # noqa: E402
    PriorityDecision,
    calculate_incident_priority,
    evaluate_incident_policy,
)
from app.services.scenarios import (  # noqa: E402
    ORDERED_SCENARIO_KEYS,
    UnknownScenarioError,
    get_scenario_definition,
    list_scenarios,
)
from app.services.simulation_service import (  # noqa: E402
    SimulationDependencyError,
    SimulationPartialFailureError,
    launch_simulation,
)
from app.services.telemetry_service import generate_simulated_telemetry  # noqa: E402


class _FakeResponse:
    def __init__(self, data: list[dict], count: int | None = None) -> None:
        self.data = data
        self.count = count


class _FakeTableQuery:
    def __init__(self, tables: dict[str, list[dict]], table_name: str) -> None:
        self._tables = tables
        self._table_name = table_name
        self._op = "select"
        self._payload: dict | None = None
        self._filters: list[tuple[str, object]] = []
        self._in_filters: list[tuple[str, set[object]]] = []
        self._order_col: str | None = None
        self._order_desc = False
        self._limit: int | None = None
        self._range: tuple[int, int] | None = None
        self._want_count = False

    def select(self, _columns: str = "*", count: str | None = None) -> _FakeTableQuery:
        self._op = "select"
        self._want_count = count == "exact"
        return self

    def insert(self, payload: dict) -> _FakeTableQuery:
        self._op = "insert"
        self._payload = dict(payload)
        return self

    def eq(self, column: str, value: object) -> _FakeTableQuery:
        self._filters.append((column, value))
        return self

    def in_(self, column: str, values: list[object]) -> _FakeTableQuery:
        self._in_filters.append((column, set(values)))
        return self

    def order(self, column: str, desc: bool = False) -> _FakeTableQuery:
        self._order_col = column
        self._order_desc = desc
        return self

    def limit(self, count: int) -> _FakeTableQuery:
        self._limit = count
        return self

    def range(self, start: int, end: int) -> _FakeTableQuery:
        self._range = (start, end)
        return self

    def execute(self) -> _FakeResponse:
        rows = self._tables.setdefault(self._table_name, [])

        if self._op == "insert":
            assert self._payload is not None
            now_iso = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
            record = dict(self._payload)
            record.setdefault("id", str(uuid4()))
            record.setdefault("created_at", now_iso)
            record.setdefault("updated_at", now_iso)
            if self._table_name == "incidents":
                for existing in rows:
                    if existing["incident_key"] == record["incident_key"]:
                        raise AssertionError("Duplicate incident_key")
            rows.append(record)
            return _FakeResponse([dict(record)])

        matched = []
        for row in rows:
            ok = all(row.get(col) == val for col, val in self._filters)
            if ok:
                ok = all(row.get(col) in vals for col, vals in self._in_filters)
            if ok:
                matched.append(dict(row))

        if self._order_col:
            matched.sort(key=lambda r: str(r.get(self._order_col, "")), reverse=self._order_desc)

        total = len(matched)
        if self._range is not None:
            start, end = self._range
            matched = matched[start : end + 1]
        elif self._limit is not None:
            matched = matched[: self._limit]

        return _FakeResponse(matched, count=total if self._want_count else None)


class FakeSupabaseClient:
    """In-memory stub simulating seeded Supabase tables from 002_seed_services_and_runbooks.sql."""

    def __init__(self) -> None:
        self.tables: dict[str, list[dict]] = {
            "services": [
                {
                    "id": str(uuid4()),
                    "slug": "payment-api",
                    "name": "Payment API",
                    "service_type": "api",
                    "environment": "staging",
                    "status": "operational",
                    "host_identifier": "payment-api-01",
                    "owner_team": "Payments Platform",
                    "is_active": True,
                },
                {
                    "id": str(uuid4()),
                    "slug": "authentication-service",
                    "name": "Authentication Service",
                    "service_type": "application",
                    "environment": "staging",
                    "status": "operational",
                    "host_identifier": "auth-svc-01",
                    "owner_team": "Identity & Access",
                    "is_active": True,
                },
                {
                    "id": str(uuid4()),
                    "slug": "inventory-database",
                    "name": "Inventory Database",
                    "service_type": "database",
                    "environment": "staging",
                    "status": "operational",
                    "host_identifier": "inventory-db-01",
                    "owner_team": "Core Data Engineering",
                    "is_active": True,
                },
                {
                    "id": str(uuid4()),
                    "slug": "application-server",
                    "name": "Application Server",
                    "service_type": "infrastructure",
                    "environment": "staging",
                    "status": "operational",
                    "host_identifier": "app-srv-01",
                    "owner_team": "Platform Infrastructure",
                    "is_active": True,
                },
            ],
            "runbooks": [
                {
                    "id": str(uuid4()),
                    "code": "RB-CPU-001",
                    "name": "Payment API CPU Saturation Mitigation",
                    "incident_type": "high_cpu",
                    "risk_level": "medium",
                    "approval_policy": "approval_required",
                    "auto_executable": False,
                    "allowlisted_actions": [{"action_key": "mitigate_test_workload", "auto_executable": False}],
                    "is_active": True,
                    "version": 1,
                },
                {
                    "id": str(uuid4()),
                    "code": "RB-DISK-001",
                    "name": "Inventory Database Controlled Log Cleanup",
                    "incident_type": "low_disk",
                    "risk_level": "medium",
                    "approval_policy": "approval_required",
                    "auto_executable": False,
                    "allowlisted_actions": [{"action_key": "cleanup_simulated_logs", "auto_executable": False}],
                    "is_active": True,
                    "version": 1,
                },
                {
                    "id": str(uuid4()),
                    "code": "RB-SVC-001",
                    "name": "Authentication Service Managed Restart",
                    "incident_type": "service_unavailable",
                    "risk_level": "high",
                    "approval_policy": "human_led_only",
                    "auto_executable": False,
                    "allowlisted_actions": [{"action_key": "restart_managed_service", "auto_executable": False}],
                    "is_active": True,
                    "version": 1,
                },
                {
                    "id": str(uuid4()),
                    "code": "RB-MEM-001",
                    "name": "Application Server Memory Pressure Mitigation",
                    "incident_type": "high_memory",
                    "risk_level": "medium",
                    "approval_policy": "approval_required",
                    "auto_executable": False,
                    "allowlisted_actions": [{"action_key": "mitigate_test_workload", "auto_executable": False}],
                    "is_active": True,
                    "version": 1,
                },
                {
                    "id": str(uuid4()),
                    "code": "RB-API-001",
                    "name": "Payment API Latency & Queue Mitigation",
                    "incident_type": "api_latency",
                    "risk_level": "low",
                    "approval_policy": "auto_if_low_risk_p4",
                    "auto_executable": True,
                    "allowlisted_actions": [{"action_key": "mitigate_simulated_traffic", "auto_executable": True}],
                    "is_active": True,
                    "version": 1,
                },
            ],
            "incidents": [],
            "incident_events": [],
            "audit_logs": [],
        }

    def table(self, name: str) -> _FakeTableQuery:
        return _FakeTableQuery(self.tables, name)


class SimulationDomainTests(unittest.TestCase):
    def test_five_scenarios_defined_and_unknown_rejected(self) -> None:
        scenarios = list_scenarios()
        self.assertEqual(
            tuple(s.scenario_key for s in scenarios),
            ("high_cpu", "low_disk", "service_unavailable", "high_memory", "api_latency"),
        )
        with self.assertRaises(UnknownScenarioError):
            get_scenario_definition("arbitrary_shell_exec")

    def test_deterministic_telemetry_marked_simulated(self) -> None:
        now = datetime(2026, 12, 4, 12, 0, 0, tzinfo=timezone.utc)
        t1 = generate_simulated_telemetry(
            "high_cpu", "payment-api", "Payment API", "INC-SIM-1", "SIM-1", now
        )
        t2 = generate_simulated_telemetry(
            "high_cpu", "payment-api", "Payment API", "INC-SIM-1", "SIM-1", now
        )
        self.assertTrue(t1["simulated"])
        self.assertEqual(t1["source_label"], "SIMULATED_TELEMETRY")
        self.assertEqual(t1["fault_metrics"], t2["fault_metrics"])
        self.assertEqual(len(t1["telemetry_series"]), 4)
        self.assertTrue(all(pt["simulated"] for pt in t1["telemetry_series"]))
        self.assertEqual(t1["fault_metrics"]["cpu_pct"], 96.8)

    def test_priority_and_policy_enforcement(self) -> None:
        client = FakeSupabaseClient()
        runbooks_by_code = {rb["code"]: rb for rb in client.tables["runbooks"]}
        now = datetime(2026, 12, 4, 12, 0, 0, tzinfo=timezone.utc)

        expected = {
            "high_cpu": ("P1", "human_led_only", True, False, False),
            "service_unavailable": ("P1", "human_led_only", True, False, False),
            "low_disk": ("P2", "approval_required", False, True, False),
            "high_memory": ("P2", "approval_required", False, True, False),
            "api_latency": ("P3", "approval_required", False, True, False),
        }

        for key in ORDERED_SCENARIO_KEYS:
            defn = get_scenario_definition(key)
            telemetry = generate_simulated_telemetry(
                key, defn.affected_service_slug, defn.affected_service_name, "INC-TEST", "SIM-TEST", now
            )
            prio = calculate_incident_priority(key, telemetry["fault_snapshot"])
            policy = evaluate_incident_policy(prio, runbooks_by_code[defn.runbook_code], defn.action_key)
            exp_prio, exp_mode, exp_human, exp_req_appr, exp_auto = expected[key]
            self.assertEqual(policy.priority, exp_prio)
            self.assertEqual(policy.effective_mode, exp_mode)
            self.assertEqual(policy.human_led_only, exp_human)
            self.assertEqual(policy.requires_human_approval, exp_req_appr)
            self.assertEqual(policy.auto_execution_permitted, exp_auto)

        # P4 auto-execution permitted ONLY when runbook + allowlist explicitly permit it
        p4_decision = PriorityDecision(priority="P4", rationale="Low risk P4")
        p4_ok = evaluate_incident_policy(p4_decision, runbooks_by_code["RB-API-001"], "mitigate_simulated_traffic")
        self.assertTrue(p4_ok.auto_execution_permitted)
        self.assertEqual(p4_ok.effective_mode, "p4_auto_approved")

        # P4 against an approval_required runbook must NOT auto-execute
        p4_blocked = evaluate_incident_policy(p4_decision, runbooks_by_code["RB-DISK-001"], "cleanup_simulated_logs")
        self.assertFalse(p4_blocked.auto_execution_permitted)
        self.assertEqual(p4_blocked.effective_mode, "approval_required")

    def test_launch_creates_unique_incidents_events_and_audits(self) -> None:
        client = FakeSupabaseClient()

        res1 = launch_simulation(client, "high_cpu", source_ip="203.0.113.10")
        res2 = launch_simulation(client, "high_cpu", source_ip="invalid-ip-string")

        self.assertNotEqual(res1["incident"]["id"], res2["incident"]["id"])
        self.assertNotEqual(res1["incident"]["incident_key"], res2["incident"]["incident_key"])
        self.assertNotEqual(res1["simulation_id"], res2["simulation_id"])

        self.assertEqual(len(client.tables["incidents"]), 2)
        self.assertEqual(len(client.tables["incident_events"]), 2)
        self.assertEqual(len(client.tables["audit_logs"]), 2)

        row = client.tables["incidents"][0]
        self.assertEqual(row["status"], "detected")
        self.assertEqual(row["source_type"], "simulation")
        self.assertFalse(row["recovery_verified"])
        self.assertIsNone(row["recovery_verified_at"])
        self.assertIsNone(row["resolved_at"])
        self.assertEqual(row["priority"], "P1")
        self.assertTrue(row["telemetry_evidence"]["simulated"])

        audit1 = client.tables["audit_logs"][0]
        audit2 = client.tables["audit_logs"][1]
        self.assertEqual(audit1["event_category"], "policy_enforcement")
        self.assertEqual(audit1["source_ip"], "203.0.113.10")
        self.assertIsNone(audit2["source_ip"])

        listed = list_incidents_with_relations(client, priority="P1")
        self.assertEqual(listed["total"], 2)
        self.assertEqual(listed["items"][0]["service"]["slug"], "payment-api")

        detail = get_incident_detail_with_relations(client, res1["incident"]["id"])
        self.assertEqual(detail["incident"]["incident_key"], res1["incident"]["incident_key"])
        self.assertEqual(len(detail["events"]), 1)
        self.assertEqual(detail["events"][0]["event_type"], "detection")

        detail_by_key = get_incident_detail_with_relations(client, res2["incident"]["incident_key"])
        self.assertEqual(detail_by_key["incident"]["id"], res2["incident"]["id"])

        with self.assertRaises(IncidentNotFoundError):
            get_incident_detail_with_relations(client, "INC-DOES-NOT-EXIST")

    def test_launch_fails_cleanly_if_seeded_dependency_missing(self) -> None:
        client = FakeSupabaseClient()
        client.tables["runbooks"] = []
        with self.assertRaises(SimulationDependencyError):
            launch_simulation(client, "low_disk")

    def test_launch_reports_partial_failure_on_event_or_audit_error(self) -> None:
        class FailingTableClient(FakeSupabaseClient):
            def __init__(self, fail_table: str) -> None:
                super().__init__()
                self.fail_table = fail_table

            def table(self, name: str) -> _FakeTableQuery:
                query = super().table(name)
                if name == self.fail_table:
                    original_execute = query.execute

                    def failing_execute() -> _FakeResponse:
                        if query._op == "insert":
                            raise RuntimeError(f"Simulated {name} write error")
                        return original_execute()

                    query.execute = failing_execute  # type: ignore[method-assign]
                return query

        event_fail_client = FailingTableClient("incident_events")
        with self.assertRaises(SimulationPartialFailureError) as ctx_event:
            launch_simulation(event_fail_client, "low_disk")
        self.assertEqual(ctx_event.exception.failed_step, "incident_events")
        self.assertFalse(ctx_event.exception.event_created)
        self.assertFalse(ctx_event.exception.audit_logged)
        self.assertEqual(len(event_fail_client.tables["incidents"]), 1)

        audit_fail_client = FailingTableClient("audit_logs")
        with self.assertRaises(SimulationPartialFailureError) as ctx_audit:
            launch_simulation(audit_fail_client, "api_latency")
        self.assertEqual(ctx_audit.exception.failed_step, "audit_logs")
        self.assertTrue(ctx_audit.exception.event_created)
        self.assertFalse(ctx_audit.exception.audit_logged)
        self.assertEqual(len(audit_fail_client.tables["incidents"]), 1)
        self.assertEqual(len(audit_fail_client.tables["incident_events"]), 1)


if __name__ == "__main__":
    unittest.main()
