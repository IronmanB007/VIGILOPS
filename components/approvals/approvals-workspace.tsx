"use client";

import { useMemo, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { ApprovalCard } from "@/components/approvals/approval-card";
import { ApprovalDetailDialog } from "@/components/approvals/approval-detail-dialog";
import { PriorityPolicyCard } from "@/components/approvals/priority-policy-card";
import { EmptyState } from "@/components/shared/empty-state";
import { PageIntro } from "@/components/shared/page-intro";
import { Skeleton } from "@/components/ui/skeleton";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import { useVigilops } from "@/lib/vigilops-store";
import type { ApprovalDecision, ApprovalRequest } from "@/types";

const byRequestTimeDescending = (a: ApprovalRequest, b: ApprovalRequest) => b.requestedAt.localeCompare(a.requestedAt);

export function ApprovalsWorkspace() {
  const { isReady, approvals, incidents, decideApproval } = useVigilops();
  const [detailApprovalId, setDetailApprovalId] = useState<string | null>(null);

  const incidentsById = useMemo(() => new Map(incidents.map((incident) => [incident.id, incident])), [incidents]);

  const pendingApprovals = useMemo(
    () => approvals.filter((approval) => approval.status === "pending").sort(byRequestTimeDescending),
    [approvals],
  );
  const decidedApprovals = useMemo(
    () => approvals.filter((approval) => approval.status !== "pending").sort(byRequestTimeDescending),
    [approvals],
  );

  if (!isReady) {
    return <ApprovalsLoading />;
  }

  const detailApproval = approvals.find((approval) => approval.id === detailApprovalId) ?? null;

  function handleDecision(approval: ApprovalRequest, decision: ApprovalDecision) {
    decideApproval(approval.id, decision);

    if (decision === "approve") {
      toast.success(`Approved in mock UI: ${approval.incidentId}`, {
        description: `${approval.proposedAction} (Simulated UI state only — no backend execution occurred.)`,
      });
    } else {
      toast.info(`Rejected in mock UI: ${approval.incidentId}`, {
        description: "Incident marked for manual handling in mock UI state.",
      });
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageIntro description="Review actions the AI agent proposes. Nothing executes until a human approves it, except low-risk P4 actions." />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-8">
          <section aria-labelledby="pending-approvals-heading" className="flex flex-col gap-4">
            <h2 id="pending-approvals-heading" className="text-lg font-semibold text-foreground">
              Pending approval <span className="font-mono text-sm text-muted-foreground">({pendingApprovals.length})</span>
            </h2>
            {pendingApprovals.length === 0 ? (
              <EmptyState
                icon={ClipboardCheck}
                title="No pending approvals"
                description="Approval requests appear here when the policy requires a human decision."
              />
            ) : (
              <div className="flex flex-col gap-4">
                <AnimatePresence initial={false}>
                  {pendingApprovals.map((approval) => (
                    <motion.div
                      key={approval.id}
                      layout
                      exit={{ opacity: 0, scale: 0.98 }}
                      transition={{ duration: MOTION_DURATION.base, ease: MOTION_EASE }}
                    >
                      <ApprovalCard
                        approval={approval}
                        incident={incidentsById.get(approval.incidentId)}
                        onApprove={() => handleDecision(approval, "approve")}
                        onReject={() => handleDecision(approval, "reject")}
                        onViewDetails={() => setDetailApprovalId(approval.id)}
                      />
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </section>

          {decidedApprovals.length > 0 ? (
            <section aria-labelledby="decided-approvals-heading" className="flex flex-col gap-4">
              <h2 id="decided-approvals-heading" className="text-lg font-semibold text-foreground">
                Decided <span className="font-mono text-sm text-muted-foreground">({decidedApprovals.length})</span>
              </h2>
              <div className="flex flex-col gap-4">
                {decidedApprovals.map((approval) => (
                  <motion.div
                    key={approval.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: MOTION_DURATION.base, ease: MOTION_EASE }}
                  >
                    <ApprovalCard
                      approval={approval}
                      incident={incidentsById.get(approval.incidentId)}
                      onViewDetails={() => setDetailApprovalId(approval.id)}
                    />
                  </motion.div>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        <PriorityPolicyCard />
      </div>

      <ApprovalDetailDialog
        approval={detailApproval}
        incident={detailApproval ? incidentsById.get(detailApproval.incidentId) : undefined}
        open={detailApproval !== null}
        onOpenChange={(open) => {
          if (!open) setDetailApprovalId(null);
        }}
      />
    </div>
  );
}

function ApprovalsLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading approvals">
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
