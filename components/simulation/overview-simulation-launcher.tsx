"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Cpu,
  FlaskConical,
  Gauge,
  HardDrive,
  Loader2,
  MemoryStick,
  Play,
  RotateCcw,
  ServerCrash,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import { getSimulationScenario, SIMULATION_SCENARIOS } from "@/lib/simulation";
import { cn } from "@/lib/utils";
import { useVigilops } from "@/lib/vigilops-store";
import type { IncidentScenarioKey } from "@/types";

const SCENARIO_ICON: Record<IncidentScenarioKey, typeof Cpu> = {
  high_cpu: Cpu,
  low_disk: HardDrive,
  service_unavailable: ServerCrash,
  high_memory: MemoryStick,
  api_latency: Gauge,
};

const SCENARIO_ONE_LINER: Record<IncidentScenarioKey, string> = {
  high_cpu: "Sustained 96.8% CPU saturation with rising API latency.",
  low_disk: "Storage reaches 97.2% capacity with database write pressure.",
  service_unavailable: "Auth probes fail continuously with connection errors.",
  high_memory: "Memory usage hits 94.5%, degrading server response time.",
  api_latency: "Average latency spikes to 2.8s with queued requests.",
};

const INITIALIZATION_STEPS = [
  "Preparing simulated infrastructure...",
  "Injecting controlled fault...",
  "Generating telemetry...",
  "Waiting for incident detection...",
] as const;

const STEP_DURATION_MS = 650;

export function OverviewSimulationLauncher() {
  const router = useRouter();
  const shouldReduceMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const {
    simulations,
    launchSimulation,
    selectIncident,
    openAlertForSession,
    resetAllSimulations,
  } = useVigilops();

  const [isOpen, setIsOpen] = useState(false);
  const [initializingKey, setInitializingKey] = useState<IncidentScenarioKey | null>(null);
  const [initStepIndex, setInitStepIndex] = useState(0);
  const launchSimulationRef = useRef(launchSimulation);

  useEffect(() => {
    launchSimulationRef.current = launchSimulation;
  }, [launchSimulation]);

  const activeSimulations = simulations.filter(
    (s) => s.status !== "resolved" && s.status !== "reset",
  );

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // Run 2.6s controlled initialization before creating incident & showing alert
  useEffect(() => {
    if (!initializingKey) return;

    const scenarioToLaunch = initializingKey;
    const timers: number[] = [];

    for (let step = 1; step < INITIALIZATION_STEPS.length; step++) {
      timers.push(
        window.setTimeout(() => {
          setInitStepIndex(step);
        }, step * STEP_DURATION_MS),
      );
    }

    timers.push(
      window.setTimeout(() => {
        setIsOpen(false);
        setInitializingKey(null);
        setInitStepIndex(0);
        launchSimulationRef.current(scenarioToLaunch);
      }, INITIALIZATION_STEPS.length * STEP_DURATION_MS),
    );

    return () => {
      for (const id of timers) {
        window.clearTimeout(id);
      }
    };
  }, [initializingKey]);

  function handleStartInitialization(scenarioKey: IncidentScenarioKey) {
    setIsOpen(false);
    setInitStepIndex(0);
    setInitializingKey(scenarioKey);
  }

  const initializingScenario = initializingKey
    ? getSimulationScenario(initializingKey)
    : null;
  const progressPct = Math.round(
    ((initStepIndex + 1) / INITIALIZATION_STEPS.length) * 100,
  );

  return (
    <>
      <div ref={containerRef} className="relative flex items-center">
        <button
          type="button"
          title="Launch IT Simulation"
          aria-label="Launch IT Simulation"
          aria-expanded={isOpen}
          aria-haspopup="dialog"
          disabled={initializingKey !== null}
          onClick={() => setIsOpen((prev) => !prev)}
          className={cn(
            "group relative flex size-9 items-center justify-center rounded-full border border-accent/55 bg-panel text-accent shadow-[0_0_16px_-6px_rgba(34,211,238,0.55)] transition-all duration-150 hover:scale-105 hover:border-accent hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 motion-safe:active:scale-95",
            isOpen && "border-accent bg-accent/15",
          )}
        >
          <FlaskConical aria-hidden="true" className="size-4" />
          {activeSimulations.length > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border border-background bg-accent"
            />
          ) : null}
          <span
            role="tooltip"
            className="pointer-events-none absolute -bottom-9 right-0 z-40 hidden whitespace-nowrap rounded border border-border bg-panel-raised px-2 py-1 text-[11px] font-medium text-foreground shadow-md group-hover:block group-focus-visible:block"
          >
            Launch IT Simulation
          </span>
        </button>

        {isOpen ? (
          <div
            role="dialog"
            aria-label="Enterprise IT Simulations"
            className="absolute right-0 top-11 z-40 w-[24rem] max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-panel shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-border px-4 py-3.5">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
                  ENTERPRISE IT SIMULATIONS
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Select a controlled infrastructure failure scenario to test VIGILOPS incident response.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close simulation launcher"
                onClick={() => setIsOpen(false)}
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-panel-raised hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>

            <ul className="divide-y divide-border">
              {SIMULATION_SCENARIOS.map((scenario) => {
                const Icon = SCENARIO_ICON[scenario.key];
                const activeSession = activeSimulations.find(
                  (s) => s.scenarioKey === scenario.key,
                );

                return (
                  <li
                    key={scenario.key}
                    className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-panel-raised/50"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded border border-border bg-background text-accent">
                        <Icon aria-hidden="true" className="size-3.5" />
                      </span>
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <p className="truncate text-xs font-semibold text-foreground">
                          {scenario.title}
                        </p>
                        <p className="font-mono text-[11px] text-accent">
                          {scenario.affectedService} · {scenario.runbookId}
                        </p>
                        <p className="line-clamp-1 text-[11px] text-muted-foreground">
                          {SCENARIO_ONE_LINER[scenario.key]}
                        </p>
                      </div>
                    </div>

                    {activeSession ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setIsOpen(false);
                            openAlertForSession(activeSession.simulationId);
                          }}
                        >
                          Alert
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setIsOpen(false);
                            selectIncident(activeSession.incidentId);
                            router.push(
                              `/incidents?open=${encodeURIComponent(activeSession.incidentId)}`,
                            );
                          }}
                        >
                          Open
                        </Button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        className="shrink-0"
                        onClick={() => handleStartInitialization(scenario.key)}
                      >
                        <Play aria-hidden="true" className="size-3" />
                        Launch
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>

            {activeSimulations.length > 0 ? (
              <div className="flex items-center justify-between gap-2 border-t border-border bg-background/70 px-4 py-2.5 text-xs">
                <span className="font-mono text-muted-foreground">
                  {activeSimulations.length} active simulation{activeSimulations.length > 1 ? "s" : ""}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    resetAllSimulations();
                    setIsOpen(false);
                    toast.info("Simulations reset", {
                      description:
                        "Simulated services restored to baseline while preserving historical incident records.",
                    });
                  }}
                >
                  <RotateCcw aria-hidden="true" className="size-3" />
                  Reset active
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Simulation Initialization Overlay (2.6s) */}
      {initializingScenario ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sim-init-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
        >
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: shouldReduceMotion ? 0 : MOTION_DURATION.base, ease: MOTION_EASE }}
            className="w-full max-w-md rounded-lg border border-accent/50 bg-background p-6 shadow-[0_0_40px_-12px_rgba(34,211,238,0.4)]"
          >
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold uppercase tracking-wider text-accent">
                  INITIALIZING SIMULATION
                </span>
                <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-accent">
                  SIMULATED ENVIRONMENT
                </span>
              </div>

              <div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-md border border-accent/40 bg-accent/10 text-accent">
                  <Loader2
                    aria-hidden="true"
                    className="size-5 motion-safe:animate-spin"
                  />
                </span>
                <div className="min-w-0">
                  <h2 id="sim-init-title" className="text-base font-semibold text-foreground">
                    {initializingScenario.title}
                  </h2>
                  <p className="font-mono text-xs text-muted-foreground">
                    {initializingScenario.affectedService} · {initializingScenario.runbookId}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-raised">
                  <div
                    className="h-full bg-accent transition-[width] duration-500 ease-out"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-foreground">
                    {INITIALIZATION_STEPS[initStepIndex]}
                  </span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {progressPct}%
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      ) : null}
    </>
  );
}
