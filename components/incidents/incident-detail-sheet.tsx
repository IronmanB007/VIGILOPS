"use client";

import Link from "next/link";
import { CheckCircle2, RotateCcw, ShieldAlert, SquareTerminal, XCircle } from "lucide-react";
import { toast } from "sonner";
import { IncidentTimeline } from "@/components/shared/incident-timeline";
import { SourceLabel } from "@/components/shared/source-label";
import { PriorityBadge, RiskBadge, StatusBadge } from "@/components/shared/tags";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogTitle, Dialog } from "@/components/ui/dialog";
import { getRunbookCategory, RUNBOOK_ID } from "@/lib/mock-data";
import { getSimulationRunbook } from "@/lib/simulation";
import { formatDateTime } from "@/lib/utils";
import { useVigilops } from "@/lib/vigilops-store";
import type { Incident } from "@/types";

type IncidentDetailSheetProps = {
  incident: Incident | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function IncidentDetailSheet({ incident, open, onOpenChange }: IncidentDetailSheetProps) {
  return (
    <Dialog open={open && incident !== null} onOpenChange={onOpenChange}>
      <DialogContent side="right" className="overflow-y-auto">
        {incident ? <IncidentDetailBody incident={incident} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function IncidentDetailBody({ incident }: { incident: Incident }) {
  const {
    simulations,
    approvals,
    decideApproval,
    triggerP1HumanLedRemediation,
    escalateSimulation,
    toggleSimulateRecoveryFailure,
    retrySimulationInvestigation,
    resetSimulation,
    openAlertForSession,
  } = useVigilops();

  const runbookCategory = getRunbookCategory(incident.aiAnalysis.runbookCategoryId);
  const simSession = incident.simulationId
    ? simulations.find((s) => s.simulationId === incident.simulationId)
    : undefined;
  const simRunbook = simSession ? getSimulationRunbook(simSession.runbookId) : undefined;
  const linkedApproval = simSession?.approvalId
    ? approvals.find((a) => a.id === simSession.approvalId)
    : undefined;

  const isP1Actionable =
    simSession &&
    simSession.priority === "P1" &&
    simSession.status === "active" &&
    simSession.demoAiAnalysis.status === "Completed" &&
    simSession.execution.status !== "Completed" &&
    simSession.verification.status !== "Failed";

  const isP2P3Pending =
    simSession &&
    simSession.priority !== "P1" &&
    simSession.status === "active" &&
    linkedApproval?.status === "pending";

  const isVerificationFailed =
    simSession &&
    simSession.status === "active" &&
    simSession.verification.status === "Failed";

  return (
    <div className="flex flex-col gap-6 p-6 pr-14">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{incident.id}</span>
          <span className="font-mono text-xs text-accent">{incident.scenarioKey}</span>
          <PriorityBadge priority={incident.priority} />
          <RiskBadge risk={incident.riskLevel} />
          {incident.simulationId ? (
            <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] uppercase text-accent">
              SIMULATED INCIDENT
            </span>
          ) : null}
        </div>
        <DialogTitle className="text-lg leading-snug">{incident.title}</DialogTitle>
        <DialogDescription>
          {incident.service} · {incident.category} · Detected {formatDateTime(incident.detectedAt)}
        </DialogDescription>
        <StatusBadge status={incident.status} />
      </header>

      <DetailSection title="Description">
        <p className="text-sm leading-relaxed text-foreground">{incident.description}</p>
      </DetailSection>

      <DetailSection title="Business impact">
        <p className="text-sm leading-relaxed text-foreground">{incident.businessImpact}</p>
      </DetailSection>

      {simSession && simSession.status !== "reset" ? (
        <DetailSection title="Simulated telemetry & controls">
          <div className="flex flex-col gap-3 rounded-md border border-border bg-background p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] uppercase tracking-wider text-accent">
                SIMULATED TELEMETRY · {simSession.simulationId}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                Health: {simSession.currentMetrics.health}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-3 font-mono text-xs tabular-nums sm:grid-cols-4">
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">CPU</dt>
                <dd className="font-semibold text-foreground">
                  {simSession.currentMetrics.cpuPct.toFixed(1)}%
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">Memory</dt>
                <dd className="font-semibold text-foreground">
                  {simSession.currentMetrics.memoryPct.toFixed(1)}%
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">Disk</dt>
                <dd className="font-semibold text-foreground">
                  {simSession.currentMetrics.diskUsedPct.toFixed(1)}%
                </dd>
              </div>
              <div>
                <dt className="text-[10px] uppercase text-muted-foreground">Latency</dt>
                <dd className="font-semibold text-foreground">
                  {simSession.currentMetrics.latencyMs >= 1000
                    ? `${(simSession.currentMetrics.latencyMs / 1000).toFixed(1)}s`
                    : `${simSession.currentMetrics.latencyMs}ms`}
                </dd>
              </div>
            </dl>

            {simSession.status === "active" && simSession.execution.status !== "Completed" ? (
              <label className="flex cursor-pointer items-center gap-2 rounded border border-border/80 bg-panel px-2.5 py-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={simSession.simulateRecoveryFailure}
                  onChange={() => toggleSimulateRecoveryFailure(simSession.simulationId)}
                  className="size-3.5 accent-cyan-400"
                />
                <span>Simulate persistent fault (test failed recovery check)</span>
              </label>
            ) : null}

            {isP1Actionable ? (
              <div className="flex flex-col gap-2.5 border-t border-border pt-3">
                <p className="flex items-start gap-2 text-xs text-p1">
                  <ShieldAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    P1 human-led policy: auto-approval is disabled. Explicitly authorize remediation or escalate.
                  </span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      triggerP1HumanLedRemediation(simSession.simulationId);
                      toast.info(`Human-led action started for ${incident.id}`, {
                        description: `Executing ${simSession.actionId} in simulated environment.`,
                      });
                    }}
                  >
                    <SquareTerminal aria-hidden="true" />
                    Execute ({simSession.actionId})
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      escalateSimulation(simSession.simulationId);
                      toast.info(`${incident.id} escalated to manual handling`);
                    }}
                  >
                    Escalate
                  </Button>
                </div>
              </div>
            ) : null}

            {isP2P3Pending && linkedApproval ? (
              <div className="flex flex-col gap-2.5 border-t border-border pt-3">
                <p className="text-xs text-muted-foreground">
                  {simSession.priority} operator approval required before executing{" "}
                  <span className="font-mono text-foreground">{simSession.actionId}</span>.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="approve"
                    onClick={() => {
                      decideApproval(linkedApproval.id, "approve");
                      toast.success(`Approved ${incident.id}`, {
                        description: `Executing simulated remediation ${simSession.actionId}.`,
                      });
                    }}
                  >
                    <CheckCircle2 aria-hidden="true" />
                    Approve & Remediate
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      decideApproval(linkedApproval.id, "reject");
                      toast.info(`Rejected ${incident.id}`, {
                        description: "Incident handed to manual handling.",
                      });
                    }}
                  >
                    Reject
                  </Button>
                </div>
              </div>
            ) : null}

            {simSession.status === "resolved" && simSession.verification.status === "Passed" ? (
              <div className="flex items-start gap-2 rounded border border-lime-400/40 bg-lime-400/10 px-3 py-2 text-xs text-lime-400">
                <CheckCircle2 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <span>{simSession.verification.summary}</span>
              </div>
            ) : null}

            {isVerificationFailed ? (
              <div className="flex flex-col gap-2.5 rounded border border-p1/50 bg-p1/10 p-3 text-xs">
                <p className="flex items-start gap-2 text-p1">
                  <XCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  <span>{simSession.verification.summary}</span>
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      retrySimulationInvestigation(simSession.simulationId);
                      toast.info(`Re-opened investigation for ${incident.id}`);
                    }}
                  >
                    Retry investigation
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      escalateSimulation(simSession.simulationId);
                      toast.info(`${incident.id} escalated to manual handling`);
                    }}
                  >
                    Escalate
                  </Button>
                </div>
              </div>
            ) : null}

            {simSession.verification.checks.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <p className="text-xs font-medium text-foreground">
                  Recovery verification ({simSession.verification.status})
                </p>
                <ul className="flex flex-col gap-1 font-mono text-xs">
                  {simSession.verification.checks.map((check) => (
                    <li key={check.id} className="flex items-center justify-between gap-2">
                      <span className="font-sans text-muted-foreground">
                        {check.label}: {check.beforeValue} → {check.afterValue}
                      </span>
                      <span className={check.passed ? "text-lime-400" : "text-p1"}>
                        {check.passed ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckCircle2 aria-hidden="true" className="size-3" />
                            PASS
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <XCircle aria-hidden="true" className="size-3" />
                            FAIL
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => openAlertForSession(simSession.simulationId)}
              >
                Reopen alert
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  resetSimulation(simSession.simulationId);
                  toast.info(`Simulation ${simSession.simulationId} reset`, {
                    description: "Baseline service metrics restored; incident history preserved.",
                  });
                }}
              >
                <RotateCcw aria-hidden="true" />
                Reset simulation
              </Button>
            </div>
          </div>
        </DetailSection>
      ) : null}

      <DetailSection title="Telemetry evidence">
        <ul className="flex flex-col gap-1.5">
          {incident.aiAnalysis.supportingEvidence.map((item) => (
            <li key={item} className="flex gap-2 text-sm text-foreground">
              <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </DetailSection>

      <DetailSection title="AI summary (Mock / Demo)">
        <SourceLabel kind="ai" />
        <p className="text-xs text-muted-foreground">
          {incident.aiAnalysis.analysisStatus} · Confidence: {incident.aiAnalysis.confidenceLevel}
        </p>
        <p className="text-sm leading-relaxed text-foreground">{incident.aiAnalysis.summary}</p>
      </DetailSection>

      <DetailSection title="Suggested remediation">
        <p className="text-sm leading-relaxed text-foreground">{incident.aiAnalysis.suggestedNextAction}</p>
      </DetailSection>

      <DetailSection title="Approval, execution & verification">
        <dl className="grid gap-2 text-sm">
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">Approval status</dt>
            <dd className="text-foreground">{incident.approvalStatus}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">Execution status</dt>
            <dd className="text-foreground">{incident.executionStatus}</dd>
          </div>
          <div className="flex flex-col gap-0.5">
            <dt className="text-xs text-muted-foreground">Verification status</dt>
            <dd className="text-foreground">{incident.verificationStatus}</dd>
          </div>
        </dl>
      </DetailSection>

      <DetailSection title="Suggested runbook">
        <p className="text-sm text-foreground">
          {incident.runbookId ? `${incident.runbookId} · ` : ""}
          {simRunbook ? `${simRunbook.title} · ` : ""}
          {RUNBOOK_ID} · {runbookCategory?.name ?? "General"}
        </p>
        <Link href="/runbook" className="text-sm font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Open in Unified Runbook
        </Link>
      </DetailSection>

      <DetailSection title="Risk level">
        <p className="text-sm leading-relaxed text-foreground">{incident.aiAnalysis.riskAssessment}</p>
      </DetailSection>

      <DetailSection title="Logs">
        <pre className="overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed text-muted-foreground">
          {incident.logs.join("\n")}
        </pre>
      </DetailSection>

      <DetailSection title="Incident timeline">
        <IncidentTimeline events={incident.timeline} />
      </DetailSection>
    </div>
  );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
