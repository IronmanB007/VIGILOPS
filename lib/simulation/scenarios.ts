import type { IncidentScenarioKey } from "@/types";
import type {
  SimulationPriorityEvaluation,
  SimulationScenario,
} from "@/types/simulation";

export const SIMULATION_SCENARIOS: SimulationScenario[] = [
  {
    key: "high_cpu",
    code: "Scenario 01",
    title: "High CPU Utilization",
    affectedService: "Payment API",
    category: "Performance",
    runbookId: "RB-CPU-001",
    actionId: "mitigate_test_workload",
    faultLabel: "CPU saturation",
    detectionSummary: "CPU threshold exceeded (> 90% sustained)",
    description: "Sustained CPU saturation is affecting Payment API performance.",
    businessImpact:
      "Payment authorization throughput is severely degraded with elevated checkout latency and timeout risk.",
    symptoms: [
      "CPU utilization 96.8%",
      "Elevated API latency (2.8 seconds)",
      "Increased active requests (1,842)",
    ],
    suggestedRemediation: "Controlled test-workload mitigation",
    primaryMetricLabel: "CPU Utilization",
    recoveryThresholdLabel: "CPU < 65% and latency < 350 ms",
  },
  {
    key: "low_disk",
    code: "Scenario 02",
    title: "Critically Low Disk Space",
    affectedService: "Inventory Database",
    category: "Capacity",
    runbookId: "RB-DISK-001",
    actionId: "cleanup_simulated_logs",
    faultLabel: "Critically low available storage",
    detectionSummary: "Disk utilization threshold exceeded (> 95% used)",
    description:
      "Inventory Database storage capacity is critically low, causing write-ahead log pressure.",
    businessImpact:
      "Inventory stock updates risk write stalls if diagnostic logs are not safely rotated.",
    symptoms: [
      "Disk utilization 97.2%",
      "Reduced free storage (2.8% remaining)",
      "Database write pressure and elevated commit latency",
    ],
    suggestedRemediation: "Controlled simulated log cleanup",
    primaryMetricLabel: "Disk Utilization",
    recoveryThresholdLabel: "Disk utilization < 75%",
  },
  {
    key: "service_unavailable",
    code: "Scenario 03",
    title: "Service Unavailable",
    affectedService: "Authentication Service",
    category: "Service Outage",
    runbookId: "RB-SVC-001",
    actionId: "restart_managed_service",
    faultLabel: "Service health-check failure",
    detectionSummary: "Health-check probes failing consecutively",
    description:
      "Authentication Service is failing readiness and liveness probes with connection errors.",
    businessImpact:
      "User logins and token validation requests are failing across downstream enterprise services.",
    symptoms: [
      "Health checks failing (0/3 probes passing)",
      "Service unavailable (Outage)",
      "Elevated connection errors (48.5% error rate)",
    ],
    suggestedRemediation:
      "Restart the managed service in the simulated environment",
    primaryMetricLabel: "Health Check & Error Rate",
    recoveryThresholdLabel: "Health checks passing and error rate < 1%",
  },
  {
    key: "high_memory",
    code: "Scenario 04",
    title: "High Memory Utilization",
    affectedService: "Application Server",
    category: "Capacity",
    runbookId: "RB-MEM-001",
    actionId: "mitigate_test_workload",
    faultLabel: "Memory pressure",
    detectionSummary: "Heap and resident memory threshold exceeded (> 90%)",
    description:
      "Application Server memory pressure is rising with frequent garbage-collection pauses.",
    businessImpact:
      "Application requests experience response-time degradation and risk worker OOM termination.",
    symptoms: [
      "Memory utilization 94.5%",
      "Degraded response time (1,120 ms)",
      "Elevated worker memory pressure",
    ],
    suggestedRemediation: "Controlled test-workload mitigation",
    primaryMetricLabel: "Memory Utilization",
    recoveryThresholdLabel: "Memory < 70% and latency < 350 ms",
  },
  {
    key: "api_latency",
    code: "Scenario 05",
    title: "API Latency Spike",
    affectedService: "Payment API",
    category: "Performance",
    runbookId: "RB-API-001",
    actionId: "mitigate_simulated_traffic",
    faultLabel: "API response degradation",
    detectionSummary: "Average API response latency exceeded 2.0s SLA",
    description:
      "Payment API response times and queued requests spiked above SLA thresholds.",
    businessImpact:
      "Checkout and payment confirmation responses are delayed across active user sessions.",
    symptoms: [
      "Average response latency 2.8 seconds",
      "Elevated p95 latency (4.1 seconds)",
      "Increased request queue depth (318 queued)",
    ],
    suggestedRemediation: "Predefined simulated traffic mitigation",
    primaryMetricLabel: "API Latency",
    recoveryThresholdLabel: "Average latency < 350 ms and queue < 30",
  },
];

export function getSimulationScenario(key: IncidentScenarioKey): SimulationScenario {
  const found = SIMULATION_SCENARIOS.find((scenario) => scenario.key === key);
  if (!found) {
    throw new Error(`Unknown simulation scenario: ${key}`);
  }
  return found;
}

/**
 * Priority evaluation table kept separate from scenario definitions so future
 * FastAPI + Gemini evidence scoring can replace these initial demo defaults.
 */
const INITIAL_PRIORITY_POLICY_TABLE: Record<IncidentScenarioKey, SimulationPriorityEvaluation> = {
  high_cpu: {
    priority: "P1",
    riskLevel: "High",
    rationale:
      "Critical Payment API compute saturation (96.8% CPU, 2.8s latency) threatens active transactions. P1 policy enforces human-led handling with zero automatic execution.",
    requiresApproval: false,
    humanLedOnly: true,
  },
  low_disk: {
    priority: "P2",
    riskLevel: "Medium",
    rationale:
      "Inventory Database disk usage at 97.2% creates imminent write stall risk. P2 policy requires explicit human approval before simulated log cleanup.",
    requiresApproval: true,
    humanLedOnly: false,
  },
  service_unavailable: {
    priority: "P1",
    riskLevel: "High",
    rationale:
      "Authentication Service health checks are failing completely. P1 policy enforces human-led incident command and blocks autonomous remediation.",
    requiresApproval: false,
    humanLedOnly: true,
  },
  high_memory: {
    priority: "P2",
    riskLevel: "Medium",
    rationale:
      "Application Server memory utilization at 94.5% degrades response latency. P2 policy requires operator approval prior to workload mitigation.",
    requiresApproval: true,
    humanLedOnly: false,
  },
  api_latency: {
    priority: "P3",
    riskLevel: "Low",
    rationale:
      "Payment API latency spike (2.8s average) with healthy compute baseline. P3 policy requires operator approval for predefined traffic mitigation.",
    requiresApproval: true,
    humanLedOnly: false,
  },
};

export function evaluateScenarioPriority(
  scenarioKey: IncidentScenarioKey,
): SimulationPriorityEvaluation {
  return INITIAL_PRIORITY_POLICY_TABLE[scenarioKey];
}
