import { Badge } from "@/components/ui/badge";
import { PRIORITY_META, RISK_TONE, STATUS_TONE, cn } from "@/lib/utils";
import type { IncidentStatus, Priority, RiskLevel } from "@/types";

export function PriorityBadge({ priority, className }: { priority: Priority; className?: string }) {
  return <Badge className={cn("font-mono", PRIORITY_META[priority].badge, className)}>{PRIORITY_META[priority].label}</Badge>;
}

export function StatusBadge({ status }: { status: IncidentStatus }) {
  return <span className={cn("whitespace-nowrap text-xs font-medium", STATUS_TONE[status])}>{status}</span>;
}

export function RiskBadge({ risk }: { risk: RiskLevel }) {
  return <Badge className={RISK_TONE[risk]}>{risk} risk</Badge>;
}
