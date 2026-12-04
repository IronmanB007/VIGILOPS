"use client";

import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, Eye, ShieldAlert } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/button";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useVigilops } from "@/lib/vigilops-store";
import type { SimPriority } from "@/types/simulation";

const PRIORITY_STYLE: Record<
  SimPriority,
  {
    label: string;
    frame: string;
    badge: string;
    priorityBadge: string;
    title: string;
    bullet: string;
  }
> = {
  P1: {
    label: "P1 CRITICAL",
    frame: "border-p1/75 shadow-[0_0_44px_-12px_rgba(239,68,68,0.45)]",
    badge: "border-p1/50 bg-p1/15 text-p1",
    priorityBadge: "border-p1/50 bg-p1/20 text-p1",
    title: "text-p1",
    bullet: "bg-p1",
  },
  P2: {
    label: "P2 HIGH",
    frame: "border-p2/75 shadow-[0_0_40px_-12px_rgba(249,115,22,0.38)]",
    badge: "border-p2/50 bg-p2/15 text-p2",
    priorityBadge: "border-p2/50 bg-p2/20 text-p2",
    title: "text-p2",
    bullet: "bg-p2",
  },
  P3: {
    label: "P3 MEDIUM",
    frame: "border-p3/65 shadow-[0_0_36px_-14px_rgba(234,179,8,0.3)]",
    badge: "border-p3/45 bg-p3/15 text-p3",
    priorityBadge: "border-p3/45 bg-p3/15 text-p3",
    title: "text-p3",
    bullet: "bg-p3",
  },
};

export function SimulationAlertOverlay() {
  const router = useRouter();
  const pathname = usePathname();
  const shouldReduceMotion = useReducedMotion();
  const {
    alerts,
    alertOverlayOpen,
    focusedAlertId,
    dismissAlert,
    focusAlert,
    selectIncident,
    selectSimulation,
  } = useVigilops();

  const visibleAlerts = alerts.filter((a) => !a.dismissed);
  if (!alertOverlayOpen || visibleAlerts.length === 0) {
    return null;
  }

  const activeAlert =
    visibleAlerts.find((a) => a.id === focusedAlertId) ?? visibleAlerts[0];
  const style = PRIORITY_STYLE[activeAlert.priority];

  function handleViewIncident() {
    selectIncident(activeAlert.incidentId);
    selectSimulation(activeAlert.simulationId);
    dismissAlert(activeAlert.id);

    const targetUrl = `/incidents?open=${encodeURIComponent(activeAlert.incidentId)}`;
    if (pathname === "/incidents") {
      router.replace(targetUrl);
    } else {
      router.push(targetUrl);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sim-alert-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <motion.div
        key={activeAlert.id}
        initial={shouldReduceMotion ? false : { opacity: 0, y: 10, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: shouldReduceMotion ? 0 : MOTION_DURATION.base, ease: MOTION_EASE }}
        className={cn(
          "w-full max-w-xl overflow-hidden rounded-lg border bg-background text-foreground",
          style.frame,
        )}
      >
        {visibleAlerts.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel px-6 py-2.5">
            <span className="text-xs text-muted-foreground">
              Active alerts ({visibleAlerts.length}):
            </span>
            {visibleAlerts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => focusAlert(item.id)}
                className={cn(
                  "rounded border px-2 py-0.5 font-mono text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  item.id === activeAlert.id
                    ? "border-accent bg-accent/15 text-accent"
                    : "border-border bg-panel-raised text-muted-foreground hover:text-foreground",
                )}
              >
                {item.incidentId}
              </button>
            ))}
          </div>
        ) : null}

        <div className="flex flex-col gap-5 p-6 sm:p-7">
          {/* Top bar: [!] INCIDENT DETECTED      [SIMULATED] */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-2 rounded border px-2.5 py-1 font-mono text-xs font-semibold uppercase tracking-wider",
                style.badge,
              )}
            >
              {activeAlert.priority === "P1" ? (
                <ShieldAlert aria-hidden="true" className="size-3.5" />
              ) : (
                <AlertTriangle aria-hidden="true" className="size-3.5" />
              )}
              INCIDENT DETECTED
            </span>
            <span className="rounded border border-accent/40 bg-accent/10 px-2.5 py-1 font-mono text-[11px] font-medium uppercase tracking-wider text-accent">
              SIMULATED INCIDENT
            </span>
          </div>

          {/* Concise Headline & 1-sentence Description */}
          <div className="flex flex-col gap-2">
            <h2
              id="sim-alert-title"
              className={cn("font-mono text-xl font-semibold tracking-tight sm:text-2xl", style.title)}
            >
              {activeAlert.headline}
            </h2>
            <p className="text-sm leading-relaxed text-foreground">
              {activeAlert.description}
            </p>
          </div>

          {/* Incident ID & Priority */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-panel px-4 py-3">
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Incident ID:</span>
              <span className="font-mono font-semibold tabular-nums text-foreground">
                {activeAlert.incidentId}
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">Priority:</span>
              <span
                className={cn(
                  "rounded border px-2 py-0.5 font-mono text-xs font-semibold",
                  style.priorityBadge,
                )}
              >
                {style.label}
              </span>
            </div>
          </div>

          {/* 5 Concise Bullet Points */}
          <ul className="flex flex-col gap-2 px-1 text-sm text-foreground">
            {activeAlert.evidenceBullets.map((line) => (
              <li key={line} className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn("size-1.5 shrink-0 rounded-full", style.bullet)}
                />
                <span className="font-mono text-xs sm:text-sm">{line}</span>
              </li>
            ))}
          </ul>

          {/* Primary Actions */}
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            <Button
              variant="outline"
              onClick={() => dismissAlert(activeAlert.id)}
            >
              DISMISS
            </Button>
            <Button onClick={handleViewIncident}>
              <Eye aria-hidden="true" />
              VIEW INCIDENT
            </Button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
