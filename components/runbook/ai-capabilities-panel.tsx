"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { RiskBadge } from "@/components/shared/tags";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import { CANONICAL_MVP_RUNBOOKS, type ExecutableMvpRunbook } from "@/lib/runbooks-data";
import { cn } from "@/lib/utils";

type RunbooksApiResponse = {
  source: "supabase" | "hybrid" | "backend-seed";
  items: ExecutableMvpRunbook[];
  total: number;
};

function approvalTone(policy: ExecutableMvpRunbook["approvalPolicy"]) {
  if (policy === "human_led_only") {
    return "border-p1/40 bg-p1/15 text-p1";
  }
  if (policy === "auto_if_low_risk_p4") {
    return "border-success/40 bg-success/15 text-success";
  }
  return "border-p3/40 bg-p3/15 text-p3";
}

export function AiCapabilitiesPanel() {
  const [runbooks, setRunbooks] = useState<ExecutableMvpRunbook[]>(CANONICAL_MVP_RUNBOOKS);
  const [expandedCodes, setExpandedCodes] = useState<ReadonlySet<string>>(
    () => new Set([CANONICAL_MVP_RUNBOOKS[0].code]),
  );
  const [dataSource, setDataSource] = useState<"supabase" | "hybrid" | "backend-seed">("backend-seed");
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    let active = true;
    fetch("/api/runbooks", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as RunbooksApiResponse;
      })
      .then((payload) => {
        if (!active || !payload || !Array.isArray(payload.items) || payload.items.length === 0) {
          return;
        }
        setRunbooks(payload.items.slice(0, 5));
        setDataSource(payload.source);
      })
      .catch(() => {
        // Keep canonical backend-aligned MVP runbook definitions when API is unreachable.
      });

    return () => {
      active = false;
    };
  }, []);

  function toggleRunbook(code: string) {
    setExpandedCodes((previous) => {
      const next = new Set(previous);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  }

  return (
    <section aria-labelledby="ai-capabilities-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="ai-capabilities-heading" className="text-lg font-semibold text-foreground">
            5 finalized MVP executable runbooks
          </h2>
          <Badge tone={dataSource === "supabase" ? "success" : "accent"} className="font-mono">
            <ShieldCheck aria-hidden="true" className="size-3.5" />
            {dataSource === "supabase"
              ? "Synced with Supabase public.runbooks"
              : "Backend seed specification (5 MVP)"}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Only these 5 allowlisted runbooks are executable in Version 1 MVP. P1 remains human-led only, P2/P3 require
          human approval, and P4 auto-executes only for explicitly authorized low-risk actions.
        </p>
      </div>

      <ul className="flex flex-col gap-3">
        {runbooks.map((runbook, index) => {
          const isExpanded = expandedCodes.has(runbook.code);
          const buttonId = `executable-runbook-${runbook.code}-button`;
          const panelId = `executable-runbook-${runbook.code}-panel`;

          return (
            <li key={runbook.code}>
              <Card className="overflow-hidden">
                <h3>
                  <button
                    id={buttonId}
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={() => toggleRunbook(runbook.code)}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-panel-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-2 md:flex-row md:items-center md:justify-between">
                      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                        <span className="font-mono text-xs text-muted-foreground">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <Badge tone="accent" className="font-mono">
                          {runbook.code}
                        </Badge>
                        <span className="text-sm font-medium text-foreground">{runbook.scenarioTitle}</span>
                        <span className="font-mono text-xs text-muted-foreground">({runbook.scenarioKey})</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral">{runbook.serviceName}</Badge>
                        <Badge tone="primary" className="font-mono">
                          {runbook.allowedActionKey}
                        </Badge>
                        <RiskBadge risk={runbook.riskBadge} />
                        <Badge className={approvalTone(runbook.approvalPolicy)}>
                          {runbook.approvalPolicy}
                        </Badge>
                      </div>
                    </div>

                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground transition-transform",
                        isExpanded && "rotate-180",
                      )}
                    />
                  </button>
                </h3>

                <AnimatePresence initial={false}>
                  {isExpanded ? (
                    <motion.div
                      key="panel"
                      id={panelId}
                      role="region"
                      aria-labelledby={buttonId}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{
                        duration: shouldReduceMotion ? 0 : MOTION_DURATION.slow,
                        ease: MOTION_EASE,
                      }}
                      className="overflow-hidden border-t border-border"
                    >
                      <div className="grid gap-5 px-5 py-5 md:grid-cols-2">
                        <RunbookDetailField label="Runbook title & description" className="md:col-span-2">
                          <p className="font-medium text-foreground">
                            {runbook.name}{" "}
                            <span className="font-mono text-xs text-muted-foreground">
                              (v{runbook.version} · UIR-01 Cat {String(runbook.uir01CategoryId).padStart(2, "0")})
                            </span>
                          </p>
                          <p className="mt-1 text-muted-foreground">{runbook.description}</p>
                        </RunbookDetailField>

                        <RunbookDetailField label="Service & scenario mapping">
                          <div className="flex flex-col gap-1">
                            <span>
                              Service: <strong className="font-medium text-foreground">{runbook.serviceName}</strong>{" "}
                              <span className="font-mono text-xs text-muted-foreground">({runbook.serviceSlug})</span>
                            </span>
                            <span>
                              Scenario key: <span className="font-mono text-xs text-accent">{runbook.scenarioKey}</span>
                            </span>
                            <span>
                              Runbook ID: <span className="font-mono text-xs text-foreground">{runbook.code}</span>
                            </span>
                          </div>
                        </RunbookDetailField>

                        <RunbookDetailField label="Risk, approval & priority policy">
                          <div className="flex flex-col gap-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <RiskBadge risk={runbook.riskBadge} />
                              <Badge className={approvalTone(runbook.approvalPolicy)}>
                                {runbook.approvalRequirementLabel}
                              </Badge>
                            </div>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {runbook.priorityPolicySummary}
                            </p>
                          </div>
                        </RunbookDetailField>

                        <RunbookDetailField label="Allowlisted remediation action" className="md:col-span-2">
                          <ul className="flex flex-col gap-2">
                            {runbook.allowlistedActions.map((action) => (
                              <li
                                key={action.actionKey}
                                className="rounded-md border border-border bg-panel-raised/60 px-3.5 py-2.5"
                              >
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-xs font-medium text-accent">
                                    {action.actionKey}
                                  </span>
                                  <Badge tone={action.autoExecutable ? "success" : "neutral"}>
                                    {action.autoExecutable
                                      ? "P4 low-risk auto-executable"
                                      : "No autonomous execution"}
                                  </Badge>
                                </div>
                                <p className="mt-1 text-sm text-foreground">{action.summary}</p>
                                {Object.keys(action.allowedParameters).length > 0 ? (
                                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                                    Allowed parameters:{" "}
                                    {Object.entries(action.allowedParameters)
                                      .map(([k, vals]) => `${k}=[${vals.join(", ")}]`)
                                      .join(" · ")}
                                  </p>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        </RunbookDetailField>

                        <RunbookDetailField label="Diagnostic & remediation steps">
                          <ol className="flex list-decimal flex-col gap-1.5 pl-5 marker:text-muted-foreground">
                            {runbook.diagnosticSteps.map((step) => (
                              <li key={step}>{step}</li>
                            ))}
                          </ol>
                        </RunbookDetailField>

                        <RunbookDetailField label="Verification steps">
                          <ol className="flex list-decimal flex-col gap-1.5 pl-5 marker:text-muted-foreground">
                            {runbook.verificationSteps.map((step) => (
                              <li key={`${step.metric}-${step.label}`}>
                                <span className="text-foreground">{step.label}</span>{" "}
                                <span className="font-mono text-xs text-muted-foreground">
                                  ({step.metric} {step.operator} {String(step.threshold)})
                                </span>
                              </li>
                            ))}
                          </ol>
                        </RunbookDetailField>

                        <RunbookDetailField label="Rollback & escalation steps" className="md:col-span-2">
                          <ol className="flex list-decimal flex-col gap-1.5 pl-5 marker:text-muted-foreground">
                            {runbook.rollbackSteps.map((step) => (
                              <li key={step}>{step}</li>
                            ))}
                          </ol>
                        </RunbookDetailField>
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function RunbookDetailField({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="text-sm leading-relaxed text-foreground">{children}</div>
    </div>
  );
}
