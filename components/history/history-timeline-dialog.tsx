import { IncidentTimeline } from "@/components/shared/incident-timeline";
import { PriorityBadge } from "@/components/shared/tags";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { formatDateTime, formatDuration } from "@/lib/utils";
import type { HistoricalIncident } from "@/types";

type HistoryTimelineDialogProps = {
  item: HistoricalIncident | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function HistoryTimelineDialog({ item, open, onOpenChange }: HistoryTimelineDialogProps) {
  return (
    <Dialog open={open && item !== null} onOpenChange={onOpenChange}>
      <DialogContent side="right" className="overflow-y-auto">
        {item ? <HistoryTimelineBody item={item} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function HistoryTimelineBody({ item }: { item: HistoricalIncident }) {
  return (
    <div className="flex flex-col gap-6 p-6 pr-14">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{item.id}</span>
          <PriorityBadge priority={item.priority} />
        </div>
        <DialogTitle className="text-lg leading-snug">{item.title}</DialogTitle>
        <DialogDescription>
          {item.resolutionStatus} · {item.assignedTeam} · Resolved {formatDateTime(item.resolvedAt)} · Took{" "}
          {formatDuration(item.resolutionMinutes)}
        </DialogDescription>
      </header>

      <section className="flex flex-col gap-2">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Historical timeline</h3>
        <IncidentTimeline events={item.timeline} />
      </section>
    </div>
  );
}
