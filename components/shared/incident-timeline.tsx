import { formatDateTime } from "@/lib/utils";
import type { TimelineEvent } from "@/types";

const ACTOR_TONE: Record<TimelineEvent["actor"], string> = {
  AI: "text-accent",
  Human: "text-primary",
  System: "text-muted-foreground",
};

export function IncidentTimeline({ events }: { events: TimelineEvent[] }) {
  return (
    <ol className="flex flex-col">
      {events.map((event, index) => (
        <li key={event.id} className="relative flex gap-3 pb-5 last:pb-0">
          {index < events.length - 1 ? (
            <span aria-hidden="true" className="absolute left-[6px] top-4 h-full w-px bg-border" />
          ) : null}
          <span aria-hidden="true" className="relative mt-1 size-3.5 shrink-0 rounded-full border-2 border-accent bg-background" />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm text-foreground">{event.label}</p>
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <time dateTime={event.time}>{formatDateTime(event.time)}</time>
              <span aria-hidden="true">·</span>
              <span className={ACTOR_TONE[event.actor]}>{event.actor}</span>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}
