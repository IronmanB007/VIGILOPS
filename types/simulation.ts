import type {
  IncidentCategory,
  IncidentScenarioKey,
  Priority,
  RiskLevel,
  ServiceName,
  ServiceState,
} from "@/types";

export type SimRunbookId =
  | "RB-CPU-001"
  | "RB-DISK-001"
  | "RB-SVC-001"
  | "RB-MEM-001"
  | "RB-API-001";

export type SimActionId =
  | "mitigate_test_workload"
  | "cleanup_simulated_logs"
  | "restart_managed_service"
  | "mitigate_simulated_traffic";

export type SimPriority = Exclude<Priority, "P4">;

export type LifecycleStageStatus =
  | "Pending"
  | "In progress"
  | "Completed"
  | "Failed"
  | "Awaiting approval";

export type LifecycleStepKey =
  | "initialized"
  | "fault_injected"
  | "telemetry_generated"
  | "incident_detected"
  | "ai_analysis"
  | "policy_evaluation"
  | "human_approval"
  | "remediation_execution"
  | "recovery_verification"
  | "outcome";

export interface LifecycleStage {
  key: LifecycleStepKey;
  order: number;
  title: string;
  detail: string;
  status: LifecycleStageStatus;
  timestamp?: string;
}

export interface ServiceTelemetrySnapshot {
  service: ServiceName;
  health: ServiceState;
  cpuPct: number;
  memoryPct: number;
  diskUsedPct: number;
  latencyMs: number;
  activeRequests: number;
  errorRatePct: number;
  healthCheckPassing: boolean;
  queueDepth: number;
  activeIncidentId: string | null;
  activeFaultKey: IncidentScenarioKey | null;
}

export interface TelemetryPoint {
  tick: number;
  timestamp: string;
  label: string;
  cpuPct: number;
  memoryPct: number;
  diskUsedPct: number;
  latencyMs: number;
  activeRequests: number;
  errorRatePct: number;
}

export interface SimulationRunbook {
  id: SimRunbookId;
  title: string;
  description: string;
  applicableIncidentType: string;
  scenarioKey: IncidentScenarioKey;
  preconditions: string[];
  expectedOutcome: string;
  suggestedRemediationAction: string;
  actionId: SimActionId;
  verificationConditions: string[];
  uir01CategoryId: number;
}

export interface SimulationScenario {
  key: IncidentScenarioKey;
  code: string;
  title: string;
  affectedService: ServiceName;
  category: IncidentCategory;
  runbookId: SimRunbookId;
  actionId: SimActionId;
  faultLabel: string;
  detectionSummary: string;
  description: string;
  businessImpact: string;
  symptoms: string[];
  suggestedRemediation: string;
  primaryMetricLabel: string;
  recoveryThresholdLabel: string;
}

export interface SimulationPriorityEvaluation {
  priority: SimPriority;
  riskLevel: RiskLevel;
  rationale: string;
  requiresApproval: boolean;
  humanLedOnly: boolean;
}

export interface SimulationAlert {
  id: string;
  simulationId: string;
  incidentId: string;
  scenarioKey: IncidentScenarioKey;
  priority: SimPriority;
  badgeText: string;
  headline: string;
  description: string;
  affectedService: ServiceName;
  runbookId: SimRunbookId;
  detectedAt: string;
  evidenceBullets: string[];
  details: {
    detection: string;
    description: string;
    suggestedAction: string;
    aiAnalysisStatus: string;
    approvalStatus: string;
    executionStatus: string;
    verificationStatus: string;
  };
  dismissed: boolean;
}

export interface VerificationCheck {
  id: string;
  label: string;
  beforeValue: string;
  afterValue: string;
  threshold: string;
  passed: boolean;
}

export interface VerificationReport {
  status: "Pending" | "Passed" | "Failed";
  checkedAt?: string;
  summary: string;
  checks: VerificationCheck[];
  serviceHealthBefore?: ServiceState;
  serviceHealthAfter?: ServiceState;
}

export interface DemoAiAnalysisState {
  status: "Pending" | "In progress" | "Completed";
  probableRootCause: string;
  evidence: string[];
  confidenceEstimate: string;
  recommendedRemediation: string;
  reasoningSummary: string;
}

export interface SimulationApprovalState {
  requirement: string;
  status:
    | "Pending policy evaluation"
    | "Human intervention required (P1)"
    | "Awaiting human approval"
    | "Approved by operator"
    | "Rejected by operator";
  approver: string;
  decidedAt?: string;
}

export interface SimulationExecutionState {
  actionId: SimActionId;
  status:
    | "Not started"
    | "Blocked (P1 human-led)"
    | "Blocked (Awaiting approval)"
    | "In progress"
    | "Completed"
    | "Failed";
  result: string;
  startedAt?: string;
  completedAt?: string;
}

export type SimulationSessionStatus =
  | "active"
  | "remediating"
  | "resolved"
  | "escalated"
  | "reset";

export interface SimulationSession {
  simulationId: string;
  incidentId: string;
  approvalId: string | null;
  scenarioKey: IncidentScenarioKey;
  runbookId: SimRunbookId;
  actionId: SimActionId;
  priority: SimPriority;
  riskLevel: RiskLevel;
  service: ServiceName;
  status: SimulationSessionStatus;
  startedAt: string;
  resolvedAt?: string;
  tickCount: number;
  simulateRecoveryFailure: boolean;
  baselineMetrics: ServiceTelemetrySnapshot;
  peakMetrics: ServiceTelemetrySnapshot;
  currentMetrics: ServiceTelemetrySnapshot;
  telemetrySeries: TelemetryPoint[];
  lifecycle: LifecycleStage[];
  demoAiAnalysis: DemoAiAnalysisState;
  approval: SimulationApprovalState;
  execution: SimulationExecutionState;
  verification: VerificationReport;
}
