import { Activity, ClipboardCheck, Search, SquareTerminal, Sparkles, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AGENT_ACTIVITY } from "@/lib/mock-data";
import { formatTime } from "@/lib/utils";
import type { AgentActivityKind } from "@/types";

const ACTIVITY_ICON: Record<AgentActivityKind, LucideIcon> = {
  detection: Activity,
  analysis: Search,
  recommendation: Sparkles,
  approval: ClipboardCheck,
  execution: SquareTerminal,
};

export function AgentActivityFeed() {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>AI agent activity</CardTitle>
          <CardDescription>Detections, analysis and actions by the agent</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-4">
          {AGENT_ACTIVITY.map((entry) => {
            const Icon = ACTIVITY_ICON[entry.kind];
            return (
              <li key={entry.id} className="flex gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-panel-raised text-accent">
                  <Icon aria-hidden="true" className="size-3.5" />
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="text-sm text-foreground">{entry.message}</p>
                  <time dateTime={entry.time} className="font-mono text-xs text-muted-foreground">
                    {formatTime(entry.time)}
                  </time>
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
