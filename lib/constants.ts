import type {
  ApprovalStatus,
  IncidentCategory,
  IncidentScenarioKey,
  IncidentStatus,
  Priority,
  ResolutionStatus,
  ServiceName,
} from "@/types";

export const PRIORITIES: Priority[] = ["P1", "P2", "P3"];

export const INCIDENT_SCENARIO_KEYS: IncidentScenarioKey[] = [
  "high_cpu",
  "low_disk",
  "service_unavailable",
  "high_memory",
  "api_latency",
];

export const INCIDENT_STATUSES: IncidentStatus[] = [
  "Detected",
  "Investigating",
  "Awaiting Approval",
  "Remediating",
  "Manual Handling",
  "Resolved",
];

export const INCIDENT_CATEGORIES: IncidentCategory[] = ["Service Outage", "Performance", "Capacity"];

export const SERVICE_NAMES: ServiceName[] = [
  "Payment API",
  "Inventory Database",
  "Authentication Service",
  "Application Server",
];

export const RESOLUTION_STATUSES: ResolutionStatus[] = [
  "Resolved",
  "Resolved - Root Cause Fixed",
  "Resolved - Workaround",
  "Closed - Duplicate",
];

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: "Awaiting human approval (Mock)",
  approved: "Approved in mock UI (Simulated)",
  rejected: "Rejected in mock UI (Simulated)",
  "auto-approved": "Auto-approved under low-risk policy (Simulated)",
};
