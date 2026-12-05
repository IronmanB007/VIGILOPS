import type { IncidentScenarioKey, RiskLevel, ServiceName } from "@/types";
import type { SimActionId, SimRunbookId } from "@/types/simulation";

export type BackendApprovalPolicy =
  | "human_led_only"
  | "approval_required"
  | "auto_if_low_risk_p4";

export type BackendRiskLevel = "low" | "medium" | "high" | "critical";

export interface RunbookAllowlistedAction {
  actionKey: SimActionId;
  summary: string;
  autoExecutable: boolean;
  allowedParameters: Record<string, string[]>;
}

export interface RunbookVerificationStep {
  metric: string;
  operator: string;
  threshold: string | number | boolean;
  label: string;
}

export interface ExecutableMvpRunbook {
  code: SimRunbookId;
  scenarioKey: IncidentScenarioKey;
  scenarioTitle: string;
  name: string;
  description: string;
  serviceName: ServiceName;
  serviceSlug: string;
  uir01CategoryId: number;
  riskLevel: BackendRiskLevel;
  riskBadge: RiskLevel;
  approvalPolicy: BackendApprovalPolicy;
  approvalRequirementLabel: string;
  priorityPolicySummary: string;
  autoExecutable: boolean;
  allowedActionKey: SimActionId;
  allowlistedActions: RunbookAllowlistedAction[];
  diagnosticSteps: string[];
  rollbackSteps: string[];
  verificationSteps: RunbookVerificationStep[];
  version: number;
  dataSource: "supabase" | "backend-seed";
}

export const CANONICAL_RUNBOOK_CODES: readonly SimRunbookId[] = [
  "RB-CPU-001",
  "RB-DISK-001",
  "RB-SVC-001",
  "RB-MEM-001",
  "RB-API-001",
] as const;

export const CANONICAL_MVP_RUNBOOKS: ExecutableMvpRunbook[] = [
  {
    code: "RB-CPU-001",
    scenarioKey: "high_cpu",
    scenarioTitle: "High CPU Utilization",
    name: "Payment API CPU Saturation Mitigation",
    description:
      "Controlled remediation for sustained high CPU utilization on Payment API worker nodes during traffic bursts or runaway test workloads. P1 incidents remain strictly human-led; P2/P3 require human approval.",
    serviceName: "Payment API",
    serviceSlug: "payment-api",
    uir01CategoryId: 14,
    riskLevel: "medium",
    riskBadge: "Medium",
    approvalPolicy: "approval_required",
    approvalRequirementLabel: "Human approval required (P2/P3); P1 human-led only",
    priorityPolicySummary:
      "P1: Human-led remediation only (no auto-approval or auto-execution). P2/P3: Explicit human approval required before running mitigate_test_workload.",
    autoExecutable: false,
    allowedActionKey: "mitigate_test_workload",
    allowlistedActions: [
      {
        actionKey: "mitigate_test_workload",
        summary: "Throttle or drain runaway synthetic test workload on Payment API",
        autoExecutable: false,
        allowedParameters: {
          service_slug: ["payment-api"],
          mode: ["throttle", "drain"],
        },
      },
    ],
    diagnosticSteps: [
      "Confirm Payment API CPU utilization exceeds 90% sustained in telemetry evidence.",
      "Inspect active request volume and API response latency correlation.",
      "Confirm incident priority; P1 incidents must remain human-led with no automated approval or execution.",
    ],
    rollbackSteps: [
      "Restore normal Payment API worker concurrency limits if traffic drops below baseline.",
      "Re-enable paused non-critical background jobs once CPU remains under 65%.",
    ],
    verificationSteps: [
      { metric: "cpu_utilization_pct", operator: "<", threshold: 65.0, label: "CPU utilization < 65%" },
      { metric: "avg_latency_ms", operator: "<", threshold: 350.0, label: "API latency < 350 ms" },
      { metric: "service_status", operator: "==", threshold: "operational", label: "Payment API operational" },
    ],
    version: 1,
    dataSource: "backend-seed",
  },
  {
    code: "RB-DISK-001",
    scenarioKey: "low_disk",
    scenarioTitle: "Critically Low Disk Space",
    name: "Inventory Database Controlled Log Cleanup",
    description:
      "Controlled remediation for critically low disk space on Inventory Database by pruning non-essential diagnostic and archival log segments without touching data tables.",
    serviceName: "Inventory Database",
    serviceSlug: "inventory-database",
    uir01CategoryId: 15,
    riskLevel: "medium",
    riskBadge: "Medium",
    approvalPolicy: "approval_required",
    approvalRequirementLabel: "Human approval required (P2/P3); P1 human-led only",
    priorityPolicySummary:
      "P1: Human-led remediation only. P2/P3: Explicit human approval required before running cleanup_simulated_logs.",
    autoExecutable: false,
    allowedActionKey: "cleanup_simulated_logs",
    allowlistedActions: [
      {
        actionKey: "cleanup_simulated_logs",
        summary: "Rotate and prune diagnostic log segments on Inventory Database",
        autoExecutable: false,
        allowedParameters: {
          service_slug: ["inventory-database"],
          target_scope: ["simulated_diagnostic_logs"],
        },
      },
    ],
    diagnosticSteps: [
      "Confirm disk utilization exceeds 95% on Inventory Database primary volume.",
      "Verify write-queue latency and check that log segments are the primary growth source.",
      "Confirm target cleanup scope is restricted strictly to diagnostic/simulated log files.",
    ],
    rollbackSteps: [
      "Verify database write-ahead logging and diagnostic log rotation remain healthy.",
      "Escalate to storage team for volume expansion if disk utilization rebounds above 80%.",
    ],
    verificationSteps: [
      { metric: "disk_utilization_pct", operator: "<", threshold: 75.0, label: "Disk utilization < 75%" },
      { metric: "write_latency_ms", operator: "<", threshold: 100.0, label: "Database write latency < 100 ms" },
      { metric: "service_status", operator: "==", threshold: "operational", label: "Inventory Database operational" },
    ],
    version: 1,
    dataSource: "backend-seed",
  },
  {
    code: "RB-SVC-001",
    scenarioKey: "service_unavailable",
    scenarioTitle: "Service Unavailable",
    name: "Authentication Service Managed Restart",
    description:
      "Human-led operational procedure for recovering an unresponsive Authentication Service failing health checks. Enforces human_led_only policy and is blocked from automated approval or execution.",
    serviceName: "Authentication Service",
    serviceSlug: "authentication-service",
    uir01CategoryId: 16,
    riskLevel: "high",
    riskBadge: "High",
    approvalPolicy: "human_led_only",
    approvalRequirementLabel: "Human-led only (automated approval & execution blocked)",
    priorityPolicySummary:
      "P1 / human_led_only: Strictly human-led remediation only. Automated approvals and autonomous execution are blocked.",
    autoExecutable: false,
    allowedActionKey: "restart_managed_service",
    allowlistedActions: [
      {
        actionKey: "restart_managed_service",
        summary: "Human-led managed restart of Authentication Service",
        autoExecutable: false,
        allowedParameters: {
          service_slug: ["authentication-service"],
          strategy: ["graceful_restart"],
        },
      },
    ],
    diagnosticSteps: [
      "Confirm consecutive readiness and liveness probe failures on Authentication Service.",
      "Inspect upstream ingress HTTP 503 and connection error rate.",
      "Verify human-led Incident Commander decision before any manual service restart.",
    ],
    rollbackSteps: [
      "Capture thread dump and socket diagnostics before rollback or failover.",
      "Fail over authentication traffic or escalate to Identity & Access on-call lead if probes fail after restart.",
    ],
    verificationSteps: [
      { metric: "health_check_passing", operator: "==", threshold: true, label: "Health-check probes passing" },
      { metric: "error_rate_pct", operator: "<", threshold: 1.0, label: "Connection error rate < 1%" },
      { metric: "service_status", operator: "==", threshold: "operational", label: "Authentication Service operational" },
    ],
    version: 1,
    dataSource: "backend-seed",
  },
  {
    code: "RB-MEM-001",
    scenarioKey: "high_memory",
    scenarioTitle: "High Memory Utilization",
    name: "Application Server Memory Pressure Mitigation",
    description:
      "Controlled remediation for sustained high memory utilization and garbage-collection pressure on Application Server via bounded test-workload shedding.",
    serviceName: "Application Server",
    serviceSlug: "application-server",
    uir01CategoryId: 8,
    riskLevel: "medium",
    riskBadge: "Medium",
    approvalPolicy: "approval_required",
    approvalRequirementLabel: "Human approval required (P2/P3); P1 human-led only",
    priorityPolicySummary:
      "P1: Human-led remediation only. P2/P3: Explicit human approval required before running mitigate_test_workload.",
    autoExecutable: false,
    allowedActionKey: "mitigate_test_workload",
    allowlistedActions: [
      {
        actionKey: "mitigate_test_workload",
        summary: "Shed and drain synthetic test workload to relieve Application Server memory pressure",
        autoExecutable: false,
        allowedParameters: {
          service_slug: ["application-server"],
          mode: ["drain", "throttle"],
        },
      },
    ],
    diagnosticSteps: [
      "Confirm Application Server resident/heap memory utilization exceeds 90%.",
      "Check GC pause duration and worker response latency degradation.",
      "Confirm active user sessions can drain gracefully prior to workload mitigation.",
    ],
    rollbackSteps: [
      "Restore worker pool admission limits once memory headroom stabilizes below 70%.",
      "Trigger diagnostic heap capture and escalate if memory pressure recurs.",
    ],
    verificationSteps: [
      { metric: "memory_utilization_pct", operator: "<", threshold: 70.0, label: "Memory utilization < 70%" },
      { metric: "avg_latency_ms", operator: "<", threshold: 350.0, label: "Response latency < 350 ms" },
      { metric: "service_status", operator: "==", threshold: "operational", label: "Application Server operational" },
    ],
    version: 1,
    dataSource: "backend-seed",
  },
  {
    code: "RB-API-001",
    scenarioKey: "api_latency",
    scenarioTitle: "API Latency Spike",
    name: "Payment API Latency & Queue Mitigation",
    description:
      "Low-risk traffic-shaping mitigation for Payment API latency spikes and elevated request queues. Requires human approval for P2/P3 incidents; permits explicit allowlisted autonomous execution only for P4 incidents.",
    serviceName: "Payment API",
    serviceSlug: "payment-api",
    uir01CategoryId: 10,
    riskLevel: "low",
    riskBadge: "Low",
    approvalPolicy: "auto_if_low_risk_p4",
    approvalRequirementLabel: "Approval required (P2/P3); auto-executable only for low-risk P4",
    priorityPolicySummary:
      "P1: Human-led only. P2/P3: Human approval required. P4: Auto-execution permitted only for explicitly authorized low-risk mitigate_simulated_traffic.",
    autoExecutable: true,
    allowedActionKey: "mitigate_simulated_traffic",
    allowlistedActions: [
      {
        actionKey: "mitigate_simulated_traffic",
        summary: "Apply bounded traffic-shaping policy to simulated burst traffic on Payment API",
        autoExecutable: true,
        allowedParameters: {
          service_slug: ["payment-api"],
          mode: ["rate_limit_burst", "shed_synthetic_load"],
        },
      },
    ],
    diagnosticSteps: [
      "Confirm Payment API average response latency exceeds 2,000 ms with elevated p95 latency.",
      "Verify request queue depth growth and isolate synthetic/burst traffic.",
      "Enforce P2/P3 human approval or verify P4 low-risk eligibility before traffic mitigation.",
    ],
    rollbackSteps: [
      "Remove temporary burst rate-limit shaping policy if legitimate traffic is throttled.",
      "Escalate to Payments Platform on-call engineer if latency stays above 350 ms.",
    ],
    verificationSteps: [
      { metric: "avg_latency_ms", operator: "<", threshold: 350.0, label: "Average API latency < 350 ms" },
      { metric: "queue_depth", operator: "<", threshold: 30, label: "Request queue depth < 30" },
      { metric: "service_status", operator: "==", threshold: "operational", label: "Payment API operational" },
    ],
    version: 1,
    dataSource: "backend-seed",
  },
];

export function formatApprovalPolicyLabel(policy: BackendApprovalPolicy, autoExecutable: boolean): string {
  switch (policy) {
    case "human_led_only":
      return "Human-led only (no auto-execution)";
    case "approval_required":
      return "Human approval required (P2/P3)";
    case "auto_if_low_risk_p4":
      return autoExecutable
        ? "Approval required (P2/P3); P4 low-risk auto-exec eligible"
        : "Approval required";
  }
}

export function buildPriorityPolicySummary(policy: BackendApprovalPolicy, actionKey: SimActionId): string {
  switch (policy) {
    case "human_led_only":
      return "P1 / human_led_only: Strictly human-led remediation only. Automated approvals and autonomous execution are blocked.";
    case "approval_required":
      return `P1: Human-led remediation only. P2/P3: Explicit human approval required before running ${actionKey}.`;
    case "auto_if_low_risk_p4":
      return `P1: Human-led only. P2/P3: Human approval required. P4: Auto-execution permitted only for explicitly authorized low-risk ${actionKey}.`;
  }
}

export function mapRiskLevelToBadge(riskLevel: BackendRiskLevel): RiskLevel {
  if (riskLevel === "low") return "Low";
  if (riskLevel === "medium") return "Medium";
  return "High";
}
