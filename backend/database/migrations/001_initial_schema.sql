-- ============================================================================
-- VIGILOPS PostgreSQL Initial Schema — Version 1 MVP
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
-- Policy & Safety Notes:
--   - Priorities are strictly P1, P2, P3, and P4 (P5 is never permitted).
--   - P1: human-led remediation; no autonomous execution.
--   - P2 / P3: human approval required before execution.
--   - P4: only explicitly pre-authorized low-risk allowlisted actions may
--     execute automatically (enforced by FastAPI policy engine + DB checks).
--   - Gemini AI may analyze and recommend only; it never authorizes or runs
--     arbitrary shell commands.
--
-- Security / RLS Notes:
--   - Row Level Security (RLS) is enabled on all 7 tables.
--   - No permissive anonymous or public policies are created in this migration.
--   - With RLS enabled and no policies defined, direct anon/authenticated
--     PostgREST access is denied by default (fail-closed).
--   - Trusted FastAPI backend requests use the server-side Supabase secret key
--     (`sb_secret_...`), which operates with elevated privileges server-side.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Shared trigger function to maintain `updated_at` timestamps automatically.
-- Uses a fixed `search_path` for Supabase security best practices.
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
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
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
    matching_conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
    diagnostic_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    allowlisted_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    risk_level TEXT NOT NULL
        CHECK (risk_level IN ('low', 'medium', 'high', 'critical')),
    approval_policy TEXT NOT NULL
        CHECK (approval_policy IN ('human_led_only', 'approval_required', 'auto_if_low_risk_p4')),
    auto_executable BOOLEAN NOT NULL DEFAULT false,
    rollback_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    verification_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT true,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Only explicitly pre-authorized low-risk P4 runbooks may allow auto-execution.
    CONSTRAINT chk_runbooks_auto_exec_policy CHECK (
        (NOT auto_executable)
        OR (risk_level = 'low' AND approval_policy = 'auto_if_low_risk_p4')
    )
);

CREATE INDEX idx_runbooks_incident_type_active ON public.runbooks (incident_type, is_active);
CREATE INDEX idx_runbooks_risk_level ON public.runbooks (risk_level);
CREATE INDEX idx_runbooks_approval_policy ON public.runbooks (approval_policy);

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
    telemetry_evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
    ai_analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
    ai_recommendations JSONB NOT NULL DEFAULT '[]'::jsonb,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_incidents_resolved_after_detected CHECK (
        resolved_at IS NULL OR resolved_at >= detected_at
    )
);

CREATE INDEX idx_incidents_service_id ON public.incidents (service_id);
CREATE INDEX idx_incidents_matched_runbook_id ON public.incidents (matched_runbook_id);
CREATE INDEX idx_incidents_status ON public.incidents (status);
CREATE INDEX idx_incidents_priority ON public.incidents (priority);
CREATE INDEX idx_incidents_status_priority ON public.incidents (status, priority);
CREATE INDEX idx_incidents_incident_type ON public.incidents (incident_type);
CREATE INDEX idx_incidents_source_type ON public.incidents (source_type);
CREATE INDEX idx_incidents_agent_identifier ON public.incidents (agent_identifier);
CREATE INDEX idx_incidents_detected_at ON public.incidents (detected_at DESC);
CREATE INDEX idx_incidents_created_at ON public.incidents (created_at DESC);
CREATE INDEX idx_incidents_resolved_at ON public.incidents (resolved_at DESC);

CREATE TRIGGER trg_incidents_set_updated_at
    BEFORE UPDATE ON public.incidents
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. APPROVALS
-- Human-in-the-loop approval requests and decisions for proposed actions.
-- ============================================================================
CREATE TABLE public.approvals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES public.incidents (id) ON DELETE CASCADE,
    runbook_id UUID REFERENCES public.runbooks (id) ON DELETE SET NULL,
    priority_snapshot TEXT NOT NULL
        CHECK (priority_snapshot IN ('P1', 'P2', 'P3', 'P4')),
    requested_action_key TEXT NOT NULL,
    requested_action_summary TEXT NOT NULL,
    action_parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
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
        OR (decided_at IS NOT NULL AND reviewer_identifier IS NOT NULL)
    ),
    CONSTRAINT chk_approvals_expiry_after_request CHECK (
        expires_at IS NULL OR expires_at >= requested_at
    )
);

CREATE INDEX idx_approvals_incident_id ON public.approvals (incident_id);
CREATE INDEX idx_approvals_runbook_id ON public.approvals (runbook_id);
CREATE INDEX idx_approvals_status ON public.approvals (status);
CREATE INDEX idx_approvals_requested_at ON public.approvals (requested_at DESC);
CREATE INDEX idx_approvals_decided_at ON public.approvals (decided_at DESC);
CREATE INDEX idx_approvals_expires_at ON public.approvals (expires_at);

CREATE TRIGGER trg_approvals_set_updated_at
    BEFORE UPDATE ON public.approvals
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 5. RUNBOOK_EXECUTIONS
-- Tracks allowlisted runbook execution attempts, outputs, and verification.
-- ============================================================================
CREATE TABLE public.runbook_executions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES public.incidents (id) ON DELETE CASCADE,
    runbook_id UUID NOT NULL REFERENCES public.runbooks (id) ON DELETE RESTRICT,
    approval_id UUID REFERENCES public.approvals (id) ON DELETE SET NULL,
    execution_mode TEXT NOT NULL
        CHECK (execution_mode IN ('human_approved', 'p4_auto_approved')),
    action_key TEXT NOT NULL,
    action_parameters JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
    triggered_by TEXT NOT NULL,
    target_agent_identifier TEXT NOT NULL,
    execution_result JSONB NOT NULL DEFAULT '{}'::jsonb,
    verification_result JSONB NOT NULL DEFAULT '{}'::jsonb,
    rollback_result JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_message TEXT,
    queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Any non-P4-auto execution must reference an approval record; FastAPI
    -- remains authoritative for verifying the approval status and P1/P2/P3/P4 rules.
    CONSTRAINT chk_executions_approval_link CHECK (
        execution_mode = 'p4_auto_approved' OR approval_id IS NOT NULL
    ),
    CONSTRAINT chk_executions_timestamps CHECK (
        (started_at IS NULL OR started_at >= queued_at)
        AND (completed_at IS NULL OR completed_at >= queued_at)
        AND (completed_at IS NULL OR started_at IS NULL OR completed_at >= started_at)
    )
);

CREATE INDEX idx_runbook_executions_incident_id ON public.runbook_executions (incident_id);
CREATE INDEX idx_runbook_executions_runbook_id ON public.runbook_executions (runbook_id);
CREATE INDEX idx_runbook_executions_approval_id ON public.runbook_executions (approval_id);
CREATE INDEX idx_runbook_executions_status ON public.runbook_executions (status);
CREATE INDEX idx_runbook_executions_queued_at ON public.runbook_executions (queued_at DESC);
CREATE INDEX idx_runbook_executions_completed_at ON public.runbook_executions (completed_at DESC);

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
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_incident_events_incident_id ON public.incident_events (incident_id);
CREATE INDEX idx_incident_events_incident_occurred ON public.incident_events (incident_id, occurred_at ASC);
CREATE INDEX idx_incident_events_event_type ON public.incident_events (event_type);
CREATE INDEX idx_incident_events_occurred_at ON public.incident_events (occurred_at DESC);

-- ============================================================================
-- 7. AUDIT_LOGS
-- Security-sensitive audit trail (approval decisions, execution attempts,
-- policy enforcement, escalations). Uses ON DELETE SET NULL on references so
-- audit records are preserved.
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
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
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
