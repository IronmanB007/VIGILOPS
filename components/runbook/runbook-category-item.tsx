"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { getExecutableScenario } from "@/lib/mock-data";
import { MOTION_DURATION, MOTION_EASE } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { RunbookCategory } from "@/types";

type RunbookCategoryItemProps = {
  category: RunbookCategory;
  isExpanded: boolean;
  onToggle: (categoryId: number) => void;
};

export function RunbookCategoryItem({ category, isExpanded, onToggle }: RunbookCategoryItemProps) {
  const buttonId = `runbook-category-${category.id}-button`;
  const panelId = `runbook-category-${category.id}-panel`;
  const shouldReduceMotion = useReducedMotion();

  return (
    <li>
      <Card className="overflow-hidden">
        <h3>
          <button
            id={buttonId}
            type="button"
            aria-expanded={isExpanded}
            aria-controls={panelId}
            onClick={() => onToggle(category.id)}
            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-panel-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="font-mono text-xs text-muted-foreground">{String(category.id).padStart(2, "0")}</span>
              <span className="text-sm font-medium text-foreground">{category.name}</span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn("size-4 shrink-0 text-muted-foreground transition-transform", isExpanded && "rotate-180")}
            />
          </button>
        </h3>

        <AnimatePresence initial={false}>
          {isExpanded ? (
            <motion.div
              key="panel"
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : MOTION_DURATION.slow, ease: MOTION_EASE }}
              className="overflow-hidden border-t border-border"
            >
              <div className="grid gap-5 px-5 py-5 md:grid-cols-2">
                <RunbookField label="Description" className="md:col-span-2">
                  {category.description}
                </RunbookField>
                {category.mappedScenarios?.length ? (
                  <RunbookField label="Mapped MVP executable scenario" className="md:col-span-2">
                    <ul className="flex flex-col gap-1.5">
                      {category.mappedScenarios.map((scenarioKey) => {
                        const scenario = getExecutableScenario(scenarioKey);
                        if (!scenario) return null;
                        return (
                          <li key={scenarioKey} className="text-sm text-foreground">
                            <span className="font-mono text-xs text-accent">{scenario.scenarioKey}</span> · {scenario.title} ({scenario.affectedService}) — {scenario.suggestedRemediation}
                          </li>
                        );
                      })}
                    </ul>
                  </RunbookField>
                ) : null}
                <RunbookField label="Detection method">{category.detectionMethod}</RunbookField>
                <RunbookField label="Investigation procedure">{category.investigationProcedure}</RunbookField>
                <RunbookField label="Relevant AI capability">{category.aiCapability}</RunbookField>
                <RunbookField label="Priority considerations">{category.priorityConsiderations}</RunbookField>
                <RunbookField label="Approval requirements">{category.approvalRequirements}</RunbookField>
                <RunbookField label="Verification steps" className="md:col-span-2">
                  <ol className="flex list-decimal flex-col gap-1.5 pl-5 marker:text-muted-foreground">
                    {category.verificationSteps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </RunbookField>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </Card>
    </li>
  );
}

function RunbookField({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="text-sm leading-relaxed text-foreground">{children}</div>
    </div>
  );
}
