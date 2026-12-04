import type { SimulationAlert, SimulationSession } from "@/types/simulation";

const HEADLINE_BY_SCENARIO: Record<SimulationSession["scenarioKey"], string> = {
  high_cpu: "HEAVY CPU USAGE DETECTED",
  low_disk: "CRITICAL DISK SPACE DETECTED",
  service_unavailable: "SERVICE UNAVAILABLE",
  high_memory: "HIGH MEMORY USAGE DETECTED",
  api_latency: "API LATENCY SPIKE DETECTED",
};

const DESCRIPTION_BY_SCENARIO: Record<SimulationSession["scenarioKey"], string> = {
  high_cpu: "Payment API is experiencing unusually high CPU utilization.",
  low_disk: "Inventory Database is running critically low on available storage.",
  service_unavailable:
    "Authentication Service is failing health checks and is currently unavailable.",
  high_memory: "Application Server is experiencing abnormal memory pressure.",
  api_latency: "Payment API response times have increased significantly.",
};

const DETECTION_BY_SCENARIO: Record<SimulationSession["scenarioKey"], string> = {
  high_cpu: "CPU threshold exceeded",
  low_disk: "Available storage below threshold",
  service_unavailable: "Service health check failure",
  high_memory: "Memory threshold exceeded",
  api_latency: "API latency threshold exceeded",
};

function buildConciseEvidenceLine(session: SimulationSession): string {
  const m = session.currentMetrics;
  switch (session.scenarioKey) {
    case "high_cpu":
      return `CPU Usage: ${m.cpuPct.toFixed(1)}%`;
    case "low_disk":
      return `Disk Usage: ${m.diskUsedPct.toFixed(1)}%`;
    case "service_unavailable":
      return `Evidence: ${m.healthCheckPassing ? "Health checks passing" : "Health checks failing"}`;
    case "high_memory":
      return `Memory Usage: ${m.memoryPct.toFixed(1)}%`;
    case "api_latency":
      return `Average Latency: ${(m.latencyMs / 1000).toFixed(1)} seconds`;
  }
}

function getConciseStatusLine(session: SimulationSession): string {
  if (session.status === "resolved") return "Resolved (recovery verified)";
  if (session.status === "escalated") return "Manual handling";
  if (session.status === "remediating") return "Remediating";
  if (session.approval.status === "Awaiting human approval") {
    return "Awaiting human approval";
  }
  return "Awaiting investigation";
}

export function buildAlertFromSession(
  session: SimulationSession,
  dismissed = false,
): SimulationAlert {
  const statusLine = getConciseStatusLine(session);

  return {
    id: `ALT-${session.simulationId}`,
    simulationId: session.simulationId,
    incidentId: session.incidentId,
    scenarioKey: session.scenarioKey,
    priority: session.priority,
    badgeText: "INCIDENT DETECTED",
    headline: HEADLINE_BY_SCENARIO[session.scenarioKey],
    description: DESCRIPTION_BY_SCENARIO[session.scenarioKey],
    affectedService: session.service,
    runbookId: session.runbookId,
    detectedAt: session.startedAt,
    evidenceBullets: [
      `Runbook: ${session.runbookId}`,
      `Service: ${session.service}`,
      buildConciseEvidenceLine(session),
      `Detection: ${DETECTION_BY_SCENARIO[session.scenarioKey]}`,
      `Status: ${statusLine}`,
    ],
    details: {
      detection: DETECTION_BY_SCENARIO[session.scenarioKey],
      description: DESCRIPTION_BY_SCENARIO[session.scenarioKey],
      suggestedAction: session.actionId,
      aiAnalysisStatus: session.demoAiAnalysis.status,
      approvalStatus: session.approval.status,
      executionStatus: session.execution.status,
      verificationStatus: session.verification.status,
    },
    dismissed,
  };
}
