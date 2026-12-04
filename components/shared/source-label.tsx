import { Sparkles, SquareTerminal, UserCheck, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type SourceKind = "ai" | "human" | "execution";

const SOURCE_META: Record<SourceKind, { label: string; icon: LucideIcon; className: string }> = {
  ai: {
    label: "Mock AI recommendation (Demo)",
    icon: Sparkles,
    className: "border-accent/40 bg-accent/10 text-accent",
  },
  human: {
    label: "Human decision",
    icon: UserCheck,
    className: "border-primary/40 bg-primary/15 text-primary",
  },
  execution: {
    label: "Execution result",
    icon: SquareTerminal,
    className: "border-success/40 bg-success/15 text-success",
  },
};

export function SourceLabel({ kind }: { kind: SourceKind }) {
  const { label, icon: Icon, className } = SOURCE_META[kind];
  return (
    <Badge className={cn("uppercase tracking-wide", className)}>
      <Icon aria-hidden="true" />
      {label}
    </Badge>
  );
}
