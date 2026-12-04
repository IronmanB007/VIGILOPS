import type { ApprovalRequest, Incident } from "@/types";
import type {
  DemoAiAnalysisState,
  ServiceTelemetrySnapshot,
  SimulationSession,
} from "@/types/simulation";
import { getRunbookByScenario } from "@/lib/simulation/runbooks";
import {
  evaluateScenarioPriority,
  getSimulationScenario,
} from "@/lib/simulation/scenarios";
import {
  BASELINE_SERVICE_TELEMETRY,
  createInitialTelemetrySeries,
  injectFaultIntoSnapshot,
} from "@/lib/simulation/telemetry";
import { createInitialLifecycle } from "@/lib/simulation/timeline";

function formatEvidenceList(
  scenarioKey: SimulationSession["scenarioKey"],
  m: ServiceTelemetrySnapshot,
): string[] {
  switch (scenarioKey) {
    case "high_cpu":
      return [
        `CPU utilization at ${m.cpuPct.toFixed(1)}% (threshold: 90.0%, simulated telemetry)`,
        `API response latency elevated to ${(m.latencyMs / 1000).toFixed(1)}s (simulated telemetry)`,
        `Active concurrent requests surged to ${m.activeRequests.toLocaleString()} (simulated telemetry)`,
      ];
    case "low_disk":
      return [
        `Disk utilization at ${m.diskUsedPct.toFixed(1)}% (${(100 - m.diskUsedPct).toFixed(1)}% free, simulated telemetry)`,
        `Database write latency elevated to ${m.latencyMs} ms (simulated telemetry)`,
        `Write queue depth reached ${m.queueDepth} pending operations (simulated telemetry)`,
      ];
    case "service_unavailable":
      return [
        `Health checks failing (${m.healthCheckPassing ? "Passing" : "0/3 probes passing"}, simulated telemetry)`,
        `Connection error rate spiked to ${m.errorRatePct.toFixed(1)}% (simulated telemetry)`,
        `Queued auth requests backed up to ${m.queueDepth} (simulated telemetry)`,
      ];
    case "high_memory":
      return [
        `Memory utilization reached ${m.memoryPct.toFixed(1)}% (threshold: 90.0%, simulated telemetry)`,
        `Application response latency degraded to ${m.latencyMs} ms (simulated telemetry)`,
        `CPU overhead rose to ${m.cpuPct.toFixed(1)}% from GC pressure (simulated telemetry)`,
      ];
    case "api_latency":
      return [
        `Average API latency spiked to ${(m.latencyMs / 1000).toFixed(1)}s (threshold: 2.0s, simulated telemetry)`,
        `Request queue depth climbed to ${m.queueDepth} queued requests (simulated telemetry)`,
        `Active requests at ${m.activeRequests.toLocaleString()} with ${m.errorRatePct.toFixed(1)}% timeout rate (simulated telemetry)`,
      ];
  }
}

export function buildDemoAiAnalysis(
  scenarioKey: SimulationSession["scenarioKey"],
  metrics: ServiceTelemetrySnapshot,
): DemoAiAnalysisState {
  const scenario = getSimulationScenario(scenarioKey);
  const runbook = getRunbookByScenario(scenarioKey);
  const evidence = formatEvidenceList(scenarioKey, metrics);

  const causeByScenario: Record<SimulationSession["scenarioKey"], string> = {
    high_cpu:
      "Demonstrated CPU thread saturation on Payment API worker nodes caused by concurrent request bursts and heavy payload serialization.",
    low_disk:
      "Demonstrated accumulation of unrotated diagnostic and transaction log files exhausting Inventory Database volume headroom.",
    service_unavailable:
      "Demonstrated unresponsive worker process and stalled health-check listener on Authentication Service.",
    high_memory:
      "Demonstrated sustained heap growth and garbage-collection thrashing under elevated Application Server load.",
    api_latency:
      "Demonstrated upstream traffic queue congestion degrading Payment API response times beyond SLA.",
  };

  const confidenceByScenario: Record<SimulationSession["scenarioKey"], string> = {
    high_cpu: "93% (Demo estimate)",
    low_disk: "95% (Demo estimate)",
    service_unavailable: "96% (Demo estimate)",
    high_memory: "91% (Demo estimate)",
    api_latency: "89% (Demo estimate)",
  };

  return {
    status: "Pending",
    probableRootCause: causeByScenario[scenarioKey],
    evidence,
    confidenceEstimate: confidenceByScenario[scenarioKey],
    recommendedRemediation: `${runbook.suggestedRemediationAction} via ${runbook.id}`,
    reasoningSummary: `DEMO AI ANALYSIS (not connected to live Gemini): Correlated ${scenario.affectedService} simulated metrics against ${runbook.id} (${scenario.faultLabel}). Recommended action targets only the isolated simulated service state.`,
  };
}

function buildSimulatedLogs(
  scenarioKey: SimulationSession["scenarioKey"],
  metrics: ServiceTelemetrySnapshot,
  startedAt: string,
): string[] {
  const hhmmss = startedAt.slice(11, 19);
  const slug = metrics.service.toLowerCase().replace(/\s+/g, "-");
  switch (scenarioKey) {
    case "high_cpu":
      return [
        `${hhmmss} ${slug}-01 [SIMULATED] CRIT cpu_utilization=${metrics.cpuPct.toFixed(1)}% threshold=90.0%`,
        `${hhmmss} ${slug}-01 [SIMULATED] WARN api_latency_ms=${metrics.latencyMs} active_requests=${metrics.activeRequests}`,
        `${hhmmss} ${slug}-02 [SIMULATED] WARN worker_pool_saturation=96% runbook=RB-CPU-001`,
      ];
    case "low_disk":
      return [
        `${hhmmss} ${slug}-01 [SIMULATED] CRIT disk_used_pct=${metrics.diskUsedPct.toFixed(1)}% free_pct=${(100 - metrics.diskUsedPct).toFixed(1)}%`,
        `${hhmmss} ${slug}-01 [SIMULATED] WARN wal_write_latency_ms=${metrics.latencyMs} queue_depth=${metrics.queueDepth}`,
        `${hhmmss} ${slug}-01 [SIMULATED] INFO diagnostic_logs_reclaimable=true runbook=RB-DISK-001`,
      ];
    case "service_unavailable":
      return [
        `${hhmmss} ${slug}-01 [SIMULATED] CRIT health_check_status=FAIL consecutive_failures=3`,
        `${hhmmss} ${slug}-01 [SIMULATED] CRIT connection_error_rate=${metrics.errorRatePct.toFixed(1)}% queued=${metrics.queueDepth}`,
        `${hhmmss} ${slug}-01 [SIMULATED] WARN p1_human_led_escalation_required runbook=RB-SVC-001`,
      ];
    case "high_memory":
      return [
        `${hhmmss} ${slug}-01 [SIMULATED] CRIT memory_utilization=${metrics.memoryPct.toFixed(1)}% threshold=90.0%`,
        `${hhmmss} ${slug}-01 [SIMULATED] WARN gc_pause_ms=420 response_latency_ms=${metrics.latencyMs}`,
        `${hhmmss} ${slug}-01 [SIMULATED] WARN heap_pressure=high runbook=RB-MEM-001`,
      ];
    case "api_latency":
      return [
        `${hhmmss} ${slug}-01 [SIMULATED] WARN avg_latency_ms=${metrics.latencyMs} sla_ms=2000`,
        `${hhmmss} ${slug}-01 [SIMULATED] WARN request_queue_depth=${metrics.queueDepth} active_requests=${metrics.activeRequests}`,
        `${hhmmss} ${slug}-01 [SIMULATED] INFO traffic_shaping_candidate=true runbook=RB-API-001`,
      ];
  }
}

export function createSimulationLaunchBundle(params: {
  sequenceNumber: number;
  scenarioKey: SimulationSession["scenarioKey"];
  startedAt: string;
}): {
  session: SimulationSession;
  incident: Incident;
  approvalRequest: ApprovalRequest | null;
} {
  const { sequenceNumber, scenarioKey, startedAt } = params;
  const padded = String(sequenceNumber).padStart(4, "0");
  const simulationId = `SIM-${padded}`;
  const incidentId = `INC-SIM-${padded}`;

  const scenario = getSimulationScenario(scenarioKey);
  const priorityEval = evaluateScenarioPriority(scenarioKey);
  const runbook = getRunbookByScenario(scenarioKey);

  const baselineMetrics = { ...BASELINE_SERVICE_TELEMETRY[scenario.affectedService] };
  const faultedMetrics = injectFaultIntoSnapshot(baselineMetrics, scenarioKey, incidentId);
  const telemetrySeries = createInitialTelemetrySeries(
    baselineMetrics,
    faultedMetrics,
    startedAt,
  );

  const demoAiAnalysis = buildDemoAiAnalysis(scenarioKey, faultedMetrics);

  const approvalStatusText = priorityEval.humanLedOnly
    ? "Human intervention required (P1 human-led — no auto-approval)"
    : "Pending policy evaluation";

  const executionStatusText = priorityEval.humanLedOnly
    ? "Not started (P1 human-led intervention only)"
    : "Not started (awaiting policy & approval)";

  const session: SimulationSession = {
    simulationId,
    incidentId,
    approvalId: null,
    scenarioKey,
    runbookId: runbook.id,
    actionId: scenario.actionId,
    priority: priorityEval.priority,
    riskLevel: priorityEval.riskLevel,
    service: scenario.affectedService,
    status: "active",
    startedAt,
    tickCount: 0,
    simulateRecoveryFailure: false,
    baselineMetrics,
    peakMetrics: { ...faultedMetrics },
    currentMetrics: { ...faultedMetrics },
    telemetrySeries,
    lifecycle: createInitialLifecycle(startedAt),
    demoAiAnalysis,
    approval: {
      requirement: priorityEval.humanLedOnly
        ? "P1 Human-Led Command (never auto-approved or auto-executed)"
        : `${priorityEval.priority} Operator Approval Required`,
      status: priorityEval.humanLedOnly
        ? "Human intervention required (P1)"
        : "Pending policy evaluation",
      approver: priorityEval.humanLedOnly ? "On-Call Engineer (Human-Led)" : "Pending assignment",
    },
    execution: {
      actionId: scenario.actionId,
      status: priorityEval.humanLedOnly ? "Blocked (P1 human-led)" : "Not started",
      result: "Controlled remediation action has not started.",
    },
    verification: {
      status: "Pending",
      summary: "Recovery verification will inspect simulated telemetry after remediation.",
      checks: [],
      serviceHealthBefore: faultedMetrics.health,
    },
  };

  const incident: Incident = {
    id: incidentId,
    simulationId,
    runbookId: runbook.id,
    scenarioKey,
    title: `[SIMULATED] ${scenario.title}`,
    description: scenario.description,
    businessImpact: scenario.businessImpact,
    category: scenario.category,
    priority: priorityEval.priority,
    service: scenario.affectedService,
    status: "Investigating",
    detectedAt: startedAt,
    riskLevel: priorityEval.riskLevel,
    approvalStatus: approvalStatusText,
    executionStatus: executionStatusText,
    verificationStatus: "Pending",
    logs: buildSimulatedLogs(scenarioKey, faultedMetrics, startedAt),
    aiAnalysis: {
      analysisStatus: "Demo AI analysis running (Simulation Lab)",
      confidenceLevel: demoAiAnalysis.confidenceEstimate,
      summary: demoAiAnalysis.reasoningSummary,
      classification: `${scenario.category}: ${scenario.title} (${scenarioKey})`,
      priorityRecommendation: `${priorityEval.priority} — ${priorityEval.rationale}`,
      probableRootCause: demoAiAnalysis.probableRootCause,
      supportingEvidence: demoAiAnalysis.evidence,
      runbookCategoryId: runbook.uir01CategoryId,
      riskAssessment: `${priorityEval.riskLevel}. ${priorityEval.rationale}`,
      suggestedNextAction: `${scenario.suggestedRemediation} (${scenario.actionId})`,
    },
    timeline: [
      {
        id: `${incidentId}-1`,
        time: startedAt,
        actor: "System",
        label: `Simulation ${simulationId} initialized & fault injected (${scenarioKey} on ${scenario.affectedService})`,
      },
      {
        id: `${incidentId}-2`,
        time: startedAt,
        actor: "System",
        label: `Incident ${incidentId} detected (${priorityEval.priority}, Runbook ${runbook.id})`,
      },
    ],
  };

  return {
    session,
    incident,
    approvalRequest: null,
  };
}
