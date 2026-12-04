import type { IncidentScenarioKey } from "@/types";
import type {
  ServiceTelemetrySnapshot,
  SimulationSession,
  VerificationCheck,
  VerificationReport,
} from "@/types/simulation";

export function canAuthorizeRemediation(
  session: SimulationSession,
  authorizationMode: "operator_approval" | "p1_human_led",
): { allowed: boolean; reason: string } {
  if (session.status === "resolved" || session.status === "reset") {
    return { allowed: false, reason: "Simulation session is already closed." };
  }

  if (session.priority === "P1") {
    if (authorizationMode !== "p1_human_led") {
      return {
        allowed: false,
        reason: "P1 incidents cannot use automated approval workflows and remain strictly human-led.",
      };
    }
    return { allowed: true, reason: "Authorized via explicit P1 human-led engineer command." };
  }

  if (authorizationMode !== "operator_approval") {
    return {
      allowed: false,
      reason: `${session.priority} incidents require operator approval before controlled remediation.`,
    };
  }

  if (session.approval.status !== "Approved by operator") {
    return {
      allowed: false,
      reason: `Cannot execute until operator approval is granted (current: ${session.approval.status}).`,
    };
  }

  return { allowed: true, reason: `Authorized by ${session.priority} operator approval.` };
}

export function applySimulatedRemediation(params: {
  scenarioKey: IncidentScenarioKey;
  baseline: ServiceTelemetrySnapshot;
  current: ServiceTelemetrySnapshot;
  simulateRecoveryFailure: boolean;
}): ServiceTelemetrySnapshot {
  const { scenarioKey, baseline, current, simulateRecoveryFailure } = params;

  switch (scenarioKey) {
    case "high_cpu":
      return simulateRecoveryFailure
        ? {
            ...current,
            health: "degraded",
            cpuPct: 78.4,
            latencyMs: 690,
            activeRequests: 910,
            errorRatePct: 1.8,
            queueDepth: 42,
          }
        : {
            ...baseline,
            cpuPct: 44.2,
            memoryPct: baseline.memoryPct + 2.1,
            latencyMs: 165,
            activeRequests: 490,
            errorRatePct: 0.2,
            queueDepth: 9,
            health: "operational",
            activeIncidentId: null,
            activeFaultKey: null,
          };

    case "low_disk":
      return simulateRecoveryFailure
        ? {
            ...current,
            health: "degraded",
            diskUsedPct: 86.2,
            latencyMs: 118,
            queueDepth: 22,
          }
        : {
            ...baseline,
            diskUsedPct: 61.4,
            latencyMs: 34,
            queueDepth: 4,
            errorRatePct: 0.0,
            health: "operational",
            activeIncidentId: null,
            activeFaultKey: null,
          };

    case "service_unavailable":
      return simulateRecoveryFailure
        ? {
            ...current,
            health: "degraded",
            healthCheckPassing: true,
            cpuPct: 42.0,
            latencyMs: 840,
            activeRequests: 110,
            errorRatePct: 4.5,
            queueDepth: 55,
          }
        : {
            ...baseline,
            health: "operational",
            healthCheckPassing: true,
            cpuPct: 31.2,
            latencyMs: 74,
            activeRequests: 295,
            errorRatePct: 0.2,
            queueDepth: 5,
            activeIncidentId: null,
            activeFaultKey: null,
          };

    case "high_memory":
      return simulateRecoveryFailure
        ? {
            ...current,
            health: "degraded",
            memoryPct: 81.5,
            latencyMs: 510,
            cpuPct: baseline.cpuPct + 9.0,
          }
        : {
            ...baseline,
            memoryPct: 58.6,
            cpuPct: 43.4,
            latencyMs: 132,
            errorRatePct: 0.2,
            queueDepth: 7,
            health: "operational",
            activeIncidentId: null,
            activeFaultKey: null,
          };

    case "api_latency":
      return simulateRecoveryFailure
        ? {
            ...current,
            health: "degraded",
            latencyMs: 620,
            queueDepth: 54,
            activeRequests: 710,
            errorRatePct: 1.4,
          }
        : {
            ...baseline,
            latencyMs: 148,
            queueDepth: 11,
            activeRequests: 465,
            errorRatePct: 0.2,
            health: "operational",
            activeIncidentId: null,
            activeFaultKey: null,
          };
  }
}

/**
 * Verifies actual simulated service telemetry against deterministic recovery thresholds.
 */
export function verifySimulationRecovery(
  session: SimulationSession,
  checkedAt: string,
): VerificationReport {
  const before = session.peakMetrics;
  const after = session.currentMetrics;
  const checks: VerificationCheck[] = [];

  switch (session.scenarioKey) {
    case "high_cpu":
      checks.push(
        {
          id: "cpu-threshold",
          label: "CPU Utilization",
          beforeValue: `${before.cpuPct.toFixed(1)}%`,
          afterValue: `${after.cpuPct.toFixed(1)}%`,
          threshold: "< 65.0%",
          passed: after.cpuPct < 65,
        },
        {
          id: "cpu-latency",
          label: "API Latency",
          beforeValue: `${before.latencyMs} ms`,
          afterValue: `${after.latencyMs} ms`,
          threshold: "< 350 ms",
          passed: after.latencyMs < 350,
        },
      );
      break;

    case "low_disk":
      checks.push(
        {
          id: "disk-threshold",
          label: "Disk Utilization",
          beforeValue: `${before.diskUsedPct.toFixed(1)}%`,
          afterValue: `${after.diskUsedPct.toFixed(1)}%`,
          threshold: "< 75.0%",
          passed: after.diskUsedPct < 75,
        },
        {
          id: "disk-latency",
          label: "Write Latency",
          beforeValue: `${before.latencyMs} ms`,
          afterValue: `${after.latencyMs} ms`,
          threshold: "< 100 ms",
          passed: after.latencyMs < 100,
        },
      );
      break;

    case "service_unavailable":
      checks.push(
        {
          id: "svc-healthcheck",
          label: "Health Check Probes",
          beforeValue: before.healthCheckPassing ? "Passing" : "Failing",
          afterValue: after.healthCheckPassing ? "Passing" : "Failing",
          threshold: "Passing",
          passed: after.healthCheckPassing,
        },
        {
          id: "svc-error-rate",
          label: "Connection Error Rate",
          beforeValue: `${before.errorRatePct.toFixed(1)}%`,
          afterValue: `${after.errorRatePct.toFixed(1)}%`,
          threshold: "< 1.0%",
          passed: after.errorRatePct < 1,
        },
      );
      break;

    case "high_memory":
      checks.push(
        {
          id: "mem-threshold",
          label: "Memory Utilization",
          beforeValue: `${before.memoryPct.toFixed(1)}%`,
          afterValue: `${after.memoryPct.toFixed(1)}%`,
          threshold: "< 70.0%",
          passed: after.memoryPct < 70,
        },
        {
          id: "mem-latency",
          label: "Response Latency",
          beforeValue: `${before.latencyMs} ms`,
          afterValue: `${after.latencyMs} ms`,
          threshold: "< 350 ms",
          passed: after.latencyMs < 350,
        },
      );
      break;

    case "api_latency":
      checks.push(
        {
          id: "api-latency",
          label: "Average API Latency",
          beforeValue: `${before.latencyMs} ms`,
          afterValue: `${after.latencyMs} ms`,
          threshold: "< 350 ms",
          passed: after.latencyMs < 350,
        },
        {
          id: "api-queue",
          label: "Request Queue Depth",
          beforeValue: `${before.queueDepth}`,
          afterValue: `${after.queueDepth}`,
          threshold: "< 30",
          passed: after.queueDepth < 30,
        },
      );
      break;
  }

  const allPassed = checks.every((check) => check.passed);

  return {
    status: allPassed ? "Passed" : "Failed",
    checkedAt,
    summary: allPassed
      ? `All ${checks.length} recovery threshold checks passed on simulated ${session.service} telemetry.`
      : `Recovery verification failed: ${checks.filter((c) => !c.passed).map((c) => `${c.label} (${c.afterValue} vs ${c.threshold})`).join(", ")}. Incident remains open.`,
    checks,
    serviceHealthBefore: before.health,
    serviceHealthAfter: allPassed ? "operational" : "degraded",
  };
}
