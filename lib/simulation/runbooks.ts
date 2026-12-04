import type { IncidentScenarioKey } from "@/types";
import type { SimRunbookId, SimulationRunbook } from "@/types/simulation";

export const SIMULATION_RUNBOOKS: Record<SimRunbookId, SimulationRunbook> = {
  "RB-CPU-001": {
    id: "RB-CPU-001",
    title: "Payment API CPU Saturation Mitigation",
    description:
      "Prototype procedure for sustained high CPU utilization on Payment API worker nodes during traffic bursts or runaway test workloads.",
    applicableIncidentType: "High CPU Utilization (high_cpu)",
    scenarioKey: "high_cpu",
    preconditions: [
      "Confirm CPU utilization exceeds 90% in simulated telemetry.",
      "Verify incident priority; P1 incidents require human-led decision authority.",
      "Confirm target service is Payment API within the simulated environment.",
    ],
    expectedOutcome:
      "CPU utilization returns below 65% and average API latency stabilizes under 350 ms.",
    suggestedRemediationAction: "Controlled test-workload mitigation (mitigate_test_workload)",
    actionId: "mitigate_test_workload",
    verificationConditions: [
      "Payment API CPU utilization < 65%",
      "Payment API average latency < 350 ms",
      "Payment API service health status returns to Operational",
    ],
    uir01CategoryId: 14,
  },
  "RB-DISK-001": {
    id: "RB-DISK-001",
    title: "Inventory Database Controlled Log Cleanup",
    description:
      "Prototype procedure for recovering disk headroom on Inventory Database by safely pruning simulated diagnostic and archival log segments.",
    applicableIncidentType: "Critically Low Disk Space (low_disk)",
    scenarioKey: "low_disk",
    preconditions: [
      "Confirm disk utilization exceeds 95% on Inventory Database.",
      "Verify operator approval for P2 storage cleanup action.",
      "Ensure only simulated diagnostic logs are targeted (no data tables modified).",
    ],
    expectedOutcome:
      "Disk utilization drops below 75% and database write latency returns to baseline.",
    suggestedRemediationAction: "Controlled simulated log cleanup (cleanup_simulated_logs)",
    actionId: "cleanup_simulated_logs",
    verificationConditions: [
      "Inventory Database disk utilization < 75%",
      "Inventory Database write latency < 100 ms",
      "Inventory Database service health returns to Operational",
    ],
    uir01CategoryId: 15,
  },
  "RB-SVC-001": {
    id: "RB-SVC-001",
    title: "Authentication Service Managed Restart",
    description:
      "Prototype procedure for recovering an unresponsive Authentication Service failing liveness and readiness checks under human-led command.",
    applicableIncidentType: "Service Unavailable (service_unavailable)",
    scenarioKey: "service_unavailable",
    preconditions: [
      "Confirm consecutive health-check probe failures on Authentication Service.",
      "Verify human-led P1 incident authorization before issuing restart.",
      "Confirm downstream dependencies are ready to re-establish connections.",
    ],
    expectedOutcome:
      "Authentication Service passes 100% of simulated health checks with error rate below 1%.",
    suggestedRemediationAction:
      "Restart the managed service in the simulated environment (restart_managed_service)",
    actionId: "restart_managed_service",
    verificationConditions: [
      "Authentication Service health checks passing",
      "Authentication Service error rate < 1%",
      "Authentication Service health returns to Operational",
    ],
    uir01CategoryId: 16,
  },
  "RB-MEM-001": {
    id: "RB-MEM-001",
    title: "Application Server Memory Pressure Mitigation",
    description:
      "Prototype procedure for relieving high memory pressure and GC thrashing on Application Server through controlled workload shedding.",
    applicableIncidentType: "High Memory Utilization (high_memory)",
    scenarioKey: "high_memory",
    preconditions: [
      "Confirm Application Server memory utilization exceeds 90%.",
      "Obtain operator approval for P2 workload mitigation.",
      "Confirm active sessions can drain gracefully.",
    ],
    expectedOutcome:
      "Memory utilization drops below 70% and response latency stabilizes under 350 ms.",
    suggestedRemediationAction: "Controlled test-workload mitigation (mitigate_test_workload)",
    actionId: "mitigate_test_workload",
    verificationConditions: [
      "Application Server memory utilization < 70%",
      "Application Server response latency < 350 ms",
      "Application Server health returns to Operational",
    ],
    uir01CategoryId: 8,
  },
  "RB-API-001": {
    id: "RB-API-001",
    title: "Payment API Latency & Queue Mitigation",
    description:
      "Prototype procedure for stabilizing Payment API response latency spikes and draining elevated request queues via traffic shaping.",
    applicableIncidentType: "API Latency Spike (api_latency)",
    scenarioKey: "api_latency",
    preconditions: [
      "Confirm Payment API average latency exceeds 2,000 ms with elevated queue depth.",
      "Obtain operator approval for P3 traffic mitigation action.",
      "Confirm traffic shaping policy targets simulated burst traffic only.",
    ],
    expectedOutcome:
      "Average API latency recovers below 350 ms and request queue depth drops below 30.",
    suggestedRemediationAction:
      "Predefined simulated traffic mitigation (mitigate_simulated_traffic)",
    actionId: "mitigate_simulated_traffic",
    verificationConditions: [
      "Payment API average latency < 350 ms",
      "Payment API request queue depth < 30",
      "Payment API service health returns to Operational",
    ],
    uir01CategoryId: 10,
  },
};

export function getSimulationRunbook(id: SimRunbookId): SimulationRunbook {
  return SIMULATION_RUNBOOKS[id];
}

export function getRunbookByScenario(key: IncidentScenarioKey): SimulationRunbook {
  const match = Object.values(SIMULATION_RUNBOOKS).find((rb) => rb.scenarioKey === key);
  if (!match) {
    throw new Error(`No runbook mapped for scenario ${key}`);
  }
  return match;
}
