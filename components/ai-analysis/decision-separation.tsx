import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { APPROVAL_STATUS_LABEL } from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { ApprovalRequest, Incident } from "@/types";

type DecisionSeparationProps = {
  incident: Incident;
  approval: ApprovalRequest | undefined;
};

export function DecisionSeparation({ incident, approval }: DecisionSeparationProps) {
  const isHumanLed = incident.priority === "P1";

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>Recommendation, approval and execution</CardTitle>
          <CardDescription>Each stage is recorded separately, so AI output is never mistaken for an action.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <DecisionStage stage="Stage 1" title="Mock AI recommendation (Demo)">
          <p>{incident.aiAnalysis.suggestedNextAction}</p>
          <p className="text-xs text-muted-foreground">
            {isHumanLed
              ? "P1 is human-led. The agent does not execute this action."
              : "Recommendation only. The agent cannot act without approval."}
          </p>
        </DecisionStage>

        <DecisionStage stage="Stage 2" title="Human approval">
          {approval ? (
            <>
              <p>{APPROVAL_STATUS_LABEL[approval.status]}</p>
              <p className="text-xs text-muted-foreground">Proposed: {approval.proposedAction}</p>
              {approval.decidedAt ? (
                <time dateTime={approval.decidedAt} className="font-mono text-xs text-muted-foreground">
                  Decided {formatDateTime(approval.decidedAt)}
                </time>
              ) : null}
            </>
          ) : (
            <p>No approval request was raised for this incident.</p>
          )}
        </DecisionStage>

        <DecisionStage stage="Stage 3" title="Execution result">
          <p>{approval?.executionResult ?? "No action has been executed for this incident."}</p>
        </DecisionStage>
      </CardContent>
    </Card>
  );
}

function DecisionStage({ stage, title, children }: { stage: string; title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border bg-background p-4">
      <div className="flex flex-col gap-0.5">
        <span className="font-mono text-xs uppercase tracking-wide text-muted-foreground">{stage}</span>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      </div>
      <div className="flex flex-col gap-2 text-sm leading-relaxed text-foreground">{children}</div>
    </section>
  );
}
