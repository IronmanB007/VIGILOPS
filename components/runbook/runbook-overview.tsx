import { FileJson, FileSpreadsheet, type LucideIcon } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EXECUTABLE_MVP_SCENARIOS, getRunbookCategory, RUNBOOK_DESCRIPTION, RUNBOOK_ID, RUNBOOK_TITLE } from "@/lib/mock-data";
import { getRunbookByScenario } from "@/lib/simulation/runbooks";

type RunbookFormat = {
  name: string;
  purpose: string;
  audience: string;
  icon: LucideIcon;
};

const RUNBOOK_FORMATS: RunbookFormat[] = [
  {
    name: "Excel (.xlsx)",
    purpose: "Human-readable master runbook",
    audience: "Engineers maintain and review the 18 categories.",
    icon: FileSpreadsheet,
  },
  {
    name: "JSON (.json)",
    purpose: "Machine-readable backend runbook",
    audience: "The AI agent reads categories, capabilities and approval rules.",
    icon: FileJson,
  },
];

export function RunbookOverview() {
  return (
    <section aria-labelledby="runbook-title" className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <p className="font-mono text-xs font-medium uppercase tracking-wide text-accent">{RUNBOOK_ID}</p>
        <h1 id="runbook-title" className="text-balance text-2xl font-semibold tracking-tight text-foreground">
          {RUNBOOK_TITLE}
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{RUNBOOK_DESCRIPTION}</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {RUNBOOK_FORMATS.map((format) => {
          const Icon = format.icon;
          return (
            <Card key={format.name}>
              <CardContent className="flex items-start gap-4 p-5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-panel-raised text-accent">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-semibold text-foreground">{format.name}</p>
                  <p className="text-sm text-muted-foreground">{format.purpose}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">{format.audience}</p>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        These format cards describe the runbook artifacts. No files are imported or processed in this prototype.
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Executable MVP scenarios (5)</CardTitle>
          <CardDescription>
            Only these five scenarios map to executable remediation runbooks in Version 1 MVP. All 18 UIR-01 categories below remain troubleshooting knowledge procedures.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border p-0">
          {EXECUTABLE_MVP_SCENARIOS.map((scenario) => {
            const category = getRunbookCategory(scenario.runbookCategoryId);
            const runbook = getRunbookByScenario(scenario.scenarioKey);
            return (
              <div key={scenario.scenarioKey} className="grid gap-2 px-6 py-4 md:grid-cols-[12rem_13rem_minmax(0,1fr)] md:items-start md:gap-4">
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-xs text-accent">
                    {runbook.id} · {scenario.scenarioKey}
                  </span>
                  <span className="text-sm font-medium text-foreground">{scenario.title}</span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm text-foreground">{scenario.affectedService}</span>
                  <span className="text-xs text-muted-foreground">
                    UIR-01 Cat {String(scenario.runbookCategoryId).padStart(2, "0")} · {category?.name ?? "General"}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm text-foreground">
                    <span className="font-mono text-xs text-accent">{runbook.actionId}</span> — {scenario.suggestedRemediation}
                  </span>
                  <span className="text-xs text-muted-foreground">{scenario.symptoms}</span>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </section>
  );
}
