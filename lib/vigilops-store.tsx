"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { INITIAL_APPROVALS, INITIAL_INCIDENTS } from "@/lib/mock-data";
import {
  advanceSessionTelemetry,
  applySimulatedRemediation,
  buildAlertFromSession,
  canAuthorizeRemediation,
  computeTopologySnapshots,
  createSimulationLaunchBundle,
  evaluateScenarioPriority,
  updateLifecycleStage,
  verifySimulationRecovery,
} from "@/lib/simulation";
import type {
  ApprovalDecision,
  ApprovalRequest,
  Incident,
  IncidentScenarioKey,
  NotificationEntry,
  NotificationItem,
  ServiceName,
  TimelineEvent,
} from "@/types";
import type {
  ServiceTelemetrySnapshot,
  SimulationAlert,
  SimulationSession,
} from "@/types/simulation";

type StoreState = {
  incidents: Incident[];
  approvals: ApprovalRequest[];
  selectedIncidentId: string;
  readNotificationIds: string[];
  simulations: SimulationSession[];
  activeSimulationId: string | null;
  alerts: SimulationAlert[];
  alertOverlayOpen: boolean;
  focusedAlertId: string | null;
  nextSimSequence: number;
};

type StoreAction =
  | { type: "select-incident"; incidentId: string }
  | { type: "decide-approval"; approvalId: string; decision: ApprovalDecision; decidedAt: string }
  | { type: "finish-execution"; approvalId: string; completedAt: string }
  | { type: "mark-notifications-read"; notificationIds: string[] }
  | { type: "launch-simulation"; scenarioKey: IncidentScenarioKey; startedAt: string }
  | { type: "select-simulation"; simulationId: string }
  | { type: "advance-sim-ai"; simulationId: string; timestamp: string }
  | { type: "advance-sim-policy"; simulationId: string; timestamp: string }
  | { type: "tick-sim-telemetry"; nowIso: string }
  | { type: "trigger-p1-remediation"; simulationId: string; startedAt: string }
  | { type: "execute-sim-remediation"; simulationId: string; completedAt: string }
  | { type: "verify-sim-recovery"; simulationId: string; checkedAt: string }
  | { type: "escalate-simulation"; simulationId: string; timestamp: string }
  | { type: "toggle-sim-recovery-failure"; simulationId: string }
  | { type: "retry-sim-investigation"; simulationId: string; timestamp: string }
  | { type: "dismiss-alert"; alertId: string }
  | { type: "focus-alert"; alertId: string }
  | { type: "open-alert-for-session"; simulationId: string }
  | { type: "close-alert-overlay" }
  | { type: "reset-simulation"; simulationId: string; timestamp: string }
  | { type: "reset-all-simulations"; timestamp: string };

type TimelineInput = Pick<TimelineEvent, "time" | "actor" | "label">;

type VigilopsContextValue = {
  isReady: boolean;
  incidents: Incident[];
  approvals: ApprovalRequest[];
  selectedIncidentId: string;
  selectIncident: (incidentId: string) => void;
  decideApproval: (approvalId: string, decision: ApprovalDecision) => void;
  notifications: NotificationEntry[];
  unreadNotificationCount: number;
  markAllNotificationsRead: () => void;
  simulations: SimulationSession[];
  activeSimulationId: string | null;
  activeSimulation: SimulationSession | null;
  topology: Record<ServiceName, ServiceTelemetrySnapshot>;
  alerts: SimulationAlert[];
  alertOverlayOpen: boolean;
  focusedAlertId: string | null;
  launchSimulation: (scenarioKey: IncidentScenarioKey) => string;
  selectSimulation: (simulationId: string) => void;
  triggerP1HumanLedRemediation: (simulationId: string) => void;
  escalateSimulation: (simulationId: string) => void;
  toggleSimulateRecoveryFailure: (simulationId: string) => void;
  retrySimulationInvestigation: (simulationId: string) => void;
  dismissAlert: (alertId: string) => void;
  focusAlert: (alertId: string) => void;
  openAlertForSession: (simulationId: string) => void;
  closeAlertOverlay: () => void;
  resetSimulation: (simulationId: string) => void;
  resetAllSimulations: () => void;
};

const EXECUTION_DURATION_MS = 2000;
const STORE_READY_DELAY_MS = 450;
const AI_STAGE_DELAY_MS = 650;
const POLICY_STAGE_DELAY_MS = 1250;
const SIM_EXECUTION_DELAY_MS = 950;
const SIM_VERIFICATION_DELAY_MS = 1550;
const TELEMETRY_TICK_INTERVAL_MS = 2000;
const MAX_TELEMETRY_POINTS = 24;

const VigilopsContext = createContext<VigilopsContextValue | null>(null);

function appendTimelineEvent(incident: Incident, event: TimelineInput): Incident {
  const nextEvent: TimelineEvent = {
    id: `${incident.id}-${incident.timeline.length + 1}`,
    ...event,
  };
  return { ...incident, timeline: [...incident.timeline, nextEvent] };
}

function syncAlertForSession(
  alerts: SimulationAlert[],
  session: SimulationSession,
): SimulationAlert[] {
  const existing = alerts.find((a) => a.simulationId === session.simulationId);
  if (!existing) return alerts;
  const refreshed = buildAlertFromSession(session, existing.dismissed);
  return alerts.map((a) => (a.simulationId === session.simulationId ? refreshed : a));
}

function updateSessionById(
  simulations: SimulationSession[],
  simulationId: string,
  updater: (session: SimulationSession) => SimulationSession,
): { simulations: SimulationSession[]; updated: SimulationSession | null } {
  let updated: SimulationSession | null = null;
  const next = simulations.map((session) => {
    if (session.simulationId !== simulationId) return session;
    updated = updater(session);
    return updated;
  });
  return { simulations: next, updated };
}

function storeReducer(state: StoreState, action: StoreAction): StoreState {
  switch (action.type) {
    case "select-incident":
      return { ...state, selectedIncidentId: action.incidentId };

    case "decide-approval": {
      const approval = state.approvals.find((item) => item.id === action.approvalId);
      if (approval?.status !== "pending") return state;

      const isApproved = action.decision === "approve";
      const linkedSession = state.simulations.find(
        (s) => s.approvalId === approval.id && s.status !== "reset" && s.status !== "resolved",
      );

      if (linkedSession) {
        if (linkedSession.priority === "P1") {
          return state;
        }

        const approvals = state.approvals.map((item): ApprovalRequest =>
          item.id === approval.id
            ? {
                ...item,
                status: isApproved ? "approved" : "rejected",
                decidedAt: action.decidedAt,
                executionResult: isApproved
                  ? `Controlled simulated action (${linkedSession.actionId}) queued for execution.`
                  : "Not executed. Rejected by operator.",
              }
            : item,
        );

        const { simulations, updated } = updateSessionById(
          state.simulations,
          linkedSession.simulationId,
          (session) => {
            let lifecycle = updateLifecycleStage(
              session.lifecycle,
              "human_approval",
              isApproved ? "Completed" : "Failed",
              isApproved
                ? `Approved by On-Call Operator (${approval.id}).`
                : `Rejected by On-Call Operator (${approval.id}).`,
              action.decidedAt,
            );

            lifecycle = isApproved
              ? updateLifecycleStage(
                  lifecycle,
                  "remediation_execution",
                  "In progress",
                  `Executing ${session.actionId} in simulated environment...`,
                  action.decidedAt,
                )
              : updateLifecycleStage(
                  lifecycle,
                  "outcome",
                  "Completed",
                  "Incident escalated to manual handling after operator rejection.",
                  action.decidedAt,
                );

            return {
              ...session,
              status: isApproved ? "remediating" : "escalated",
              approval: {
                ...session.approval,
                status: isApproved ? "Approved by operator" : "Rejected by operator",
                approver: "On-Call Engineer",
                decidedAt: action.decidedAt,
              },
              execution: {
                ...session.execution,
                status: isApproved ? "In progress" : "Not started",
                startedAt: isApproved ? action.decidedAt : undefined,
                result: isApproved
                  ? `Running controlled action ${session.actionId} on simulated ${session.service}...`
                  : "Remediation cancelled after human rejection.",
              },
              lifecycle,
            };
          },
        );

        const incidents = state.incidents.map((incident): Incident => {
          if (incident.id !== approval.incidentId) return incident;
          const nextIncident: Incident = {
            ...incident,
            status: isApproved ? "Remediating" : "Manual Handling",
            approvalStatus: isApproved
              ? `Approved by operator (${approval.id})`
              : `Rejected by operator (${approval.id})`,
            executionStatus: isApproved
              ? `Running ${linkedSession.actionId} in simulated environment`
              : "Not executed (handed to manual handling)",
            verificationStatus: isApproved ? "Pending recovery verification" : "Manual handling required",
          };
          return appendTimelineEvent(nextIncident, {
            time: action.decidedAt,
            actor: "Human",
            label: isApproved
              ? `Operator approved ${linkedSession.actionId} (${approval.id})`
              : `Operator rejected proposed remediation (${approval.id}) and escalated to manual handling`,
          });
        });

        const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
        return { ...state, approvals, simulations, incidents, alerts };
      }

      const approvals = state.approvals.map((item): ApprovalRequest =>
        item.id === approval.id
          ? {
              ...item,
              status: isApproved ? "approved" : "rejected",
              decidedAt: action.decidedAt,
              executionResult: isApproved
                ? "Execution in progress (simulated in the mock environment)."
                : "Not executed. Rejected by engineer.",
            }
          : item,
      );

      const incidents = state.incidents.map((incident): Incident => {
        if (incident.id !== approval.incidentId) return incident;
        const updated: Incident = {
          ...incident,
          status: isApproved ? "Remediating" : "Manual Handling",
          approvalStatus: isApproved
            ? `Approved in mock UI (${approval.id})`
            : `Rejected in mock UI (${approval.id})`,
          executionStatus: isApproved
            ? "Simulating controlled remediation in mock UI"
            : "Not executed (handed to manual handling)",
          verificationStatus: isApproved ? "Pending simulated verification" : "Manual verification required",
        };
        return appendTimelineEvent(updated, {
          time: action.decidedAt,
          actor: "Human",
          label: isApproved
            ? `Approved in mock UI: ${approval.proposedAction}`
            : "Rejected proposed action and handed to manual handling",
        });
      });

      return { ...state, approvals, incidents };
    }

    case "finish-execution": {
      const approval = state.approvals.find((item) => item.id === action.approvalId);
      if (approval?.status !== "approved") return state;

      const approvals = state.approvals.map((item): ApprovalRequest =>
        item.id === approval.id
          ? {
              ...item,
              executionResult: "Simulated execution succeeded. Mock state only; no backend or infrastructure was changed.",
            }
          : item,
      );

      const incidents = state.incidents.map((incident): Incident => {
        if (incident.id !== approval.incidentId) return incident;
        const resolved: Incident = {
          ...incident,
          status: "Resolved",
          executionStatus: "Completed in simulated environment",
          verificationStatus: "Passed (simulated recovery check)",
        };
        return appendTimelineEvent(resolved, {
          time: action.completedAt,
          actor: "System",
          label: "Recovery verification passed (simulated)",
        });
      });

      return { ...state, approvals, incidents };
    }

    case "mark-notifications-read":
      return {
        ...state,
        readNotificationIds: Array.from(new Set([...state.readNotificationIds, ...action.notificationIds])),
      };

    case "launch-simulation": {
      const existingActive = state.simulations.find(
        (s) => s.scenarioKey === action.scenarioKey && s.status !== "resolved" && s.status !== "reset",
      );
      if (existingActive) {
        const existingAlert = state.alerts.find((a) => a.simulationId === existingActive.simulationId);
        return {
          ...state,
          activeSimulationId: existingActive.simulationId,
          selectedIncidentId: existingActive.incidentId,
          focusedAlertId: existingAlert?.id ?? state.focusedAlertId,
          alertOverlayOpen: true,
        };
      }

      const bundle = createSimulationLaunchBundle({
        sequenceNumber: state.nextSimSequence,
        scenarioKey: action.scenarioKey,
        startedAt: action.startedAt,
      });

      const alert = buildAlertFromSession(bundle.session, false);

      return {
        ...state,
        incidents: [bundle.incident, ...state.incidents],
        simulations: [bundle.session, ...state.simulations],
        activeSimulationId: bundle.session.simulationId,
        selectedIncidentId: bundle.incident.id,
        alerts: [alert, ...state.alerts],
        focusedAlertId: alert.id,
        alertOverlayOpen: true,
        nextSimSequence: state.nextSimSequence + 1,
      };
    }

    case "select-simulation": {
      const sim = state.simulations.find((s) => s.simulationId === action.simulationId);
      return {
        ...state,
        activeSimulationId: action.simulationId,
        selectedIncidentId: sim?.incidentId ?? state.selectedIncidentId,
      };
    }

    case "advance-sim-ai": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status === "reset" || target.status === "resolved") return state;

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          let lifecycle = updateLifecycleStage(
            session.lifecycle,
            "ai_analysis",
            "Completed",
            `Demo AI hypothesis ready (${session.demoAiAnalysis.confidenceEstimate}) targeting ${session.runbookId}.`,
            action.timestamp,
          );
          lifecycle = updateLifecycleStage(
            lifecycle,
            "policy_evaluation",
            "In progress",
            "Evaluating incident priority and approval policy...",
            action.timestamp,
          );
          return {
            ...session,
            demoAiAnalysis: { ...session.demoAiAnalysis, status: "Completed" },
            lifecycle,
          };
        },
      );

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          aiAnalysis: {
            ...incident.aiAnalysis,
            analysisStatus: `Demo AI analysis completed (${target.demoAiAnalysis.confidenceEstimate})`,
          },
        };
        return appendTimelineEvent(next, {
          time: action.timestamp,
          actor: "AI",
          label: `Demo AI matched scenario ${target.scenarioKey} to ${target.runbookId}`,
        });
      });

      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
      return { ...state, simulations, incidents, alerts };
    }

    case "advance-sim-policy": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status === "reset" || target.status === "resolved") return state;

      const priorityEval = evaluateScenarioPriority(target.scenarioKey);
      let createdApproval: ApprovalRequest | null = null;

      if (priorityEval.requiresApproval && !target.approvalId) {
        const suffix = target.simulationId.replace("SIM-", "");
        createdApproval = {
          id: `APR-SIM-${suffix}`,
          incidentId: target.incidentId,
          scenarioKey: target.scenarioKey,
          priority: priorityEval.priority,
          proposedAction: `${target.demoAiAnalysis.recommendedRemediation} (Action: ${target.actionId})`,
          riskLevel: priorityEval.riskLevel,
          reason: priorityEval.rationale,
          requestedAt: action.timestamp,
          status: "pending",
        };
      }

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          let lifecycle = updateLifecycleStage(
            session.lifecycle,
            "policy_evaluation",
            "Completed",
            priorityEval.humanLedOnly
              ? "P1 policy enforced: human-led handling mandatory; auto-approval & auto-execution disabled."
              : `${priorityEval.priority} policy enforced: operator approval required prior to remediation.`,
            action.timestamp,
          );

          lifecycle = updateLifecycleStage(
            lifecycle,
            "human_approval",
            "Awaiting approval",
            priorityEval.humanLedOnly
              ? "Awaiting explicit on-call engineer human-led decision (P1 cannot auto-approve)."
              : `Approval request ${createdApproval?.id ?? session.approvalId} awaiting operator decision.`,
            action.timestamp,
          );

          return {
            ...session,
            approvalId: createdApproval?.id ?? session.approvalId,
            approval: priorityEval.humanLedOnly
              ? {
                  requirement: "P1 Human-Led Command (never auto-approved or auto-executed)",
                  status: "Human intervention required (P1)",
                  approver: "On-Call Engineer (Human-Led)",
                }
              : {
                  requirement: `${priorityEval.priority} Operator Approval Required`,
                  status: "Awaiting human approval",
                  approver: "Awaiting On-Call Engineer",
                },
            execution: {
              ...session.execution,
              status: priorityEval.humanLedOnly
                ? "Blocked (P1 human-led)"
                : "Blocked (Awaiting approval)",
            },
            lifecycle,
          };
        },
      );

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          status: priorityEval.humanLedOnly ? "Investigating" : "Awaiting Approval",
          approvalStatus: priorityEval.humanLedOnly
            ? "Human intervention required (P1 human-led)"
            : `Awaiting human approval (${createdApproval?.id ?? ""})`,
          executionStatus: priorityEval.humanLedOnly
            ? "Blocked — P1 never executes automatically"
            : "Blocked until human approval",
        };
        return appendTimelineEvent(next, {
          time: action.timestamp,
          actor: "System",
          label: priorityEval.humanLedOnly
            ? "Policy check enforced P1 human-led requirement (auto-execution blocked)"
            : `Policy check raised approval request ${createdApproval?.id ?? ""}`,
        });
      });

      const approvals = createdApproval ? [createdApproval, ...state.approvals] : state.approvals;
      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;

      return { ...state, simulations, approvals, incidents, alerts };
    }

    case "tick-sim-telemetry": {
      let changed = false;
      let nextAlerts = state.alerts;

      const simulations = state.simulations.map((session) => {
        if (session.status !== "active" && session.status !== "remediating") {
          return session;
        }
        changed = true;
        const { currentMetrics, nextPoint } = advanceSessionTelemetry(session, action.nowIso);
        const updatedSession: SimulationSession = {
          ...session,
          tickCount: session.tickCount + 1,
          currentMetrics,
          telemetrySeries: [...session.telemetrySeries, nextPoint].slice(-MAX_TELEMETRY_POINTS),
        };
        nextAlerts = syncAlertForSession(nextAlerts, updatedSession);
        return updatedSession;
      });

      return changed ? { ...state, simulations, alerts: nextAlerts } : state;
    }

    case "trigger-p1-remediation": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target) return state;

      const auth = canAuthorizeRemediation(target, "p1_human_led");
      if (!auth.allowed) return state;

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          let lifecycle = updateLifecycleStage(
            session.lifecycle,
            "human_approval",
            "Completed",
            "Human-led P1 command authorized directly by On-Call Engineer.",
            action.startedAt,
          );
          lifecycle = updateLifecycleStage(
            lifecycle,
            "remediation_execution",
            "In progress",
            `Running human-led action ${session.actionId} in simulated environment...`,
            action.startedAt,
          );
          return {
            ...session,
            status: "remediating",
            approval: {
              ...session.approval,
              approver: "On-Call Engineer (Human-Led Command)",
              decidedAt: action.startedAt,
            },
            execution: {
              ...session.execution,
              status: "In progress",
              startedAt: action.startedAt,
              result: `Executing human-led action ${session.actionId} on simulated ${session.service}...`,
            },
            lifecycle,
          };
        },
      );

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          status: "Remediating",
          approvalStatus: "Human-led P1 command authorized by On-Call Engineer",
          executionStatus: `Running human-led action ${target.actionId}`,
          verificationStatus: "Pending recovery verification",
        };
        return appendTimelineEvent(next, {
          time: action.startedAt,
          actor: "Human",
          label: `Engineer initiated human-led P1 remediation (${target.actionId})`,
        });
      });

      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
      return { ...state, simulations, incidents, alerts };
    }

    case "execute-sim-remediation": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status !== "remediating") return state;

      const remediatedMetrics = applySimulatedRemediation({
        scenarioKey: target.scenarioKey,
        baseline: target.baselineMetrics,
        current: target.currentMetrics,
        simulateRecoveryFailure: target.simulateRecoveryFailure,
      });

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          const nextTick = session.tickCount + 1;
          const nextPoint = {
            tick: nextTick,
            timestamp: action.completedAt,
            label: action.completedAt.slice(11, 19),
            cpuPct: remediatedMetrics.cpuPct,
            memoryPct: remediatedMetrics.memoryPct,
            diskUsedPct: remediatedMetrics.diskUsedPct,
            latencyMs: remediatedMetrics.latencyMs,
            activeRequests: remediatedMetrics.activeRequests,
            errorRatePct: remediatedMetrics.errorRatePct,
          };

          let lifecycle = updateLifecycleStage(
            session.lifecycle,
            "remediation_execution",
            "Completed",
            `Executed ${session.actionId} on simulated ${session.service}.`,
            action.completedAt,
          );
          lifecycle = updateLifecycleStage(
            lifecycle,
            "recovery_verification",
            "In progress",
            "Evaluating simulated service telemetry against recovery thresholds...",
            action.completedAt,
          );

          return {
            ...session,
            tickCount: nextTick,
            currentMetrics: remediatedMetrics,
            telemetrySeries: [...session.telemetrySeries, nextPoint].slice(-MAX_TELEMETRY_POINTS),
            execution: {
              ...session.execution,
              status: "Completed",
              completedAt: action.completedAt,
              result: `Simulated action ${session.actionId} completed against ${session.service}.`,
            },
            lifecycle,
          };
        },
      );

      const approvals = target.approvalId
        ? state.approvals.map((a) =>
            a.id === target.approvalId
              ? {
                  ...a,
                  executionResult: `Simulated action ${target.actionId} completed; verifying recovery thresholds.`,
                }
              : a,
          )
        : state.approvals;

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          executionStatus: `Completed (${target.actionId})`,
          verificationStatus: "Verifying simulated telemetry...",
        };
        return appendTimelineEvent(next, {
          time: action.completedAt,
          actor: "System",
          label: `Simulated remediation ${target.actionId} completed; running recovery verification`,
        });
      });

      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
      return { ...state, simulations, approvals, incidents, alerts };
    }

    case "verify-sim-recovery": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status === "reset") return state;

      const report = verifySimulationRecovery(target, action.checkedAt);
      const passed = report.status === "Passed";

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          let lifecycle = updateLifecycleStage(
            session.lifecycle,
            "recovery_verification",
            passed ? "Completed" : "Failed",
            report.summary,
            action.checkedAt,
          );
          lifecycle = updateLifecycleStage(
            lifecycle,
            "outcome",
            passed ? "Completed" : "Pending",
            passed
              ? `Incident ${session.incidentId} resolved after verified recovery.`
              : "Incident remains open — recovery verification failed; re-investigation or escalation required.",
            passed ? action.checkedAt : undefined,
          );

          return {
            ...session,
            status: passed ? "resolved" : "active",
            resolvedAt: passed ? action.checkedAt : undefined,
            verification: report,
            lifecycle,
          };
        },
      );

      const approvals = target.approvalId
        ? state.approvals.map((a) =>
            a.id === target.approvalId
              ? {
                  ...a,
                  executionResult: passed
                    ? `Simulated ${target.actionId} succeeded and recovery verification passed.`
                    : `Simulated ${target.actionId} ran, but recovery verification failed threshold checks.`,
                }
              : a,
          )
        : state.approvals;

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          status: passed ? "Resolved" : "Investigating",
          verificationStatus: passed
            ? "Passed (simulated recovery verified)"
            : "Failed (metrics exceeded recovery threshold)",
        };
        return appendTimelineEvent(next, {
          time: action.checkedAt,
          actor: "System",
          label: passed
            ? `Recovery verification passed: ${report.summary}`
            : `Recovery verification failed: ${report.summary}`,
        });
      });

      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
      return { ...state, simulations, approvals, incidents, alerts };
    }

    case "escalate-simulation": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status === "reset") return state;

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          const lifecycle = updateLifecycleStage(
            session.lifecycle,
            "outcome",
            "Completed",
            `Incident ${session.incidentId} escalated to Incident Commander for manual resolution.`,
            action.timestamp,
          );
          return {
            ...session,
            status: "escalated",
            lifecycle,
          };
        },
      );

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          status: "Manual Handling",
          executionStatus:
            target.execution.status === "Completed"
              ? target.execution.result
              : "Escalated without automated remediation",
        };
        return appendTimelineEvent(next, {
          time: action.timestamp,
          actor: "Human",
          label: `Incident ${target.incidentId} escalated to Incident Commander for manual handling`,
        });
      });

      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
      return { ...state, simulations, incidents, alerts };
    }

    case "toggle-sim-recovery-failure": {
      const { simulations } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => ({
          ...session,
          simulateRecoveryFailure: !session.simulateRecoveryFailure,
        }),
      );
      return { ...state, simulations };
    }

    case "retry-sim-investigation": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status === "reset") return state;

      const { simulations, updated } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => {
          let lifecycle = updateLifecycleStage(
            session.lifecycle,
            "remediation_execution",
            "Pending",
            "Ready for controlled remediation retry.",
          );
          lifecycle = updateLifecycleStage(
            lifecycle,
            "recovery_verification",
            "Pending",
            "Pending recovery re-verification.",
          );
          return {
            ...session,
            status: "active",
            simulateRecoveryFailure: false,
            execution: {
              ...session.execution,
              status: session.priority === "P1" ? "Blocked (P1 human-led)" : "Not started",
              result: "Ready for re-investigation and controlled remediation retry.",
            },
            verification: {
              status: "Pending",
              summary: "Verification reset for follow-up controlled remediation attempt.",
              checks: [],
              serviceHealthBefore: session.currentMetrics.health,
            },
            lifecycle,
          };
        },
      );

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const next: Incident = {
          ...incident,
          status: target.priority === "P1" ? "Investigating" : "Awaiting Approval",
          verificationStatus: "Pending re-verification",
        };
        return appendTimelineEvent(next, {
          time: action.timestamp,
          actor: "Human",
          label: "Operator re-opened controlled investigation after failed recovery check",
        });
      });

      const alerts = updated ? syncAlertForSession(state.alerts, updated) : state.alerts;
      return { ...state, simulations, incidents, alerts };
    }

    case "dismiss-alert": {
      const alerts = state.alerts.map((alert) =>
        alert.id === action.alertId ? { ...alert, dismissed: true } : alert,
      );
      const remainingVisible = alerts.filter((a) => !a.dismissed);
      return {
        ...state,
        alerts,
        focusedAlertId: remainingVisible[0]?.id ?? null,
        alertOverlayOpen: remainingVisible.length > 0 && state.alertOverlayOpen,
      };
    }

    case "focus-alert":
      return { ...state, focusedAlertId: action.alertId, alertOverlayOpen: true };

    case "open-alert-for-session": {
      const alert = state.alerts.find((a) => a.simulationId === action.simulationId);
      if (!alert) return state;
      return {
        ...state,
        alerts: state.alerts.map((a) =>
          a.id === alert.id ? { ...a, dismissed: false } : a,
        ),
        focusedAlertId: alert.id,
        alertOverlayOpen: true,
      };
    }

    case "close-alert-overlay":
      return { ...state, alertOverlayOpen: false };

    case "reset-simulation": {
      const target = state.simulations.find((s) => s.simulationId === action.simulationId);
      if (!target || target.status === "reset") return state;

      const { simulations } = updateSessionById(
        state.simulations,
        action.simulationId,
        (session) => ({
          ...session,
          status: "reset",
          currentMetrics: { ...session.baselineMetrics },
        }),
      );

      const alerts = state.alerts.filter((a) => a.simulationId !== action.simulationId);
      const remainingVisible = alerts.filter((a) => !a.dismissed);

      const approvals = target.approvalId
        ? state.approvals.map((a) =>
            a.id === target.approvalId && a.status === "pending"
              ? {
                  ...a,
                  status: "rejected" as const,
                  decidedAt: action.timestamp,
                  executionResult: "Simulation reset by operator; baseline metrics restored.",
                }
              : a,
          )
        : state.approvals;

      const incidents = state.incidents.map((incident) => {
        if (incident.id !== target.incidentId) return incident;
        const preserved: Incident = {
          ...incident,
          executionStatus:
            incident.status === "Resolved"
              ? incident.executionStatus
              : "Simulation reset by operator (baseline restored)",
        };
        return appendTimelineEvent(preserved, {
          time: action.timestamp,
          actor: "System",
          label: `Simulation ${target.simulationId} reset by operator; fault cleared while preserving historical incident record`,
        });
      });

      const nextActiveSim =
        state.activeSimulationId === action.simulationId
          ? (simulations.find((s) => s.status !== "reset")?.simulationId ?? null)
          : state.activeSimulationId;

      return {
        ...state,
        simulations,
        approvals,
        incidents,
        alerts,
        activeSimulationId: nextActiveSim,
        focusedAlertId:
          state.focusedAlertId === `ALT-${action.simulationId}`
            ? (remainingVisible[0]?.id ?? null)
            : state.focusedAlertId,
        alertOverlayOpen:
          state.alertOverlayOpen && remainingVisible.length > 0 && alerts.length > 0,
      };
    }

    case "reset-all-simulations": {
      const activeIds = new Set(
        state.simulations.filter((s) => s.status !== "reset").map((s) => s.incidentId),
      );
      const pendingApprovalIds = new Set(
        state.simulations
          .filter((s) => s.status !== "reset" && s.approvalId)
          .map((s) => s.approvalId as string),
      );

      const simulations = state.simulations.map((session) =>
        session.status === "reset"
          ? session
          : {
              ...session,
              status: "reset" as const,
              currentMetrics: { ...session.baselineMetrics },
            },
      );

      const approvals = state.approvals.map((a) =>
        pendingApprovalIds.has(a.id) && a.status === "pending"
          ? {
              ...a,
              status: "rejected" as const,
              decidedAt: action.timestamp,
              executionResult: "All simulations reset by operator; baseline metrics restored.",
            }
          : a,
      );

      const incidents = state.incidents.map((incident) => {
        if (!activeIds.has(incident.id)) return incident;
        const preserved: Incident = {
          ...incident,
          executionStatus:
            incident.status === "Resolved"
              ? incident.executionStatus
              : "Simulation reset by operator (baseline restored)",
        };
        return appendTimelineEvent(preserved, {
          time: action.timestamp,
          actor: "System",
          label: "All active simulations reset by operator; baseline metrics restored and historical record preserved",
        });
      });

      return {
        ...state,
        simulations,
        approvals,
        incidents,
        alerts: [],
        activeSimulationId: null,
        focusedAlertId: null,
        alertOverlayOpen: false,
      };
    }
  }
}

function createInitialState(): StoreState {
  return {
    incidents: INITIAL_INCIDENTS,
    approvals: INITIAL_APPROVALS,
    selectedIncidentId: INITIAL_INCIDENTS[0].id,
    readNotificationIds: [],
    simulations: [],
    activeSimulationId: null,
    alerts: [],
    alertOverlayOpen: false,
    focusedAlertId: null,
    nextSimSequence: 1,
  };
}

export function VigilopsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(storeReducer, undefined, createInitialState);
  const [isReady, setIsReady] = useState(false);
  const timersRef = useRef<number[]>([]);
  const stateRef = useRef(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const scheduleTimeout = useCallback((fn: () => void, delayMs: number) => {
    const id = window.setTimeout(() => {
      timersRef.current = timersRef.current.filter((item) => item !== id);
      fn();
    }, delayMs);
    timersRef.current.push(id);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setIsReady(true), STORE_READY_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
      timersRef.current = [];
    };
  }, []);

  const hasTickingSessions = useMemo(
    () => state.simulations.some((s) => s.status === "active" || s.status === "remediating"),
    [state.simulations],
  );

  useEffect(() => {
    if (!hasTickingSessions) return;
    const interval = window.setInterval(() => {
      dispatch({ type: "tick-sim-telemetry", nowIso: new Date().toISOString() });
    }, TELEMETRY_TICK_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [hasTickingSessions]);

  const selectIncident = useCallback((incidentId: string) => {
    dispatch({ type: "select-incident", incidentId });
  }, []);

  const scheduleRemediationAndVerification = useCallback(
    (simulationId: string) => {
      scheduleTimeout(() => {
        dispatch({
          type: "execute-sim-remediation",
          simulationId,
          completedAt: new Date().toISOString(),
        });
      }, SIM_EXECUTION_DELAY_MS);

      scheduleTimeout(() => {
        const checkedAt = new Date().toISOString();
        const currentSim = stateRef.current.simulations.find(
          (s) => s.simulationId === simulationId,
        );
        dispatch({
          type: "verify-sim-recovery",
          simulationId,
          checkedAt,
        });
        if (currentSim && currentSim.status !== "reset") {
          const report = verifySimulationRecovery(currentSim, checkedAt);
          if (report.status === "Passed") {
            toast.success(`Incident ${currentSim.incidentId} resolved`, {
              description: report.summary,
            });
          } else {
            toast.error(`Recovery verification failed: ${currentSim.incidentId}`, {
              description: report.summary,
            });
          }
        }
      }, SIM_VERIFICATION_DELAY_MS);
    },
    [scheduleTimeout],
  );

  const decideApproval = useCallback(
    (approvalId: string, decision: ApprovalDecision) => {
      const decidedAt = new Date().toISOString();
      const linkedSession = stateRef.current.simulations.find(
        (s) => s.approvalId === approvalId && s.status !== "reset" && s.status !== "resolved",
      );

      dispatch({ type: "decide-approval", approvalId, decision, decidedAt });

      if (decision === "approve") {
        if (linkedSession) {
          scheduleRemediationAndVerification(linkedSession.simulationId);
        } else {
          scheduleTimeout(() => {
            dispatch({
              type: "finish-execution",
              approvalId,
              completedAt: new Date().toISOString(),
            });
          }, EXECUTION_DURATION_MS);
        }
      }
    },
    [scheduleRemediationAndVerification, scheduleTimeout],
  );

  const launchSimulation = useCallback(
    (scenarioKey: IncidentScenarioKey) => {
      const existingActive = stateRef.current.simulations.find(
        (s) => s.scenarioKey === scenarioKey && s.status !== "resolved" && s.status !== "reset",
      );
      if (existingActive) {
        dispatch({
          type: "launch-simulation",
          scenarioKey,
          startedAt: new Date().toISOString(),
        });
        return existingActive.simulationId;
      }

      const simId = `SIM-${String(stateRef.current.nextSimSequence).padStart(4, "0")}`;
      const startedAt = new Date().toISOString();
      dispatch({ type: "launch-simulation", scenarioKey, startedAt });

      scheduleTimeout(() => {
        dispatch({
          type: "advance-sim-ai",
          simulationId: simId,
          timestamp: new Date().toISOString(),
        });
      }, AI_STAGE_DELAY_MS);

      scheduleTimeout(() => {
        dispatch({
          type: "advance-sim-policy",
          simulationId: simId,
          timestamp: new Date().toISOString(),
        });
      }, POLICY_STAGE_DELAY_MS);

      return simId;
    },
    [scheduleTimeout],
  );

  const selectSimulation = useCallback((simulationId: string) => {
    dispatch({ type: "select-simulation", simulationId });
  }, []);

  const triggerP1HumanLedRemediation = useCallback(
    (simulationId: string) => {
      const session = stateRef.current.simulations.find(
        (s) => s.simulationId === simulationId,
      );
      if (!session) return;
      const auth = canAuthorizeRemediation(session, "p1_human_led");
      if (!auth.allowed) return;

      dispatch({
        type: "trigger-p1-remediation",
        simulationId,
        startedAt: new Date().toISOString(),
      });
      scheduleRemediationAndVerification(simulationId);
    },
    [scheduleRemediationAndVerification],
  );

  const escalateSimulation = useCallback((simulationId: string) => {
    dispatch({
      type: "escalate-simulation",
      simulationId,
      timestamp: new Date().toISOString(),
    });
  }, []);

  const toggleSimulateRecoveryFailure = useCallback((simulationId: string) => {
    dispatch({ type: "toggle-sim-recovery-failure", simulationId });
  }, []);

  const retrySimulationInvestigation = useCallback((simulationId: string) => {
    dispatch({
      type: "retry-sim-investigation",
      simulationId,
      timestamp: new Date().toISOString(),
    });
  }, []);

  const dismissAlert = useCallback((alertId: string) => {
    dispatch({ type: "dismiss-alert", alertId });
  }, []);

  const focusAlert = useCallback((alertId: string) => {
    dispatch({ type: "focus-alert", alertId });
  }, []);

  const openAlertForSession = useCallback((simulationId: string) => {
    dispatch({ type: "open-alert-for-session", simulationId });
  }, []);

  const closeAlertOverlay = useCallback(() => {
    dispatch({ type: "close-alert-overlay" });
  }, []);

  const resetSimulation = useCallback((simulationId: string) => {
    dispatch({
      type: "reset-simulation",
      simulationId,
      timestamp: new Date().toISOString(),
    });
  }, []);

  const resetAllSimulations = useCallback(() => {
    dispatch({
      type: "reset-all-simulations",
      timestamp: new Date().toISOString(),
    });
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    const notificationIds = [
      ...stateRef.current.incidents
        .filter((incident) => incident.priority === "P1")
        .map((incident) => `notif-${incident.id}`),
      ...stateRef.current.approvals
        .filter((approval) => approval.status === "pending")
        .map((approval) => `notif-${approval.id}`),
    ];
    dispatch({ type: "mark-notifications-read", notificationIds });
  }, []);

  const notifications = useMemo<NotificationItem[]>(() => {
    const criticalItems = state.incidents
      .filter((incident) => incident.priority === "P1")
      .map((incident) => ({
        id: `notif-${incident.id}`,
        title: `P1 incident: ${incident.id}`,
        description: incident.title,
        time: incident.detectedAt,
        href: `/incidents?open=${encodeURIComponent(incident.id)}`,
      }));

    const approvalItems = state.approvals
      .filter((approval) => approval.status === "pending")
      .map((approval) => ({
        id: `notif-${approval.id}`,
        title: `Approval needed: ${approval.incidentId}`,
        description: approval.proposedAction,
        time: approval.requestedAt,
        href: "/approvals",
      }));

    return [...criticalItems, ...approvalItems].sort((a, b) => b.time.localeCompare(a.time));
  }, [state.incidents, state.approvals]);

  const notificationEntries = useMemo<NotificationEntry[]>(
    () =>
      notifications.map((notification) => ({
        ...notification,
        isRead: state.readNotificationIds.includes(notification.id),
      })),
    [notifications, state.readNotificationIds],
  );

  const unreadNotificationCount = notificationEntries.filter((notification) => !notification.isRead).length;

  const topology = useMemo(
    () => computeTopologySnapshots(state.simulations),
    [state.simulations],
  );

  const activeSimulation = useMemo(
    () => state.simulations.find((s) => s.simulationId === state.activeSimulationId) ?? null,
    [state.simulations, state.activeSimulationId],
  );

  const value = useMemo<VigilopsContextValue>(
    () => ({
      isReady,
      incidents: state.incidents,
      approvals: state.approvals,
      selectedIncidentId: state.selectedIncidentId,
      selectIncident,
      decideApproval,
      notifications: notificationEntries,
      unreadNotificationCount,
      markAllNotificationsRead,
      simulations: state.simulations,
      activeSimulationId: state.activeSimulationId,
      activeSimulation,
      topology,
      alerts: state.alerts,
      alertOverlayOpen: state.alertOverlayOpen,
      focusedAlertId: state.focusedAlertId,
      launchSimulation,
      selectSimulation,
      triggerP1HumanLedRemediation,
      escalateSimulation,
      toggleSimulateRecoveryFailure,
      retrySimulationInvestigation,
      dismissAlert,
      focusAlert,
      openAlertForSession,
      closeAlertOverlay,
      resetSimulation,
      resetAllSimulations,
    }),
    [
      isReady,
      state.incidents,
      state.approvals,
      state.selectedIncidentId,
      selectIncident,
      decideApproval,
      notificationEntries,
      unreadNotificationCount,
      markAllNotificationsRead,
      state.simulations,
      state.activeSimulationId,
      activeSimulation,
      topology,
      state.alerts,
      state.alertOverlayOpen,
      state.focusedAlertId,
      launchSimulation,
      selectSimulation,
      triggerP1HumanLedRemediation,
      escalateSimulation,
      toggleSimulateRecoveryFailure,
      retrySimulationInvestigation,
      dismissAlert,
      focusAlert,
      openAlertForSession,
      closeAlertOverlay,
      resetSimulation,
      resetAllSimulations,
    ],
  );

  return <VigilopsContext.Provider value={value}>{children}</VigilopsContext.Provider>;
}

export function useVigilops() {
  const context = useContext(VigilopsContext);
  if (!context) {
    throw new Error("useVigilops must be used within VigilopsProvider");
  }
  return context;
}
