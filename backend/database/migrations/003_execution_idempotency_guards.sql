-- ============================================================================
-- VIGILOPS PostgreSQL Phase 4 Idempotency Guards — Version 1 MVP
-- Migration: 003_execution_idempotency_guards.sql
-- Depends on: 001_initial_schema.sql
--
-- Purpose:
--   Adds partial unique indexes to prevent concurrency races and replay bugs
--   during Phase 4 controlled remediation:
--     1. Prevent duplicate pending approvals for the same incident and action.
--     2. Prevent more than one queued or running execution for the same incident.
--     3. Prevent the same approval_id from being consumed by multiple active or
--        successfully completed executions.
--
-- Safety:
--   - Additive only; preserves all existing tables, constraints, triggers,
--     RLS settings, and seed data from 001 and 002.
--   - Uses IF NOT EXISTS so re-running is safe when no duplicates exist.
--
-- ============================================================================
-- PREFLIGHT CHECKS (run BEFORE applying this migration; each must return 0 rows)
-- ============================================================================
-- 1. Check for duplicate pending approvals on the same (incident_id, requested_action_key):
-- SELECT incident_id, requested_action_key, COUNT(*) AS duplicate_count
-- FROM public.approvals
-- WHERE status = 'pending'
-- GROUP BY incident_id, requested_action_key
-- HAVING COUNT(*) > 1;
--
-- 2. Check for multiple queued or running executions on the same incident_id:
-- SELECT incident_id, COUNT(*) AS active_execution_count
-- FROM public.runbook_executions
-- WHERE status IN ('queued', 'running')
-- GROUP BY incident_id
-- HAVING COUNT(*) > 1;
--
-- 3. Check for multiple active or succeeded executions referencing the same approval_id:
-- SELECT approval_id, COUNT(*) AS execution_count
-- FROM public.runbook_executions
-- WHERE approval_id IS NOT NULL
--   AND status IN ('queued', 'running', 'succeeded')
-- GROUP BY approval_id
-- HAVING COUNT(*) > 1;
--
-- ============================================================================
-- ROLLBACK SQL (run manually if you need to remove these Phase 4 indexes)
-- ============================================================================
-- BEGIN;
-- DROP INDEX IF EXISTS public.uq_runbook_executions_single_use_approval;
-- DROP INDEX IF EXISTS public.uq_runbook_executions_active_incident;
-- DROP INDEX IF EXISTS public.uq_approvals_pending_incident_action;
-- COMMIT;
-- ============================================================================

BEGIN;

-- 1. Prevent duplicate pending approvals for the same incident and action.
CREATE UNIQUE INDEX IF NOT EXISTS uq_approvals_pending_incident_action
    ON public.approvals (incident_id, requested_action_key)
    WHERE status = 'pending';

-- 2. Prevent more than one queued or running execution for the same incident.
CREATE UNIQUE INDEX IF NOT EXISTS uq_runbook_executions_active_incident
    ON public.runbook_executions (incident_id)
    WHERE status IN ('queued', 'running');

-- 3. Prevent the same approval_id from being consumed by multiple active or
--    successfully completed executions.
CREATE UNIQUE INDEX IF NOT EXISTS uq_runbook_executions_single_use_approval
    ON public.runbook_executions (approval_id)
    WHERE approval_id IS NOT NULL
      AND status IN ('queued', 'running', 'succeeded');

COMMIT;
