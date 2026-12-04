"use client";

import { CircleCheck, ClipboardCheck, ShieldAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { useVigilops } from "@/lib/vigilops-store";
import { cn } from "@/lib/utils";

type SummaryCardData = {
  label: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  tone: string;
  isAlert?: boolean;
};

export function SummaryCards() {
  const { incidents, approvals } = useVigilops();
  const criticalCount = incidents.filter((incident) => incident.priority === "P1").length;

  const cards: SummaryCardData[] = [
    {
      label: "Total incidents",
      value: incidents.length,
      hint: "Detected in the last 24 hours",
      icon: TriangleAlert,
      tone: "border-border bg-panel-raised text-muted-foreground",
    },
    {
      label: "Critical (P1)",
      value: criticalCount,
      hint: "Human-led remediation",
      icon: ShieldAlert,
      tone: "border-p1/40 bg-p1/15 text-p1",
      isAlert: criticalCount > 0,
    },
    {
      label: "Awaiting approval",
      value: approvals.filter((approval) => approval.status === "pending").length,
      hint: "Blocked until a human approves",
      icon: ClipboardCheck,
      tone: "border-p3/40 bg-p3/15 text-p3",
    },
    {
      label: "Resolved incidents",
      value: incidents.filter((incident) => incident.status === "Resolved").length,
      hint: "Including auto-approved low-risk actions",
      icon: CircleCheck,
      tone: "border-success/40 bg-success/15 text-success",
    },
  ];

  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <Card key={card.label} data-metric-card="">
            <CardContent className="flex items-start justify-between gap-4 p-5">
              <div className="flex min-w-0 flex-col gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{card.label}</p>
                <p className="font-mono text-3xl font-semibold text-foreground">{card.value}</p>
                <p className="text-xs text-muted-foreground">{card.hint}</p>
              </div>
              <span
                data-p1-alert={card.isAlert ? "" : undefined}
                className={cn("flex size-9 shrink-0 items-center justify-center rounded-md border", card.tone)}
              >
                <Icon aria-hidden="true" className="size-4" />
              </span>
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
