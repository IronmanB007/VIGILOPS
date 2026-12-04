export type Priority = "P1" | "P2" | "P3" | "P4";

export type IncidentScenarioKey =
  | "high_cpu"
  | "low_disk"
  | "service_unavailable"
  | "high_memory"
  | "api_latency";

export type IncidentStatus =
  | "Detected"
  | "Investigating"
  | "Awaiting Approval"
  | "Remediating"
  | "Manual Handling"
  | "Resolved";

export type IncidentCategory = "Service Outage" | "Performance" | "Capacity";

export type ServiceName =
  | "Payment API"
  | "Inventory Database"
  | "Authentication Service"
  | "Application Server";

export type RiskLevel = "Low" | "Medium" | "High";

export type ServiceState = "operational" | "degraded" | "outage";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "auto-approved";

export type ApprovalDecision = "approve" | "reject";

export type TimelineActor = "AI" | "Human" | "System";

export type ResolutionStatus =
  | "Resolved"
  | "Resolved - Root Cause Fixed"
  | "Resolved - Workaround"
  | "Closed - Duplicate";

export type AgentActivityKind = "detection" | "analysis" | "recommendation" | "approval" | "execution";

export interface TimelineEvent {
  id: string;
  time: string;
  label: string;
  actor: TimelineActor;
}

export interface AiAnalysis {
  analysisStatus: string;
  confidenceLevel: string;
  summary: string;
  classification: string;
  priorityRecommendation: string;
  probableRootCause: string;
  supportingEvidence: string[];
  runbookCategoryId: number;
  riskAssessment: string;
  suggestedNextAction: string;
}

export interface Incident {
  id: string;
  scenarioKey: IncidentScenarioKey;
  title: string;
  description: string;
  businessImpact: string;
  category: IncidentCategory;
  priority: Priority;
  service: ServiceName;
  status: IncidentStatus;
  detectedAt: string;
  riskLevel: RiskLevel;
  approvalStatus: string;
  executionStatus: string;
  verificationStatus: string;
  logs: string[];
  aiAnalysis: AiAnalysis;
  timeline: TimelineEvent[];
  simulationId?: string;
  runbookId?: string;
}

export interface ApprovalRequest {
  id: string;
  incidentId: string;
  scenarioKey: IncidentScenarioKey;
  priority: Priority;
  proposedAction: string;
  riskLevel: RiskLevel;
  reason: string;
  requestedAt: string;
  status: ApprovalStatus;
  decidedAt?: string;
  executionResult?: string;
}

export interface ExecutableScenarioDefinition {
  scenarioKey: IncidentScenarioKey;
  title: string;
  affectedService: ServiceName;
  symptoms: string;
  suggestedRemediation: string;
  runbookCategoryId: number;
}

export interface ServiceHealth {
  name: ServiceName;
  state: ServiceState;
  uptime: string;
  latencyMs: number;
}

export interface AgentActivityEntry {
  id: string;
  time: string;
  kind: AgentActivityKind;
  message: string;
}

export interface RunbookCategory {
  id: number;
  name: string;
  description: string;
  detectionMethod: string;
  investigationProcedure: string;
  aiCapability: string;
  priorityConsiderations: string;
  approvalRequirements: string;
  verificationSteps: string[];
  mappedScenarios?: IncidentScenarioKey[];
}

export interface AiCapability {
  id: number;
  name: string;
  description: string;
}

export interface PriorityPolicyRule {
  priority: Priority;
  rule: string;
  mode: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  time: string;
  href: string;
}

export interface NotificationEntry extends NotificationItem {
  isRead: boolean;
}
