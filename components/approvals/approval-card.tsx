import { ApprovalField } from "@/components/approvals/approval-field";
import { PriorityBadge, RiskBadge } from "@/components/shared/tags";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { APPROVAL_STATUS_LABEL } from "@/lib/constants";
import { cn, formatDateTime } from "@/lib/utils";
import type { ApprovalRequest, Incident } from "@/types";

type ApprovalCardProps = {
  approval: ApprovalRequest;
  incident: Incident | undefined;
  onApprove?: () => void;
  onReject?: () => void;
  onViewDetails: () => void;
};

export function ApprovalCard({ approval, incident, onApprove, onReject, onViewDetails }: ApprovalCardProps) {
  const isPending = approval.status === "pending";
  const statusTone = isPending ? "text-p3" : approval.status === "rejected" ? "text-p2" : "text-success";

  return (
    <Card>
      <CardContent className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">{approval.incidentId}</span>
              <PriorityBadge priority={approval.priority} />
              <RiskBadge risk={approval.riskLevel} />
            </div>
            <h3 className="text-sm font-semibold text-foreground">
              {incident?.title ?? "Incident details unavailable"}
            </h3>
          </div>
          <span className={cn("text-xs font-medium", statusTone)}>{APPROVAL_STATUS_LABEL[approval.status]}</span>
        </div>

        <dl className="grid gap-4 sm:grid-cols-2">
          <ApprovalField label="Proposed action">{approval.proposedAction}</ApprovalField>
          <ApprovalField label="Reason for approval">{approval.reason}</ApprovalField>
          <ApprovalField label="Request time">
            <time dateTime={approval.requestedAt} className="font-mono text-xs">
              {formatDateTime(approval.requestedAt)}
            </time>
          </ApprovalField>
        </dl>

        <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {isPending ? "Execution is blocked until a human approves." : (approval.executionResult ?? "No execution recorded.")}
          </p>
          <div className="flex flex-wrap gap-2">
            {isPending ? (
              <>
                <Button size="sm" onClick={onApprove}>
                  Approve
                </Button>
                <Button size="sm" variant="outline" onClick={onReject}>
                  Reject
                </Button>
              </>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={onViewDetails}
              aria-label={`View details for ${approval.incidentId} approval`}
            >
              View details
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
