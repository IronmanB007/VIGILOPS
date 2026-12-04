import type {
  LifecycleStage,
  LifecycleStageStatus,
  LifecycleStepKey,
} from "@/types/simulation";

export function createInitialLifecycle(startedAt: string): LifecycleStage[] {
  return [
    {
      key: "initialized",
      order: 1,
      title: "Simulation initialized",
      detail: "Logical simulation session created in isolated frontend sandbox.",
      status: "Completed",
      timestamp: startedAt,
    },
    {
      key: "fault_injected",
      order: 2,
      title: "Fault injected",
      detail: "Simulated fault injected into target logical service.",
      status: "Completed",
      timestamp: startedAt,
    },
    {
      key: "telemetry_generated",
      order: 3,
      title: "Telemetry generated",
      detail: "Deterministic abnormal metrics generated and streamed.",
      status: "Completed",
      timestamp: startedAt,
    },
    {
      key: "incident_detected",
      order: 4,
      title: "Incident detected",
      detail: "Threshold violation created incident record and triggered alert.",
      status: "Completed",
      timestamp: startedAt,
    },
    {
      key: "ai_analysis",
      order: 5,
      title: "AI analysis (Demo)",
      detail: "Generating demonstration root-cause hypothesis and runbook match...",
      status: "In progress",
      timestamp: startedAt,
    },
    {
      key: "policy_evaluation",
      order: 6,
      title: "Policy evaluation",
      detail: "Pending priority and approval policy assessment.",
      status: "Pending",
    },
    {
      key: "human_approval",
      order: 7,
      title: "Human approval",
      detail: "Waiting for policy gate.",
      status: "Pending",
    },
    {
      key: "remediation_execution",
      order: 8,
      title: "Remediation execution",
      detail: "Controlled simulated action not started.",
      status: "Pending",
    },
    {
      key: "recovery_verification",
      order: 9,
      title: "Recovery verification",
      detail: "Waiting for remediation completion.",
      status: "Pending",
    },
    {
      key: "outcome",
      order: 10,
      title: "Incident resolved or escalated",
      detail: "Awaiting final verification outcome.",
      status: "Pending",
    },
  ];
}

export function updateLifecycleStage(
  stages: LifecycleStage[],
  key: LifecycleStepKey,
  status: LifecycleStageStatus,
  detail: string,
  timestamp?: string,
): LifecycleStage[] {
  return stages.map((stage) =>
    stage.key === key
      ? {
          ...stage,
          status,
          detail,
          timestamp: timestamp ?? stage.timestamp,
        }
      : stage,
  );
}
