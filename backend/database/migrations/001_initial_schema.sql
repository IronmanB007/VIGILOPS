-- ============================================================================
-- VIGILOPS PostgreSQL Initial Schema — Version 1 MVP (Hardened)
-- Target: Fresh Supabase PostgreSQL project
--
-- Scope:
--   Supports the 5 MVP executable incident scenarios:
--     1. high_cpu            (High CPU utilization)
--     2. low_disk            (Critically low disk space)
--     3. service_unavailable (Service unavailable)
--     4. high_memory         (High memory utilization)
--     5. api_latency         (API latency spike)
--
-- Policy & Safety Architecture:
--   - Priorities are strictly P1, P2, P3, and P4 (P5 is never permitted).
--   - P1: human-led remediation only; approvals and runbook executions are
--     blocked at the database level via CHECK constraints and triggers.
--   - P2 / P3: human approval required; execution requires an `approved`
--     approval matching the same incident, non-null runbook, runbook_version,
--     action_key, action_parameters, risk_level, and priority. Terminal
--     approvals (`approved`, `rejected`, `expired`) are immutable.
--   - P4: `p4_auto_approved` is allowed only for P4 incidents using an active,
--     low-risk, `auto_executable = true`, `auto_if_low_risk_p4` runbook and an
--     allowlist object explicitly declaring `"auto_executable": true`.
--   - Arbitrary action keys or shell commands are blocked via strict identifier
--     format checks and runbook allowlist verification.
--   - Runbook version integrity: `approvals` and `runbook_executions` bind to a
--     specific `runbook_version`; changing executable runbook properties or
--     `is_active` requires incrementing `runbooks.version`, preventing stale
--     approvals or queued executions from starting after a runbook changes.
--   - Initial & lifecycle integrity: incidents must be inserted as `detected`
--     and unverified; approvals must be inserted as `pending` (and recheck
--     incident priority when approved); executions must be inserted as `queued`
--     and `unverified` with empty result payloads; terminal approvals are
--     completely immutable (including `updated_at`); resolved incidents are
--     immutable.
--   - Concurrency & lock ordering: cross-table triggers acquire row locks in
--     the strict acyclic order:
--     runbook_executions -> approvals -> incidents -> runbooks.
--   - `audit_logs` is append-only for ordinary UPDATE/DELETE operations while
--     still allowing PostgreSQL `ON DELETE SET NULL` referential retention.
--   - FastAPI remains the authority for calling Gemini (advisory only),
--     validating parameter schemas, running allowlisted remediation steps on
--     the target agent, and performing live recovery verification probes before
--     updating verification/resolution state.
--
-- Security / RLS Notes:
--   - Row Level Security (RLS) is enabled on all 7 tables.
--   - No permissive anonymous or public policies are created in this migration.
--   - Direct anon/authenticated PostgREST access is denied by default.
--   - Trusted FastAPI backend requests use the server-side Supabase secret key
--     (`sb_secret_...`), which operates with elevated privileges server-side.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Shared helper functions (fixed search_path for Supabase security compliance)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

-- Verifies that `p_action_key` is explicitly present in a runbook's
-- `allowlisted_actions` JSONB array.
--   - When `p_require_auto_flag = false` (human-approved): accepts either an
--     object entry `{"action_key": "..."}` or a plain string entry.
--   - When `p_require_auto_flag = true` (P4 autonomous execution): requires an
--     object entry with matching `action_key` AND explicit `"auto_executable": true`.
--     Plain string entries and objects missing `auto_executable = true` are rejected.
CREATE OR REPLACE FUNCTION public.is_action_allowlisted(
    p_allowlisted_actions JSONB,
    p_action_key TEXT,
    p_require_auto_flag BOOLEAN DEFAULT false
)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
    SELECT CASE
        WHEN p_allowlisted_actions IS NULL
             OR jsonb_typeof(p_allowlisted_actions) <> 'array'
             OR NULLIF(btrim(COALESCE(p_action_key, '')), '') IS NULL
        THEN false
        ELSE EXISTS (
            SELECT 1
            FROM jsonb_array_elements(p_allowlisted_actions) AS elem
            WHERE (
                jsonb_typeof(elem) = 'object'
                AND NULLIF(btrim(COALESCE(elem ->> 'action_key', '')), '') = p_action_key
                AND (
                    NOT p_require_auto_flag
                    OR (
                        (elem ? 'auto_executable')
                        AND (elem -> 'auto_executable') = 'true'::jsonb
                    )
                )
            ) OR (
                NOT p_require_auto_flag
                AND jsonb_typeof(elem) = 'string'
                AND NULLIF(btrim(COALESCE(elem #>> '{}', '')), '') = p_action_key
            )
        )
    END;
$$;

-- ============================================================================
-- 1. SERVICES
-- Monitored applications, APIs, databases, and infrastructure services.
-- ============================================================================
CREATE TABLE public.services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    service_type TEXT NOT NULL
        CHECK (service_type IN ('application', 'api', 'database', 'infrastructure')),
    description TEXT,
    environment TEXT NOT NULL DEFAULT 'production'
        CHECK (environment IN ('production', 'staging', 'development', 'local')),
    status TEXT NOT NULL DEFAULT 'operational'
        CHECK (status IN ('operational', 'degraded', 'outage', 'maintenance')),
    host_identifier TEXT,
    owner_team TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(metadata) = 'object'),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_services_service_type ON public.services (service_type);
CREATE INDEX idx_services_status ON public.services (status);
CREATE INDEX idx_services_is_active ON public.services (is_active);

CREATE TRIGGER trg_services_set_updated_at
    BEFORE UPDATE ON public.services
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 2. RUNBOOKS
-- Predefined operational runbooks for the 5 MVP incident scenarios.
-- Stores matching rules, diagnostic steps, allowlisted executable actions,
-- risk level, approval policy, rollback steps, and verification steps.
-- ============================================================================
CREATE TABLE public.runbooks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    incident_type TEXT NOT NULL
        CHECK (incident_type IN (
            'high_cpu',
            'low_disk',
            'service_unavailable',
            'high_memory',
            'api_latency'
        )),
    matching_conditions JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(matching_conditions) = 'object'),
    diagnostic_steps JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(diagnostic_steps) = 'array'),
    allowlisted_actions JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(allowlisted_actions) = 'array'),
    risk_level TEXT NOT NULL
        CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
    approval_policy TEXT NOT NULL
        CHECK (approval_policy IN ('human_led_only', 'approval_required', 'auto_if_low_risk_p4')),
    auto_executable BOOLEAN NOT NULL DEFAULT false,
    rollback_steps JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(rollback_steps) = 'array'),
    verification_steps JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(verification_steps) = 'array'),
    is_active BOOLEAN NOT NULL DEFAULT true,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Only explicitly pre-authorized low-risk P4 runbooks may allow auto-execution.
    CONSTRAINT chk_runbooks_auto_exec_policy CHECK (
        (NOT auto_executable)
        OR (risk_level = 'low' AND approval_policy = 'auto_if_low_risk_p4')
    ),
    CONSTRAINT chk_runbooks_auto_policy_low_risk CHECK (
        approval_policy <> 'auto_if_low_risk_p4' OR risk_level = 'low'
    )
);

CREATE INDEX idx_runbooks_incident_type_active ON public.runbooks (incident_type, is_active);
CREATE INDEX idx_runbooks_risk_level ON public.runbooks (risk_level);
CREATE INDEX idx_runbooks_approval_policy ON public.runbooks (approval_policy);

CREATE OR REPLACE FUNCTION public.enforce_runbook_version_on_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF NEW.version < OLD.version THEN
        RAISE EXCEPTION 'Runbook version cannot be decremented (% -> %)', OLD.version, NEW.version;
    END IF;

    IF (
        NEW.incident_type <> OLD.incident_type
        OR NEW.matching_conditions IS DISTINCT FROM OLD.matching_conditions
        OR NEW.diagnostic_steps IS DISTINCT FROM OLD.diagnostic_steps
        OR NEW.allowlisted_actions IS DISTINCT FROM OLD.allowlisted_actions
        OR NEW.risk_level <> OLD.risk_level
        OR NEW.approval_policy <> OLD.approval_policy
        OR NEW.auto_executable <> OLD.auto_executable
        OR NEW.rollback_steps IS DISTINCT FROM OLD.rollback_steps
        OR NEW.verification_steps IS DISTINCT FROM OLD.verification_steps
        OR NEW.is_active <> OLD.is_active
    ) AND NEW.version <= OLD.version THEN
        RAISE EXCEPTION 'Modifying executable runbook definition, policy, or active status requires incrementing version (current: %)', OLD.version;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_runbooks_enforce_version_on_change
    BEFORE UPDATE ON public.runbooks
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_runbook_version_on_change();

CREATE TRIGGER trg_runbooks_set_updated_at
    BEFORE UPDATE ON public.runbooks
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. INCIDENTS
-- Detected incidents from telemetry, simulation, or future email alerts.
-- ============================================================================
CREATE TABLE public.incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    incident_type TEXT NOT NULL
        CHECK (incident_type IN (
            'high_cpu',
            'low_disk',
            'service_unavailable',
            'high_memory',
            'api_latency'
        )),
    priority TEXT NOT NULL
        CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
    status TEXT NOT NULL DEFAULT 'detected'
        CHECK (status IN (
            'detected',
            'triaging',
            'awaiting_approval',
            'executing',
            'verifying',
            'resolved',
            'failed',
            'escalated'
        )),
    source_type TEXT NOT NULL
        CHECK (source_type IN ('real_telemetry', 'simulation', 'email_alert')),
    agent_identifier TEXT NOT NULL,
    service_id UUID REFERENCES public.services (id) ON DELETE SET NULL,
    matched_runbook_id UUID REFERENCES public.runbooks (id) ON DELETE SET NULL,
    telemetry_evidence JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(telemetry_evidence) = 'object'),
    ai_analysis JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(ai_analysis) = 'object'),
    ai_recommendations JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(ai_recommendations) = 'array'),
    recovery_verified BOOLEAN NOT NULL DEFAULT false,
    recovery_verified_at TIMESTAMPTZ,
    resolution_notes TEXT,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- P1 incidents are strictly human-led and must never enter automated
    -- approval or runbook execution states.
    CONSTRAINT chk_incidents_p1_human_led CHECK (
        priority <> 'P1' OR status NOT IN ('awaiting_approval', 'executing')
    ),
    -- Resolving an incident requires explicit recovery verification timestamps
    -- and resolved_at >= recovery_verified_at >= detected_at.
    CONSTRAINT chk_incidents_resolved_requires_verification CHECK (
        status <> 'resolved'
        OR (
            resolved_at IS NOT NULL
            AND recovery_verified = true
            AND recovery_verified_at IS NOT NULL
            AND recovery_verified_at >= detected_at
            AND resolved_at >= detected_at
            AND resolved_at >= recovery_verified_at
        )
    ),
    CONSTRAINT chk_incidents_verified_timestamp CHECK (
        (NOT recovery_verified AND recovery_verified_at IS NULL)
        OR (recovery_verified AND recovery_verified_at IS NOT NULL AND recovery_verified_at >= detected_at)
    )
);

CREATE INDEX idx_incidents_service_id ON public.incidents (service_id);
CREATE INDEX idx_incidents_matched_runbook_id ON public.incidents (matched_runbook_id);
CREATE INDEX idx_incidents_priority ON public.incidents (priority);
CREATE INDEX idx_incidents_status_priority ON public.incidents (status, priority);
CREATE INDEX idx_incidents_incident_type ON public.incidents (incident_type);
CREATE INDEX idx_incidents_source_type ON public.incidents (source_type);
CREATE INDEX idx_incidents_agent_identifier ON public.incidents (agent_identifier);
CREATE INDEX idx_incidents_detected_at ON public.incidents (detected_at DESC);
CREATE INDEX idx_incidents_resolved_at ON public.incidents (resolved_at DESC)
    WHERE resolved_at IS NOT NULL;

CREATE TRIGGER trg_incidents_set_updated_at
    BEFORE UPDATE ON public.incidents
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. APPROVALS
-- Human-in-the-loop approval requests and decisions for proposed actions.
-- Uses ON DELETE RESTRICT on incident_id and runbook_id so approval records
-- stay strictly bound to their target incident and runbook version.
-- ============================================================================
CREATE TABLE public.approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES public.incidents (id) ON DELETE RESTRICT,
    runbook_id UUID NOT NULL REFERENCES public.runbooks (id) ON DELETE RESTRICT,
    runbook_version INTEGER NOT NULL CHECK (runbook_version >= 1),
    priority_snapshot TEXT NOT NULL
        CHECK (priority_snapshot IN ('P2', 'P3', 'P4')),
    requested_action_key TEXT NOT NULL
        CHECK (requested_action_key ~ '^[a-z0-9][a-z0-9_:-]{1,63}$'),
    requested_action_summary TEXT NOT NULL,
    action_parameters JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(action_parameters) = 'object'),
    risk_level TEXT NOT NULL
        CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
    justification TEXT,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
    requested_by TEXT NOT NULL,
    reviewer_identifier TEXT,
    decision_notes TEXT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Approved or rejected records must identify the reviewer and decision time.
    CONSTRAINT chk_approvals_decision_metadata CHECK (
        status IN ('pending', 'expired')
        OR (
            decided_at IS NOT NULL
            AND decided_at >= requested_at
            AND NULLIF(btrim(COALESCE(reviewer_identifier, '')), '') IS NOT NULL
        )
    ),
    CONSTRAINT chk_approvals_expiry_after_request CHECK (
        expires_at IS NULL OR expires_at >= requested_at
    ),
    CONSTRAINT chk_approvals_approved_before_expiry CHECK (
        status <> 'approved' OR expires_at IS NULL OR decided_at <= expires_at
    )
);

CREATE INDEX idx_approvals_incident_id ON public.approvals (incident_id);
CREATE INDEX idx_approvals_runbook_id ON public.approvals (runbook_id);
CREATE INDEX idx_approvals_status ON public.approvals (status);
CREATE INDEX idx_approvals_requested_at ON public.approvals (requested_at DESC);
CREATE INDEX idx_approvals_pending_expires_at ON public.approvals (expires_at)
    WHERE status = 'pending' AND expires_at IS NOT NULL;

CREATE TRIGGER trg_approvals_set_updated_at
    BEFORE UPDATE ON public.approvals
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. RUNBOOK_EXECUTIONS
-- Tracks allowlisted runbook execution attempts, outputs, and verification.
-- Uses ON DELETE RESTRICT on incident_id, runbook_id, and approval_id so
-- execution records and their authorizing approvals remain consistent.
-- ============================================================================
CREATE TABLE public.runbook_executions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES public.incidents (id) ON DELETE RESTRICT,
    runbook_id UUID NOT NULL REFERENCES public.runbooks (id) ON DELETE RESTRICT,
    runbook_version INTEGER NOT NULL CHECK (runbook_version >= 1),
    approval_id UUID REFERENCES public.approvals (id) ON DELETE RESTRICT,
    execution_mode TEXT NOT NULL
        CHECK (execution_mode IN ('human_approved', 'p4_auto_approved')),
    action_key TEXT NOT NULL
        CHECK (action_key ~ '^[a-z0-9][a-z0-9_:-]{1,63}$'),
    action_parameters JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(action_parameters) = 'object'),
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    verification_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (verification_status IN ('unverified', 'passed', 'failed')),
    triggered_by TEXT NOT NULL,
    target_agent_identifier TEXT NOT NULL,
    execution_result JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(execution_result) = 'object'),
    verification_result JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(verification_result) = 'object'),
    rollback_result JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(rollback_result) = 'object'),
    error_message TEXT,
    queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Human-approved executions must reference an approval; P4 auto-approved
    -- executions must not reference a manual approval record.
    CONSTRAINT chk_executions_mode_approval_consistency CHECK (
        (execution_mode = 'human_approved' AND approval_id IS NOT NULL)
        OR (execution_mode = 'p4_auto_approved' AND approval_id IS NULL)
    ),
    -- Execution timestamps must stay chronologically ordered and match lifecycle status.
    CONSTRAINT chk_executions_timestamps CHECK (
        (started_at IS NULL OR started_at >= queued_at)
        AND (completed_at IS NULL OR completed_at >= queued_at)
        AND (completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at)
    ),
    CONSTRAINT chk_executions_status_timestamps CHECK (
        (status = 'queued' AND started_at IS NULL AND completed_at IS NULL)
        OR (status = 'running' AND started_at IS NOT NULL AND completed_at IS NULL)
        OR (status = 'succeeded' AND started_at IS NOT NULL AND completed_at IS NOT NULL)
        OR (status IN ('failed', 'cancelled') AND completed_at IS NOT NULL)
    ),
    -- An unverified, failed, running, queued, or cancelled execution can never
    -- be treated as a verified success.
    CONSTRAINT chk_executions_verification_integrity CHECK (
        (verification_status = 'unverified' AND verified_at IS NULL AND verification_result = '{}'::jsonb)
        OR (
            verification_status IN ('passed', 'failed')
            AND status IN ('succeeded', 'failed')
            AND completed_at IS NOT NULL
            AND verified_at IS NOT NULL
            AND verified_at >= completed_at
            AND verification_result <> '{}'::jsonb
        )
    ),
    CONSTRAINT chk_executions_passed_requires_succeeded CHECK (
        verification_status <> 'passed' OR status = 'succeeded'
    )
);

CREATE INDEX idx_runbook_executions_incident_id ON public.runbook_executions (incident_id);
CREATE INDEX idx_runbook_executions_runbook_id ON public.runbook_executions (runbook_id);
CREATE INDEX idx_runbook_executions_approval_id ON public.runbook_executions (approval_id);
CREATE INDEX idx_runbook_executions_status ON public.runbook_executions (status);
CREATE INDEX idx_runbook_executions_verification_status ON public.runbook_executions (verification_status);
CREATE INDEX idx_runbook_executions_queued_at ON public.runbook_executions (queued_at DESC);

CREATE TRIGGER trg_runbook_executions_set_updated_at
    BEFORE UPDATE ON public.runbook_executions
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. INCIDENT_EVENTS
-- Append-oriented chronological timeline for each incident.
-- ============================================================================
CREATE TABLE public.incident_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES public.incidents (id) ON DELETE CASCADE,
    event_type TEXT NOT NULL
        CHECK (event_type IN (
            'detection',
            'triage',
            'ai_analysis',
            'priority_change',
            'status_change',
            'approval_requested',
            'approval_decision',
            'execution_started',
            'execution_completed',
            'verification',
            'escalation',
            'resolution',
            'note'
        )),
    actor_type TEXT NOT NULL
        CHECK (actor_type IN (
            'system',
            'agent',
            'gemini_ai',
            'human',
            'prometheus',
            'email_ingestor'
        )),
    actor_identifier TEXT NOT NULL,
    summary TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(details) = 'object'),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Composite index covers both incident_id FK lookups and chronological ordering.
CREATE INDEX idx_incident_events_incident_occurred ON public.incident_events (incident_id, occurred_at ASC);
CREATE INDEX idx_incident_events_event_type ON public.incident_events (event_type);
CREATE INDEX idx_incident_events_occurred_at ON public.incident_events (occurred_at DESC);

-- ============================================================================
-- 7. AUDIT_LOGS
-- Security-sensitive append-only audit trail (approval decisions, execution
-- attempts, policy enforcement, escalations). Uses ON DELETE SET NULL on
-- references so audit records are retained if referenced records are removed.
-- ============================================================================
CREATE TABLE public.audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_category TEXT NOT NULL
        CHECK (event_category IN (
            'approval_decision',
            'runbook_execution_attempt',
            'policy_enforcement',
            'incident_escalation',
            'configuration_change',
            'authentication'
        )),
    action TEXT NOT NULL,
    outcome TEXT NOT NULL
        CHECK (outcome IN ('allowed', 'denied', 'succeeded', 'failed', 'error')),
    actor_type TEXT NOT NULL
        CHECK (actor_type IN ('human', 'system', 'agent', 'gemini_ai')),
    actor_identifier TEXT NOT NULL,
    incident_id UUID REFERENCES public.incidents (id) ON DELETE SET NULL,
    approval_id UUID REFERENCES public.approvals (id) ON DELETE SET NULL,
    runbook_id UUID REFERENCES public.runbooks (id) ON DELETE SET NULL,
    execution_id UUID REFERENCES public.runbook_executions (id) ON DELETE SET NULL,
    source_ip INET,
    reason TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(metadata) = 'object'),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_incident_id ON public.audit_logs (incident_id);
CREATE INDEX idx_audit_logs_approval_id ON public.audit_logs (approval_id);
CREATE INDEX idx_audit_logs_runbook_id ON public.audit_logs (runbook_id);
CREATE INDEX idx_audit_logs_execution_id ON public.audit_logs (execution_id);
CREATE INDEX idx_audit_logs_event_category ON public.audit_logs (event_category);
CREATE INDEX idx_audit_logs_outcome ON public.audit_logs (outcome);
CREATE INDEX idx_audit_logs_actor_identifier ON public.audit_logs (actor_identifier);
CREATE INDEX idx_audit_logs_occurred_at ON public.audit_logs (occurred_at DESC);

-- ============================================================================
-- CROSS-TABLE SAFETY TRIGGERS
-- Enforce policy invariants that span incidents, runbooks, approvals, and
-- executions, plus append-only protection for audit_logs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Incident policy trigger:
--   - Enforces valid initial state on INSERT (`detected`, unverified, unresolved).
--   - Acquires FOR SHARE lock on matched_runbook_id (lock order: incidents -> runbooks).
--   - Makes resolved incidents strictly immutable (recurring issues must create
--     a new incident record so historical resolution & verification remain intact).
--   - Matches runbook incident_type when matched_runbook_id is assigned.
--   - Blocks changing incident_type once approvals or executions reference the incident.
--   - Blocks escalating to P1 while pending/approved approvals or active
--     executions exist.
--   - Enforces multi-execution resolution safety:
--     * Blocks resolution while any execution is queued or running.
--     * Blocks resolution if any succeeded execution remains unverified.
--     * Requires the latest non-cancelled execution to have succeeded AND
--       passed verification, OR (when resolving manually without a verified
--       automated pass) requires recovery_verified = true and meaningful manual
--       resolution_notes (>= 10 non-whitespace characters).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_incident_safety_policy()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_runbook RECORD;
    v_runbook_changed BOOLEAN := false;
    v_latest_exec RECORD;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'detected'
           OR NEW.recovery_verified
           OR NEW.recovery_verified_at IS NOT NULL
           OR NEW.resolved_at IS NOT NULL THEN
            RAISE EXCEPTION 'New incidents must be inserted with status = detected, recovery_verified = false, recovery_verified_at = NULL, and resolved_at = NULL';
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'resolved' THEN
            RAISE EXCEPTION 'Resolved incident (%) is immutable; create a new incident for recurring issues', OLD.id;
        END IF;

        IF NEW.id <> OLD.id
           OR NEW.incident_key <> OLD.incident_key
           OR NEW.source_type <> OLD.source_type
           OR NEW.detected_at <> OLD.detected_at
           OR NEW.created_at <> OLD.created_at THEN
            RAISE EXCEPTION 'Incident identity and detection timestamps are immutable';
        END IF;

        IF NEW.incident_type <> OLD.incident_type THEN
            IF EXISTS (SELECT 1 FROM public.approvals WHERE incident_id = NEW.id)
               OR EXISTS (SELECT 1 FROM public.runbook_executions WHERE incident_id = NEW.id) THEN
                RAISE EXCEPTION 'Cannot change incident_type once approvals or runbook executions exist for incident %', NEW.id;
            END IF;
        END IF;
    END IF;

    IF NEW.matched_runbook_id IS NOT NULL THEN
        SELECT incident_type, is_active
        INTO v_runbook
        FROM public.runbooks
        WHERE id = NEW.matched_runbook_id
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Referenced matched_runbook_id % does not exist', NEW.matched_runbook_id;
        END IF;

        IF v_runbook.incident_type <> NEW.incident_type THEN
            RAISE EXCEPTION 'Matched runbook incident_type (%) does not match incident type (%)',
                v_runbook.incident_type, NEW.incident_type;
        END IF;

        IF TG_OP = 'INSERT' THEN
            v_runbook_changed := true;
        ELSIF NEW.matched_runbook_id IS DISTINCT FROM OLD.matched_runbook_id THEN
            v_runbook_changed := true;
        END IF;

        IF v_runbook_changed AND NOT v_runbook.is_active THEN
            RAISE EXCEPTION 'Cannot match an inactive runbook (%) to an incident', NEW.matched_runbook_id;
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.priority <> 'P1' AND NEW.priority = 'P1' THEN
            IF EXISTS (
                SELECT 1
                FROM public.approvals
                WHERE incident_id = NEW.id
                  AND status IN ('pending', 'approved')
            ) THEN
                RAISE EXCEPTION 'Cannot change incident priority to P1 while pending or approved automation requests exist';
            END IF;

            IF EXISTS (
                SELECT 1
                FROM public.runbook_executions
                WHERE incident_id = NEW.id
                  AND status IN ('queued', 'running')
            ) THEN
                RAISE EXCEPTION 'Cannot change incident priority to P1 while runbook executions are queued or running';
            END IF;
        END IF;
    END IF;

    IF NEW.status = 'resolved' THEN
        IF EXISTS (
            SELECT 1
            FROM public.runbook_executions
            WHERE incident_id = NEW.id
              AND status IN ('queued', 'running')
        ) THEN
            RAISE EXCEPTION 'Cannot resolve incident while a runbook execution is queued or running';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.runbook_executions
            WHERE incident_id = NEW.id
              AND status = 'succeeded'
              AND verification_status = 'unverified'
        ) THEN
            RAISE EXCEPTION 'Cannot resolve incident while a succeeded runbook execution remains unverified';
        END IF;

        SELECT status, verification_status
        INTO v_latest_exec
        FROM public.runbook_executions
        WHERE incident_id = NEW.id
          AND status <> 'cancelled'
        ORDER BY queued_at DESC, created_at DESC, id DESC
        LIMIT 1;

        IF NOT FOUND OR NOT (
            v_latest_exec.status = 'succeeded'
            AND v_latest_exec.verification_status = 'passed'
        ) THEN
            IF NOT NEW.recovery_verified
               OR NEW.recovery_verified_at IS NULL
               OR char_length(btrim(COALESCE(NEW.resolution_notes, ''))) < 10 THEN
                RAISE EXCEPTION 'Manual incident resolution without a verified succeeded latest execution requires recovery_verified = true and meaningful resolution_notes (>= 10 characters)';
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_incidents_enforce_safety_policy
    BEFORE INSERT OR UPDATE ON public.incidents
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_incident_safety_policy();

-- ----------------------------------------------------------------------------
-- Approval policy trigger:
--   - Enforces valid initial state on INSERT (`status = 'pending'`, no pre-set
--     decision metadata, and future `expires_at` if specified).
--   - Makes terminal approvals (approved, rejected, expired) completely immutable
--     (no UPDATE operations permitted at all, including `updated_at`, running
--     before `trg_approvals_set_updated_at`), and protects `expires_at` and
--     origin/scope fields while pending.
--   - Lock order: (approvals row on UPDATE) -> incidents (FOR SHARE) -> runbooks (FOR SHARE).
--   - Blocks P1 incidents and `human_led_only` runbooks from receiving automated
--     remediation approvals.
--   - Blocks creating, approving, or rejecting approvals once the parent incident
--     is resolved.
--   - Rejects approving an expired approval even if `decided_at` is backdated.
--   - Ensures priority_snapshot matches the parent incident priority on creation,
--     while pending, and when transitioning from pending to approved.
--   - Requires a non-null active runbook matching incident_type, risk_level,
--     runbook_version, and allowlisted action.
--   - Rechecks runbook active status, policy, and version when approving.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_approval_policy()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_incident RECORD;
    v_runbook RECORD;
    v_check_priority BOOLEAN := false;
    v_check_runbook_current BOOLEAN := false;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'pending' THEN
            RAISE EXCEPTION 'New approval requests must be inserted with status = pending';
        END IF;

        IF NEW.decided_at IS NOT NULL
           OR NULLIF(btrim(COALESCE(NEW.reviewer_identifier, '')), '') IS NOT NULL THEN
            RAISE EXCEPTION 'New pending approval requests must not pre-populate decided_at or reviewer_identifier';
        END IF;

        IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= now() THEN
            RAISE EXCEPTION 'Approval expires_at (%) must be in the future', NEW.expires_at;
        END IF;
    ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.status IN ('approved', 'rejected', 'expired') THEN
            RAISE EXCEPTION 'Terminal approval record (%) is immutable and cannot be updated', OLD.status;
        END IF;

        IF NEW.id <> OLD.id
           OR NEW.incident_id <> OLD.incident_id
           OR NEW.runbook_id <> OLD.runbook_id
           OR NEW.runbook_version <> OLD.runbook_version
           OR NEW.priority_snapshot <> OLD.priority_snapshot
           OR NEW.requested_action_key <> OLD.requested_action_key
           OR NEW.requested_action_summary <> OLD.requested_action_summary
           OR NEW.action_parameters <> OLD.action_parameters
           OR NEW.risk_level <> OLD.risk_level
           OR NEW.justification IS DISTINCT FROM OLD.justification
           OR NEW.requested_by <> OLD.requested_by
           OR NEW.requested_at <> OLD.requested_at
           OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
           OR NEW.created_at <> OLD.created_at THEN
            RAISE EXCEPTION 'Approval request scope, expiry window, and origin metadata are immutable after creation';
        END IF;
    END IF;

    SELECT priority, incident_type, status
    INTO v_incident
    FROM public.incidents
    WHERE id = NEW.incident_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced incident_id % does not exist', NEW.incident_id;
    END IF;

    IF v_incident.priority = 'P1' OR NEW.priority_snapshot = 'P1' THEN
        RAISE EXCEPTION 'P1 incidents are strictly human-led and cannot receive runbook approvals';
    END IF;

    IF v_incident.status = 'resolved' AND (
        TG_OP = 'INSERT'
        OR (OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected'))
    ) THEN
        RAISE EXCEPTION 'Cannot create, approve, or reject an approval request after parent incident % has been resolved', NEW.incident_id;
    END IF;

    IF TG_OP = 'INSERT' THEN
        v_check_priority := true;
    ELSE
        IF NEW.status = 'pending'
           OR (OLD.status = 'pending' AND NEW.status = 'approved')
           OR NEW.priority_snapshot IS DISTINCT FROM OLD.priority_snapshot THEN
            v_check_priority := true;
        END IF;
    END IF;

    IF v_check_priority AND NEW.priority_snapshot <> v_incident.priority THEN
        RAISE EXCEPTION 'Approval priority_snapshot (%) must match incident priority (%)',
            NEW.priority_snapshot, v_incident.priority;
    END IF;

    IF NEW.runbook_id IS NULL THEN
        RAISE EXCEPTION 'Approval must reference a specific runbook_id';
    END IF;

    SELECT incident_type, risk_level, approval_policy, version, is_active, allowlisted_actions
    INTO v_runbook
    FROM public.runbooks
    WHERE id = NEW.runbook_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced runbook_id % does not exist', NEW.runbook_id;
    END IF;

    IF v_runbook.incident_type <> v_incident.incident_type THEN
        RAISE EXCEPTION 'Approval runbook incident_type (%) does not match incident type (%)',
            v_runbook.incident_type, v_incident.incident_type;
    END IF;

    IF TG_OP = 'INSERT' THEN
        v_check_runbook_current := true;
    ELSE
        IF OLD.status = 'pending' AND NEW.status = 'approved' THEN
            v_check_runbook_current := true;
        END IF;
    END IF;

    IF v_check_runbook_current THEN
        IF v_runbook.approval_policy = 'human_led_only' THEN
            RAISE EXCEPTION 'Runbook % enforces human_led_only policy and cannot receive automated approvals', NEW.runbook_id;
        END IF;

        IF NOT v_runbook.is_active THEN
            RAISE EXCEPTION 'Runbook % is inactive and cannot be used for approval', NEW.runbook_id;
        END IF;

        IF NEW.runbook_version <> v_runbook.version THEN
            RAISE EXCEPTION 'Approval runbook_version (%) must match current runbook version (%)',
                NEW.runbook_version, v_runbook.version;
        END IF;

        IF NEW.risk_level <> v_runbook.risk_level THEN
            RAISE EXCEPTION 'Approval risk_level (%) must match runbook risk_level (%)',
                NEW.risk_level, v_runbook.risk_level;
        END IF;

        IF NOT public.is_action_allowlisted(v_runbook.allowlisted_actions, NEW.requested_action_key, false) THEN
            RAISE EXCEPTION 'Requested action_key (%) is not in runbook % allowlisted_actions',
                NEW.requested_action_key, NEW.runbook_id;
        END IF;
    END IF;

    IF NEW.status = 'approved'
       AND NEW.expires_at IS NOT NULL
       AND (now() >= NEW.expires_at OR NEW.decided_at > NEW.expires_at) THEN
        RAISE EXCEPTION 'Cannot approve an expired approval request (expired at %)', NEW.expires_at;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_approvals_enforce_policy
    BEFORE INSERT OR UPDATE ON public.approvals
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_approval_policy();

-- ----------------------------------------------------------------------------
-- Runbook execution policy trigger:
--   - Enforces valid initial state on INSERT (`queued`, `unverified`, null
--     execution/completion/verification timestamps, empty result payloads, and
--     NULL `error_message`).
--   - Lock order: (runbook_executions row on UPDATE) -> approvals -> incidents -> runbooks.
--   - Blocks any runbook execution for P1 incidents and new executions on
--     already resolved incidents.
--   - Ensures runbook matches incident_type, is active and at the exact
--     approved/queued `runbook_version` on INSERT and `queued -> running`, and
--     contains `action_key` in its explicit `allowlisted_actions`.
--   - For `human_approved`: locks the approval row, requires status = 'approved',
--     matching incident_id, exact matching runbook_id and runbook_version,
--     matching action_key, matching action_parameters (JSONB equality), and
--     matching incident priority.
--   - For `p4_auto_approved`: requires P4 incident, active low-risk
--     `auto_executable = true` runbook with `auto_if_low_risk_p4` policy, and
--     explicit per-action `"auto_executable": true` allowlist entry.
--   - Protects identity, parameters, target_agent_identifier, triggered_by,
--     queued_at, started_at, completed_at, and verification evidence/timestamps,
--     and enforces valid execution & verification state transitions.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_runbook_execution_policy()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_incident RECORD;
    v_runbook RECORD;
    v_approval RECORD;
    v_require_live_runbook BOOLEAN := false;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'queued'
           OR NEW.verification_status <> 'unverified'
           OR NEW.started_at IS NOT NULL
           OR NEW.completed_at IS NOT NULL
           OR NEW.verified_at IS NOT NULL
           OR NEW.execution_result <> '{}'::jsonb
           OR NEW.verification_result <> '{}'::jsonb
           OR NEW.rollback_result <> '{}'::jsonb
           OR NEW.error_message IS NOT NULL THEN
            RAISE EXCEPTION 'New runbook executions must be inserted as queued and unverified with null timestamps, empty result objects, and NULL error_message';
        END IF;

        v_require_live_runbook := true;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.id <> OLD.id
           OR NEW.incident_id <> OLD.incident_id
           OR NEW.runbook_id <> OLD.runbook_id
           OR NEW.runbook_version <> OLD.runbook_version
           OR NEW.approval_id IS DISTINCT FROM OLD.approval_id
           OR NEW.execution_mode <> OLD.execution_mode
           OR NEW.action_key <> OLD.action_key
           OR NEW.action_parameters <> OLD.action_parameters
           OR NEW.target_agent_identifier <> OLD.target_agent_identifier
           OR NEW.triggered_by <> OLD.triggered_by
           OR NEW.queued_at <> OLD.queued_at
           OR NEW.created_at <> OLD.created_at THEN
            RAISE EXCEPTION 'Execution identity, parameters, target, actor, and queued timestamp are immutable';
        END IF;

        -- Enforce valid lifecycle state transitions.
        IF OLD.status = 'queued' THEN
            IF NEW.status NOT IN ('queued', 'running', 'cancelled') THEN
                RAISE EXCEPTION 'Invalid execution status transition from queued to %', NEW.status;
            END IF;
        ELSIF OLD.status = 'running' THEN
            IF NEW.status NOT IN ('running', 'succeeded', 'failed', 'cancelled') THEN
                RAISE EXCEPTION 'Invalid execution status transition from running to %', NEW.status;
            END IF;
        ELSIF OLD.status IN ('succeeded', 'failed', 'cancelled') THEN
            IF NEW.status <> OLD.status THEN
                RAISE EXCEPTION 'Terminal execution status (%) cannot transition to %', OLD.status, NEW.status;
            END IF;

            IF NEW.execution_result IS DISTINCT FROM OLD.execution_result
               OR NEW.error_message IS DISTINCT FROM OLD.error_message THEN
                RAISE EXCEPTION 'Execution result and error_message are immutable once execution reaches %', OLD.status;
            END IF;
        END IF;

        -- Protect execution timestamps once set.
        IF OLD.started_at IS NOT NULL AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN
            RAISE EXCEPTION 'Execution started_at is immutable once set';
        END IF;

        IF OLD.completed_at IS NOT NULL AND NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
            RAISE EXCEPTION 'Execution completed_at is immutable once set';
        END IF;

        IF OLD.verified_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
            RAISE EXCEPTION 'Execution verified_at is immutable once set';
        END IF;

        -- Protect verification outcome & evidence once verified.
        IF OLD.verification_status IN ('passed', 'failed') THEN
            IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
               OR NEW.verification_result IS DISTINCT FROM OLD.verification_result
               OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
                RAISE EXCEPTION 'Verification outcome (%) is immutable once recorded', OLD.verification_status;
            END IF;
        END IF;

        -- Protect rollback evidence once recorded and restrict to completed runs.
        IF OLD.rollback_result <> '{}'::jsonb AND NEW.rollback_result IS DISTINCT FROM OLD.rollback_result THEN
            RAISE EXCEPTION 'Execution rollback_result is immutable once recorded';
        END IF;

        IF NEW.rollback_result <> '{}'::jsonb AND NEW.status NOT IN ('succeeded', 'failed') THEN
            RAISE EXCEPTION 'Cannot record rollback_result while execution status is %', NEW.status;
        END IF;

        IF OLD.status = 'queued' AND NEW.status = 'running' THEN
            v_require_live_runbook := true;
        END IF;
    END IF;

    -- Lock approval row BEFORE incident row to preserve global lock order:
    -- runbook_executions -> approvals -> incidents -> runbooks.
    IF NEW.execution_mode = 'human_approved' THEN
        IF NEW.approval_id IS NULL THEN
            RAISE EXCEPTION 'Human-approved execution requires an approval_id';
        END IF;

        IF TG_OP = 'INSERT' THEN
            SELECT incident_id, runbook_id, runbook_version, priority_snapshot,
                   requested_action_key, action_parameters, status, expires_at, decided_at
            INTO v_approval
            FROM public.approvals
            WHERE id = NEW.approval_id
            FOR UPDATE;
        ELSE
            SELECT incident_id, runbook_id, runbook_version, priority_snapshot,
                   requested_action_key, action_parameters, status, expires_at, decided_at
            INTO v_approval
            FROM public.approvals
            WHERE id = NEW.approval_id
            FOR SHARE;
        END IF;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Referenced approval_id % does not exist', NEW.approval_id;
        END IF;
    END IF;

    SELECT priority, incident_type, status
    INTO v_incident
    FROM public.incidents
    WHERE id = NEW.incident_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced incident_id % does not exist', NEW.incident_id;
    END IF;

    -- 1. Strict P1 protection: P1 incidents cannot enter automated execution.
    IF v_incident.priority = 'P1' THEN
        RAISE EXCEPTION 'P1 incidents require human-led remediation and cannot execute automated runbooks';
    END IF;

    IF TG_OP = 'INSERT' AND v_incident.status = 'resolved' THEN
        RAISE EXCEPTION 'Cannot queue a runbook execution for an already resolved incident';
    END IF;

    SELECT incident_type, risk_level, approval_policy, auto_executable,
           allowlisted_actions, is_active, version
    INTO v_runbook
    FROM public.runbooks
    WHERE id = NEW.runbook_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced runbook_id % does not exist', NEW.runbook_id;
    END IF;

    IF v_runbook.incident_type <> v_incident.incident_type THEN
        RAISE EXCEPTION 'Runbook incident_type (%) does not match incident type (%)',
            v_runbook.incident_type, v_incident.incident_type;
    END IF;

    -- Check live runbook eligibility, policy, version, and allowlist on INSERT and when starting (queued -> running).
    IF v_require_live_runbook THEN
        IF v_incident.status = 'resolved' THEN
            RAISE EXCEPTION 'Execution rejected: parent incident % is already resolved', NEW.incident_id;
        END IF;

        IF v_runbook.approval_policy = 'human_led_only' THEN
            RAISE EXCEPTION 'Execution rejected: runbook % enforces human_led_only policy', NEW.runbook_id;
        END IF;

        IF NOT v_runbook.is_active THEN
            RAISE EXCEPTION 'Cannot start or queue execution for an inactive runbook (%)', NEW.runbook_id;
        END IF;

        IF NEW.runbook_version <> v_runbook.version THEN
            RAISE EXCEPTION 'Execution rejected: runbook_version (%) does not match current runbook version (%)',
                NEW.runbook_version, v_runbook.version;
        END IF;

        IF NOT public.is_action_allowlisted(
            v_runbook.allowlisted_actions,
            NEW.action_key,
            NEW.execution_mode = 'p4_auto_approved'
        ) THEN
            RAISE EXCEPTION 'Action key (%) is not permitted by runbook % allowlist',
                NEW.action_key, NEW.runbook_id;
        END IF;
    END IF;

    IF NEW.execution_mode = 'human_approved' THEN
        -- 2. P2/P3 (and manual P4) approval enforcement.
        IF v_approval.status <> 'approved' THEN
            RAISE EXCEPTION 'Execution rejected: approval % status is %, must be approved',
                NEW.approval_id, v_approval.status;
        END IF;

        IF v_approval.incident_id <> NEW.incident_id THEN
            RAISE EXCEPTION 'Execution rejected: approval % belongs to a different incident', NEW.approval_id;
        END IF;

        IF v_approval.runbook_id <> NEW.runbook_id THEN
            RAISE EXCEPTION 'Execution rejected: approval % runbook does not match execution runbook', NEW.approval_id;
        END IF;

        IF v_approval.runbook_version <> NEW.runbook_version THEN
            RAISE EXCEPTION 'Execution rejected: approval % runbook_version (%) does not match execution runbook_version (%)',
                NEW.approval_id, v_approval.runbook_version, NEW.runbook_version;
        END IF;

        IF v_approval.requested_action_key <> NEW.action_key THEN
            RAISE EXCEPTION 'Execution rejected: approval % action_key (%) does not match execution action_key (%)',
                NEW.approval_id, v_approval.requested_action_key, NEW.action_key;
        END IF;

        IF v_approval.action_parameters <> NEW.action_parameters THEN
            RAISE EXCEPTION 'Execution rejected: execution action_parameters do not match approved action_parameters';
        END IF;

        IF v_approval.priority_snapshot <> v_incident.priority THEN
            RAISE EXCEPTION 'Execution rejected: approval priority_snapshot (%) does not match incident priority (%)',
                v_approval.priority_snapshot, v_incident.priority;
        END IF;

        IF TG_OP = 'INSERT' AND v_approval.expires_at IS NOT NULL AND v_approval.decided_at > v_approval.expires_at THEN
            RAISE EXCEPTION 'Execution rejected: approval % expired prior to decision', NEW.approval_id;
        END IF;

    ELSIF NEW.execution_mode = 'p4_auto_approved' THEN
        -- 3. P4 autonomous execution protection.
        IF NEW.approval_id IS NOT NULL THEN
            RAISE EXCEPTION 'p4_auto_approved executions must not reference a manual approval_id';
        END IF;

        IF v_incident.priority <> 'P4' THEN
            RAISE EXCEPTION 'p4_auto_approved is restricted to P4 incidents (got %)', v_incident.priority;
        END IF;

        IF v_require_live_runbook AND (
            NOT v_runbook.auto_executable
            OR v_runbook.risk_level <> 'low'
            OR v_runbook.approval_policy <> 'auto_if_low_risk_p4'
        ) THEN
            RAISE EXCEPTION 'Runbook % is not authorized for P4 autonomous execution', NEW.runbook_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_runbook_executions_enforce_policy
    BEFORE INSERT OR UPDATE ON public.runbook_executions
    FOR EACH ROW
    EXECUTE FUNCTION public.enforce_runbook_execution_policy();

-- ----------------------------------------------------------------------------
-- Audit log append-only protection trigger:
--   - Blocks all DELETE operations on audit_logs.
--   - Blocks all ordinary UPDATE operations on audit_logs, permitting ONLY
--     PostgreSQL's internal ON DELETE SET NULL referential cleanup when a
--     referenced parent row has already been deleted.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_audit_logs_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'audit_logs is append-only; DELETE operations are prohibited';
    END IF;

    -- Allow only pure FK nullification triggered by parent deletion (ON DELETE SET NULL).
    IF NEW.id <> OLD.id
       OR NEW.event_category <> OLD.event_category
       OR NEW.action <> OLD.action
       OR NEW.outcome <> OLD.outcome
       OR NEW.actor_type <> OLD.actor_type
       OR NEW.actor_identifier <> OLD.actor_identifier
       OR NEW.source_ip IS DISTINCT FROM OLD.source_ip
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.metadata <> OLD.metadata
       OR NEW.occurred_at <> OLD.occurred_at
       OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'audit_logs is append-only; audit payloads cannot be updated';
    END IF;

    IF NEW.incident_id IS DISTINCT FROM OLD.incident_id THEN
        IF NEW.incident_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM public.incidents WHERE id = OLD.incident_id) THEN
            RAISE EXCEPTION 'audit_logs is append-only; incident_id cannot be manually updated';
        END IF;
    END IF;

    IF NEW.approval_id IS DISTINCT FROM OLD.approval_id THEN
        IF NEW.approval_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM public.approvals WHERE id = OLD.approval_id) THEN
            RAISE EXCEPTION 'audit_logs is append-only; approval_id cannot be manually updated';
        END IF;
    END IF;

    IF NEW.runbook_id IS DISTINCT FROM OLD.runbook_id THEN
        IF NEW.runbook_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM public.runbooks WHERE id = OLD.runbook_id) THEN
            RAISE EXCEPTION 'audit_logs is append-only; runbook_id cannot be manually updated';
        END IF;
    END IF;

    IF NEW.execution_id IS DISTINCT FROM OLD.execution_id THEN
        IF NEW.execution_id IS NOT NULL
           OR EXISTS (SELECT 1 FROM public.runbook_executions WHERE id = OLD.execution_id) THEN
            RAISE EXCEPTION 'audit_logs is append-only; execution_id cannot be manually updated';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_audit_logs_append_only
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION public.protect_audit_logs_append_only();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- Enable RLS on every table without creating permissive anon/public policies.
-- Direct anon/authenticated client access remains denied by default until
-- explicit user-scoped policies are introduced alongside authentication.
-- ============================================================================
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.runbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incidents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.runbook_executions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incident_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

COMMIT;
