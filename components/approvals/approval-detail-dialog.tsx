import { ApprovalField } from "@/components/approvals/approval-field";
import { IncidentTimeline } from "@/components/shared/incident-timeline";
import { PriorityBadge, RiskBadge } from "@/components/shared/tags";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { APPROVAL_STATUS_LABEL } from "@/lib/constants";
import { formatDateTime } from "@/lib/utils";
import type { ApprovalRequest, Incident } from "@/types";

type ApprovalDetailDialogProps = {
  approval: ApprovalRequest | null;
  incident: Incident | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function ApprovalDetailDialog({ approval, incident, open, onOpenChange }: ApprovalDetailDialogProps) {
  return (
    <Dialog open={open && approval !== null} onOpenChange={onOpenChange}>
      <DialogContent side="right" className="overflow-y-auto">
        {approval ? <ApprovalDetailBody approval={approval} incident={incident} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ApprovalDetailBody({ approval, incident }: { approval: ApprovalRequest; incident: Incident | undefined }) {
  return (
    <div className="flex flex-col gap-6 p-6 pr-14">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{approval.incidentId}</span>
          <PriorityBadge priority={approval.priority} />
          <RiskBadge risk={approval.riskLevel} />
        </div>
        <DialogTitle className="text-lg leading-snug">{incident?.title ?? "Incident details unavailable"}</DialogTitle>
        <DialogDescription>{APPROVAL_STATUS_LABEL[approval.status]}</DialogDescription>
      </header>

      <dl className="grid gap-4">
        <ApprovalField label="Proposed action">{approval.proposedAction}</ApprovalField>
        <ApprovalField label="Reason for approval">{approval.reason}</ApprovalField>
        <ApprovalField label="Request time">
          <time dateTime={approval.requestedAt} className="font-mono text-xs">
            {formatDateTime(approval.requestedAt)}
          </time>
        </ApprovalField>
        <ApprovalField label="Decision time">
          {approval.decidedAt ? (
            <time dateTime={approval.decidedAt} className="font-mono text-xs">
              {formatDateTime(approval.decidedAt)}
            </time>
          ) : (
            "Not decided yet"
          )}
        </ApprovalField>
        <ApprovalField label="Execution result">{approval.executionResult ?? "Not executed"}</ApprovalField>
      </dl>

      {incident ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Incident timeline</h3>
          <IncidentTimeline events={incident.timeline} />
        </section>
      ) : null}
    </div>
  );
}
