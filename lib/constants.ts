import type {
  ApprovalStatus,
  IncidentCategory,
  IncidentStatus,
  Priority,
  ResolutionStatus,
  ServiceName,
} from "@/types";

export const PRIORITIES: Priority[] = ["P1", "P2", "P3", "P4", "P5"];

export const INCIDENT_STATUSES: IncidentStatus[] = [
  "Detected",
  "Investigating",
  "Awaiting Approval",
  "Remediating",
  "Manual Handling",
  "Resolved",
];

export const INCIDENT_CATEGORIES: IncidentCategory[] = [
  "Service Outage",
  "Performance",
  "Connectivity",
  "Data Integrity",
  "Security",
  "Capacity",
  "Configuration",
  "Email Delivery",
];

export const SERVICE_NAMES: ServiceName[] = ["Website", "Database", "Email", "API Gateway", "Network"];

export const RESOLUTION_STATUSES: ResolutionStatus[] = [
  "Resolved",
  "Resolved - Root Cause Fixed",
  "Resolved - Workaround",
  "Closed - Duplicate",
];

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: "Awaiting human approval",
  approved: "Approved by engineer",
  rejected: "Rejected by engineer",
  "auto-approved": "Auto-approved under low-risk policy",
};
