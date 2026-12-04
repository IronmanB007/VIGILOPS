-- ============================================================================
-- VIGILOPS PostgreSQL Seed Migration — Version 1 MVP
-- Migration: 002_seed_services_and_runbooks.sql
-- Depends on: 001_initial_schema.sql
--
-- Purpose:
--   Idempotently seeds the 4 logical enterprise services and the exact 5 MVP
--   executable scenario runbooks:
--     1. high_cpu            -> RB-CPU-001  (Payment API, mitigate_test_workload)
--     2. low_disk            -> RB-DISK-001 (Inventory Database, cleanup_simulated_logs)
--     3. service_unavailable -> RB-SVC-001  (Authentication Service, restart_managed_service)
--     4. high_memory         -> RB-MEM-001  (Application Server, mitigate_test_workload)
--     5. api_latency         -> RB-API-001  (Payment API, mitigate_simulated_traffic)
--
-- Idempotency & Versioning Safety:
--   - Uses ON CONFLICT (slug) DO NOTHING on `public.services` and
--     ON CONFLICT (code) DO NOTHING on `public.runbooks`.
--   - Rerunning this migration never creates duplicates and never overwrites
--     modified runbooks or violates `enforce_runbook_version_on_change()`.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SEED ENTERPRISE SERVICES (4 services)
-- ----------------------------------------------------------------------------
INSERT INTO public.services (
    slug,
    name,
    service_type,
    description,
    environment,
    status,
    host_identifier,
    owner_team,
    metadata,
    is_active
)
VALUES
    (
        'payment-api',
        'Payment API',
        'api',
        'Core checkout and payment authorization API service.',
        'staging',
        'operational',
        'payment-api-01',
        'Payments Platform',
        '{
            "tier": "tier-1",
            "monitored_by": ["prometheus", "local_agent"],
            "health_endpoint": "/healthz",
            "sla_latency_ms": 350
        }'::jsonb,
        true
    ),
    (
        'authentication-service',
        'Authentication Service',
        'application',
        'Enterprise identity, login, and session token validation service.',
        'staging',
        'operational',
        'auth-svc-01',
        'Identity & Access',
        '{
            "tier": "tier-0",
            "monitored_by": ["prometheus", "local_agent"],
            "health_endpoint": "/healthz",
            "critical_dependency": true
        }'::jsonb,
        true
    ),
    (
        'inventory-database',
        'Inventory Database',
        'database',
        'Primary PostgreSQL inventory state and stock allocation database.',
        'staging',
        'operational',
        'inventory-db-01',
        'Core Data Engineering',
        '{
            "tier": "tier-1",
            "monitored_by": ["prometheus", "local_agent"],
            "engine": "postgresql",
            "stateful": true
        }'::jsonb,
        true
    ),
    (
        'application-server',
        'Application Server',
        'infrastructure',
        'Enterprise worker host and application server runtime pool.',
        'staging',
        'operational',
        'app-srv-01',
        'Platform Infrastructure',
        '{
            "tier": "tier-2",
            "monitored_by": ["prometheus", "local_agent"],
            "runtime": "worker-pool"
        }'::jsonb,
        true
    )
ON CONFLICT (slug) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. SEED MVP RUNBOOKS (5 runbooks)
-- ----------------------------------------------------------------------------
INSERT INTO public.runbooks (
    code,
    name,
    description,
    incident_type,
    matching_conditions,
    diagnostic_steps,
    allowlisted_actions,
    risk_level,
    approval_policy,
    auto_executable,
    rollback_steps,
    verification_steps,
    is_active,
    version
)
VALUES
    (
        'RB-CPU-001',
        'Payment API CPU Saturation Mitigation',
        'Controlled remediation for sustained high CPU utilization on Payment API worker nodes during traffic bursts or runaway test workloads. P1 incidents remain strictly human-led; P2/P3 require human approval.',
        'high_cpu',
        '{
            "service_slug": "payment-api",
            "service_name": "Payment API",
            "metric": "cpu_utilization_pct",
            "operator": ">=",
            "threshold": 90.0,
            "sustained_seconds": 300
        }'::jsonb,
        '[
            "Confirm Payment API CPU utilization exceeds 90% sustained in telemetry evidence.",
            "Inspect active request volume and API response latency correlation.",
            "Confirm incident priority; P1 incidents must remain human-led with no automated approval or execution."
        ]'::jsonb,
        '[
            {
                "action_key": "mitigate_test_workload",
                "summary": "Throttle or drain runaway synthetic test workload on Payment API",
                "auto_executable": false,
                "allowed_parameters": {
                    "service_slug": ["payment-api"],
                    "mode": ["throttle", "drain"]
                }
            }
        ]'::jsonb,
        'medium',
        'approval_required',
        false,
        '[
            "Restore normal Payment API worker concurrency limits if traffic drops below baseline.",
            "Re-enable paused non-critical background jobs once CPU remains under 65%."
        ]'::jsonb,
        '[
            {"metric": "cpu_utilization_pct", "operator": "<", "threshold": 65.0, "label": "CPU utilization < 65%"},
            {"metric": "avg_latency_ms", "operator": "<", "threshold": 350.0, "label": "API latency < 350 ms"},
            {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Payment API operational"}
        ]'::jsonb,
        true,
        1
    ),
    (
        'RB-DISK-001',
        'Inventory Database Controlled Log Cleanup',
        'Controlled remediation for critically low disk space on Inventory Database by pruning non-essential diagnostic and archival log segments without touching data tables.',
        'low_disk',
        '{
            "service_slug": "inventory-database",
            "service_name": "Inventory Database",
            "metric": "disk_utilization_pct",
            "operator": ">=",
            "threshold": 95.0
        }'::jsonb,
        '[
            "Confirm disk utilization exceeds 95% on Inventory Database primary volume.",
            "Verify write-queue latency and check that log segments are the primary growth source.",
            "Confirm target cleanup scope is restricted strictly to diagnostic/simulated log files."
        ]'::jsonb,
        '[
            {
                "action_key": "cleanup_simulated_logs",
                "summary": "Rotate and prune diagnostic log segments on Inventory Database",
                "auto_executable": false,
                "allowed_parameters": {
                    "service_slug": ["inventory-database"],
                    "target_scope": ["simulated_diagnostic_logs"]
                }
            }
        ]'::jsonb,
        'medium',
        'approval_required',
        false,
        '[
            "Verify database write-ahead logging and diagnostic log rotation remain healthy.",
            "Escalate to storage team for volume expansion if disk utilization rebounds above 80%."
        ]'::jsonb,
        '[
            {"metric": "disk_utilization_pct", "operator": "<", "threshold": 75.0, "label": "Disk utilization < 75%"},
            {"metric": "write_latency_ms", "operator": "<", "threshold": 100.0, "label": "Database write latency < 100 ms"},
            {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Inventory Database operational"}
        ]'::jsonb,
        true,
        1
    ),
    (
        'RB-SVC-001',
        'Authentication Service Managed Restart',
        'Human-led operational procedure for recovering an unresponsive Authentication Service failing health checks. Enforces human_led_only policy and is blocked from automated approval or execution.',
        'service_unavailable',
        '{
            "service_slug": "authentication-service",
            "service_name": "Authentication Service",
            "metric": "health_check_passing",
            "operator": "==",
            "threshold": false
        }'::jsonb,
        '[
            "Confirm consecutive readiness and liveness probe failures on Authentication Service.",
            "Inspect upstream ingress HTTP 503 and connection error rate.",
            "Verify human-led Incident Commander decision before any manual service restart."
        ]'::jsonb,
        '[
            {
                "action_key": "restart_managed_service",
                "summary": "Human-led managed restart of Authentication Service",
                "auto_executable": false,
                "allowed_parameters": {
                    "service_slug": ["authentication-service"],
                    "strategy": ["graceful_restart"]
                }
            }
        ]'::jsonb,
        'high',
        'human_led_only',
        false,
        '[
            "Capture thread dump and socket diagnostics before rollback or failover.",
            "Fail over authentication traffic or escalate to Identity & Access on-call lead if probes fail after restart."
        ]'::jsonb,
        '[
            {"metric": "health_check_passing", "operator": "==", "threshold": true, "label": "Health-check probes passing"},
            {"metric": "error_rate_pct", "operator": "<", "threshold": 1.0, "label": "Connection error rate < 1%"},
            {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Authentication Service operational"}
        ]'::jsonb,
        true,
        1
    ),
    (
        'RB-MEM-001',
        'Application Server Memory Pressure Mitigation',
        'Controlled remediation for sustained high memory utilization and garbage-collection pressure on Application Server via bounded test-workload shedding.',
        'high_memory',
        '{
            "service_slug": "application-server",
            "service_name": "Application Server",
            "metric": "memory_utilization_pct",
            "operator": ">=",
            "threshold": 90.0,
            "sustained_seconds": 300
        }'::jsonb,
        '[
            "Confirm Application Server resident/heap memory utilization exceeds 90%.",
            "Check GC pause duration and worker response latency degradation.",
            "Confirm active user sessions can drain gracefully prior to workload mitigation."
        ]'::jsonb,
        '[
            {
                "action_key": "mitigate_test_workload",
                "summary": "Shed and drain synthetic test workload to relieve Application Server memory pressure",
                "auto_executable": false,
                "allowed_parameters": {
                    "service_slug": ["application-server"],
                    "mode": ["drain", "throttle"]
                }
            }
        ]'::jsonb,
        'medium',
        'approval_required',
        false,
        '[
            "Restore worker pool admission limits once memory headroom stabilizes below 70%.",
            "Trigger diagnostic heap capture and escalate if memory pressure recurs."
        ]'::jsonb,
        '[
            {"metric": "memory_utilization_pct", "operator": "<", "threshold": 70.0, "label": "Memory utilization < 70%"},
            {"metric": "avg_latency_ms", "operator": "<", "threshold": 350.0, "label": "Response latency < 350 ms"},
            {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Application Server operational"}
        ]'::jsonb,
        true,
        1
    ),
    (
        'RB-API-001',
        'Payment API Latency & Queue Mitigation',
        'Low-risk traffic-shaping mitigation for Payment API latency spikes and elevated request queues. Requires human approval for P2/P3 incidents; permits explicit allowlisted autonomous execution only for P4 incidents.',
        'api_latency',
        '{
            "service_slug": "payment-api",
            "service_name": "Payment API",
            "metric": "avg_latency_ms",
            "operator": ">=",
            "threshold": 2000.0,
            "queue_depth_threshold": 100
        }'::jsonb,
        '[
            "Confirm Payment API average response latency exceeds 2,000 ms with elevated p95 latency.",
            "Verify request queue depth growth and isolate synthetic/burst traffic.",
            "Enforce P2/P3 human approval or verify P4 low-risk eligibility before traffic mitigation."
        ]'::jsonb,
        '[
            {
                "action_key": "mitigate_simulated_traffic",
                "summary": "Apply bounded traffic-shaping policy to simulated burst traffic on Payment API",
                "auto_executable": true,
                "allowed_parameters": {
                    "service_slug": ["payment-api"],
                    "mode": ["rate_limit_burst", "shed_synthetic_load"]
                }
            }
        ]'::jsonb,
        'low',
        'auto_if_low_risk_p4',
        true,
        '[
            "Remove temporary burst rate-limit shaping policy if legitimate traffic is throttled.",
            "Escalate to Payments Platform on-call engineer if latency stays above 350 ms."
        ]'::jsonb,
        '[
            {"metric": "avg_latency_ms", "operator": "<", "threshold": 350.0, "label": "Average API latency < 350 ms"},
            {"metric": "queue_depth", "operator": "<", "threshold": 30, "label": "Request queue depth < 30"},
            {"metric": "service_status", "operator": "==", "threshold": "operational", "label": "Payment API operational"}
        ]'::jsonb,
        true,
        1
    )
ON CONFLICT (code) DO NOTHING;

COMMIT;
