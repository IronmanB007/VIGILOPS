import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatTime } from "@/lib/utils";
import type { Incident } from "@/types";

const PIPELINE_STAGES = [
  "Incident Received",
  "AI Investigation",
  "Category Identified",
  "Runbook Selected",
  "Risk Assessment",
] as const;

type InvestigationPipelineProps = { incident: Incident };

export function InvestigationPipeline({ incident }: InvestigationPipelineProps) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>Investigation pipeline</CardTitle>
          <CardDescription>Stages the agent recorded for {incident.id}</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ol className="grid gap-5 md:grid-cols-5">
          {PIPELINE_STAGES.map((stage, index) => {
            const event = incident.timeline[index];
            return (
              <li key={stage} className="flex min-w-0 gap-3 md:flex-col">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-accent/50 bg-accent/10 font-mono text-xs text-accent">
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">{stage}</p>
                  {event ? (
                    <>
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{event.label}</p>
                      <time dateTime={event.time} className="font-mono text-xs text-muted-foreground">
                        {event.actor} · {formatTime(event.time)}
                      </time>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">Not reached</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
