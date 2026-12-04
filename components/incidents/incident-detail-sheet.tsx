import Link from "next/link";
import { IncidentTimeline } from "@/components/shared/incident-timeline";
import { SourceLabel } from "@/components/shared/source-label";
import { PriorityBadge, RiskBadge, StatusBadge } from "@/components/shared/tags";
import { DialogContent, DialogDescription, DialogTitle, Dialog } from "@/components/ui/dialog";
import { getRunbookCategory, RUNBOOK_ID } from "@/lib/mock-data";
import { formatDateTime } from "@/lib/utils";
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
  const runbookCategory = getRunbookCategory(incident.aiAnalysis.runbookCategoryId);

  return (
    <div className="flex flex-col gap-6 p-6 pr-14">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{incident.id}</span>
          <PriorityBadge priority={incident.priority} />
          <RiskBadge risk={incident.riskLevel} />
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

      <DetailSection title="AI summary">
        <SourceLabel kind="ai" />
        <p className="text-sm leading-relaxed text-foreground">{incident.aiAnalysis.summary}</p>
      </DetailSection>

      <DetailSection title="Suggested runbook">
        <p className="text-sm text-foreground">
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
