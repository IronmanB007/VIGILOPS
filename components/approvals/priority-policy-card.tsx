import { PriorityBadge } from "@/components/shared/tags";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PRIORITY_POLICY } from "@/lib/mock-data";

export function PriorityPolicyCard() {
  return (
    <Card className="self-start">
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>Priority policy</CardTitle>
          <CardDescription>When a human must approve before execution</CardDescription>
        </div>
      </CardHeader>
      <ul className="divide-y divide-border">
        {PRIORITY_POLICY.map((rule) => (
          <li key={rule.priority} className="flex flex-col gap-2 px-5 py-4">
            <div className="flex items-center justify-between gap-3">
              <PriorityBadge priority={rule.priority} />
              <span className="text-xs font-medium text-muted-foreground">{rule.mode}</span>
            </div>
            <p className="text-sm leading-relaxed text-foreground">{rule.rule}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
