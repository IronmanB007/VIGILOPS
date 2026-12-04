import type { IncidentScenarioKey, ServiceName, ServiceState } from "@/types";
import type {
  ServiceTelemetrySnapshot,
  SimulationSession,
  TelemetryPoint,
} from "@/types/simulation";

export const SIMULATED_SERVICE_ORDER: ServiceName[] = [
  "Authentication Service",
  "Payment API",
  "Application Server",
  "Inventory Database",
];

export const BASELINE_SERVICE_TELEMETRY: Record<ServiceName, ServiceTelemetrySnapshot> = {
  "Authentication Service": {
    service: "Authentication Service",
    health: "operational",
    cpuPct: 28.4,
    memoryPct: 44.2,
    diskUsedPct: 39.0,
    latencyMs: 62,
    activeRequests: 310,
    errorRatePct: 0.1,
    healthCheckPassing: true,
    queueDepth: 4,
    activeIncidentId: null,
    activeFaultKey: null,
  },
  "Payment API": {
    service: "Payment API",
    health: "operational",
    cpuPct: 36.5,
    memoryPct: 52.8,
    diskUsedPct: 45.1,
    latencyMs: 118,
    activeRequests: 420,
    errorRatePct: 0.2,
    healthCheckPassing: true,
    queueDepth: 8,
    activeIncidentId: null,
    activeFaultKey: null,
  },
  "Application Server": {
    service: "Application Server",
    health: "operational",
    cpuPct: 41.2,
    memoryPct: 56.0,
    diskUsedPct: 51.4,
    latencyMs: 94,
    activeRequests: 385,
    errorRatePct: 0.2,
    healthCheckPassing: true,
    queueDepth: 6,
    activeIncidentId: null,
    activeFaultKey: null,
  },
  "Inventory Database": {
    service: "Inventory Database",
    health: "operational",
    cpuPct: 33.8,
    memoryPct: 61.5,
    diskUsedPct: 58.6,
    latencyMs: 28,
    activeRequests: 240,
    errorRatePct: 0.0,
    healthCheckPassing: true,
    queueDepth: 3,
    activeIncidentId: null,
    activeFaultKey: null,
  },
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatTickLabel(iso: string): string {
  const date = new Date(iso);
  return date.toISOString().slice(11, 19);
}

export function injectFaultIntoSnapshot(
  baseline: ServiceTelemetrySnapshot,
  scenarioKey: IncidentScenarioKey,
  incidentId: string,
): ServiceTelemetrySnapshot {
  switch (scenarioKey) {
    case "high_cpu":
      return {
        ...baseline,
        health: "degraded",
        cpuPct: 96.8,
        memoryPct: round1(baseline.memoryPct + 14.4),
        latencyMs: 2800,
        activeRequests: 1842,
        errorRatePct: 4.8,
        queueDepth: 164,
        activeIncidentId: incidentId,
        activeFaultKey: scenarioKey,
      };
    case "low_disk":
      return {
        ...baseline,
        health: "degraded",
        cpuPct: round1(baseline.cpuPct + 9.2),
        diskUsedPct: 97.2,
        latencyMs: 185,
        activeRequests: 295,
        errorRatePct: 2.1,
        queueDepth: 48,
        activeIncidentId: incidentId,
        activeFaultKey: scenarioKey,
      };
    case "service_unavailable":
      return {
        ...baseline,
        health: "outage",
        cpuPct: 14.2,
        memoryPct: 68.0,
        latencyMs: 5000,
        activeRequests: 0,
        errorRatePct: 48.5,
        healthCheckPassing: false,
        queueDepth: 276,
        activeIncidentId: incidentId,
        activeFaultKey: scenarioKey,
      };
    case "high_memory":
      return {
        ...baseline,
        health: "degraded",
        cpuPct: round1(baseline.cpuPct + 21.3),
        memoryPct: 94.5,
        latencyMs: 1120,
        activeRequests: 790,
        errorRatePct: 3.4,
        queueDepth: 92,
        activeIncidentId: incidentId,
        activeFaultKey: scenarioKey,
      };
    case "api_latency":
      return {
        ...baseline,
        health: "degraded",
        cpuPct: round1(baseline.cpuPct + 18.7),
        latencyMs: 2800,
        activeRequests: 1290,
        errorRatePct: 3.1,
        queueDepth: 318,
        activeIncidentId: incidentId,
        activeFaultKey: scenarioKey,
      };
  }
}

export function createInitialTelemetrySeries(
  baseline: ServiceTelemetrySnapshot,
  faulted: ServiceTelemetrySnapshot,
  startedAtIso: string,
): TelemetryPoint[] {
  const startMs = Date.parse(startedAtIso);
  const preFaultOffsets = [-6000, -4000, -2000];
  const baselinePoints: TelemetryPoint[] = preFaultOffsets.map((offset, idx) => {
    const ts = new Date(startMs + offset).toISOString();
    const wave = idx === 1 ? 0.8 : -0.4;
    return {
      tick: idx - 3,
      timestamp: ts,
      label: formatTickLabel(ts),
      cpuPct: round1(baseline.cpuPct + wave),
      memoryPct: round1(baseline.memoryPct + wave * 0.5),
      diskUsedPct: round1(baseline.diskUsedPct),
      latencyMs: Math.round(baseline.latencyMs + wave * 5),
      activeRequests: Math.round(baseline.activeRequests + wave * 12),
      errorRatePct: round1(baseline.errorRatePct),
    };
  });

  const faultPoint: TelemetryPoint = {
    tick: 0,
    timestamp: startedAtIso,
    label: formatTickLabel(startedAtIso),
    cpuPct: faulted.cpuPct,
    memoryPct: faulted.memoryPct,
    diskUsedPct: faulted.diskUsedPct,
    latencyMs: faulted.latencyMs,
    activeRequests: faulted.activeRequests,
    errorRatePct: faulted.errorRatePct,
  };

  return [...baselinePoints, faultPoint];
}

/**
 * Deterministic telemetry progression tied directly to the fault & session state.
 */
export function advanceSessionTelemetry(
  session: SimulationSession,
  nowIso: string,
): { currentMetrics: ServiceTelemetrySnapshot; nextPoint: TelemetryPoint } {
  const nextTick = session.tickCount + 1;
  // Deterministic bounded oscillation (-1..+1) without random jitter
  const phase = Math.sin(nextTick * 1.15);
  const prev = session.currentMetrics;

  let nextMetrics: ServiceTelemetrySnapshot = { ...prev };

  if (session.status === "resolved") {
    // Stable healthy readings after verified recovery
    nextMetrics = {
      ...prev,
      cpuPct: round1(session.baselineMetrics.cpuPct + phase * 1.4),
      memoryPct: round1(session.baselineMetrics.memoryPct + phase * 0.9),
      diskUsedPct: round1(prev.diskUsedPct),
      latencyMs: Math.max(18, Math.round(session.baselineMetrics.latencyMs + phase * 6)),
      activeRequests: Math.max(80, Math.round(session.baselineMetrics.activeRequests + phase * 18)),
      errorRatePct: round1(Math.max(0, session.baselineMetrics.errorRatePct)),
      health: "operational",
      healthCheckPassing: true,
    };
  } else {
    // Active / remediating / escalated fault preserves fault-consistent relationships
    switch (session.scenarioKey) {
      case "high_cpu":
        nextMetrics.cpuPct = round1(Math.min(99.2, Math.max(93.4, 96.6 + phase * 1.6)));
        nextMetrics.latencyMs = Math.round(2740 + phase * 210);
        nextMetrics.activeRequests = Math.round(1820 + phase * 85);
        nextMetrics.errorRatePct = round1(4.7 + phase * 0.6);
        break;
      case "low_disk":
        nextMetrics.diskUsedPct = round1(Math.min(98.9, prev.diskUsedPct + (nextTick % 2 === 0 ? 0.1 : 0)));
        nextMetrics.latencyMs = Math.round(184 + phase * 18);
        nextMetrics.queueDepth = Math.round(46 + phase * 6);
        break;
      case "service_unavailable":
        nextMetrics.healthCheckPassing = false;
        nextMetrics.health = "outage";
        nextMetrics.latencyMs = 5000;
        nextMetrics.activeRequests = 0;
        nextMetrics.errorRatePct = round1(48.5 + phase * 3.2);
        nextMetrics.queueDepth = Math.round(275 + nextTick * 4);
        break;
      case "high_memory":
        nextMetrics.memoryPct = round1(Math.min(98.1, Math.max(92.4, 94.6 + phase * 1.3)));
        nextMetrics.latencyMs = Math.round(1110 + phase * 120);
        nextMetrics.cpuPct = round1(session.baselineMetrics.cpuPct + 20.5 + phase * 2.2);
        break;
      case "api_latency":
        nextMetrics.latencyMs = Math.round(2780 + phase * 260);
        nextMetrics.queueDepth = Math.round(315 + phase * 24);
        nextMetrics.activeRequests = Math.round(1285 + phase * 65);
        nextMetrics.errorRatePct = round1(3.1 + phase * 0.5);
        break;
    }
  }

  const nextPoint: TelemetryPoint = {
    tick: nextTick,
    timestamp: nowIso,
    label: formatTickLabel(nowIso),
    cpuPct: nextMetrics.cpuPct,
    memoryPct: nextMetrics.memoryPct,
    diskUsedPct: nextMetrics.diskUsedPct,
    latencyMs: nextMetrics.latencyMs,
    activeRequests: nextMetrics.activeRequests,
    errorRatePct: nextMetrics.errorRatePct,
  };

  return { currentMetrics: nextMetrics, nextPoint };
}

const HEALTH_RANK: Record<ServiceState, number> = {
  operational: 0,
  degraded: 1,
  outage: 2,
};

/**
 * Derives live simulated infrastructure topology across all 4 logical services
 * by combining baseline metrics with any active/unresolved simulation sessions.
 */
export function computeTopologySnapshots(
  sessions: SimulationSession[],
): Record<ServiceName, ServiceTelemetrySnapshot> {
  const result: Record<ServiceName, ServiceTelemetrySnapshot> = {
    "Authentication Service": { ...BASELINE_SERVICE_TELEMETRY["Authentication Service"] },
    "Payment API": { ...BASELINE_SERVICE_TELEMETRY["Payment API"] },
    "Application Server": { ...BASELINE_SERVICE_TELEMETRY["Application Server"] },
    "Inventory Database": { ...BASELINE_SERVICE_TELEMETRY["Inventory Database"] },
  };

  const activeSessions = sessions.filter(
    (s) => s.status !== "resolved" && s.status !== "reset",
  );

  for (const session of activeSessions) {
    const existing = result[session.service];
    const incoming = session.currentMetrics;

    const mergedHealth: ServiceState =
      HEALTH_RANK[incoming.health] >= HEALTH_RANK[existing.health]
        ? incoming.health
        : existing.health;

    result[session.service] = {
      service: session.service,
      health: mergedHealth,
      cpuPct: Math.max(existing.cpuPct, incoming.cpuPct),
      memoryPct: Math.max(existing.memoryPct, incoming.memoryPct),
      diskUsedPct: Math.max(existing.diskUsedPct, incoming.diskUsedPct),
      latencyMs: Math.max(existing.latencyMs, incoming.latencyMs),
      activeRequests:
        incoming.health === "outage"
          ? 0
          : Math.max(existing.activeRequests, incoming.activeRequests),
      errorRatePct: Math.max(existing.errorRatePct, incoming.errorRatePct),
      healthCheckPassing: existing.healthCheckPassing && incoming.healthCheckPassing,
      queueDepth: Math.max(existing.queueDepth, incoming.queueDepth),
      activeIncidentId: session.incidentId,
      activeFaultKey: session.scenarioKey,
    };
  }

  return result;
}
