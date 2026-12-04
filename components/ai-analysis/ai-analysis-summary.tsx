import Link from "next/link";
import { SourceLabel } from "@/components/shared/source-label";
import { PriorityBadge, RiskBadge } from "@/components/shared/tags";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getRunbookCategory, RUNBOOK_ID } from "@/lib/mock-data";
import type { Incident } from "@/types";

type AiAnalysisSummaryProps = { incident: Incident };

export function AiAnalysisSummary({ incident }: AiAnalysisSummaryProps) {
  const { aiAnalysis } = incident;
  const runbookCategory = getRunbookCategory(aiAnalysis.runbookCategoryId);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>AI analysis</CardTitle>
          <CardDescription>Mock analysis for this prototype. No live AI model is connected.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <section className="flex flex-col gap-2">
          <SourceLabel kind="ai" />
          <p className="text-sm leading-relaxed text-foreground">{aiAnalysis.summary}</p>
        </section>

        <dl className="grid gap-3 sm:grid-cols-2">
          <AnalysisField label="Classification">{aiAnalysis.classification}</AnalysisField>
          <AnalysisField label="Priority recommendation">
            <PriorityBadge priority={incident.priority} />
            <span>{aiAnalysis.priorityRecommendation}</span>
          </AnalysisField>
          <AnalysisField label="Probable root cause">{aiAnalysis.probableRootCause}</AnalysisField>
          <AnalysisField label="Recommended runbook">
            <Link
              href="/runbook"
              className="font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {RUNBOOK_ID} · {runbookCategory?.name ?? "General"}
            </Link>
          </AnalysisField>
          <AnalysisField label="Risk assessment">
            <RiskBadge risk={incident.riskLevel} />
            <span>{aiAnalysis.riskAssessment}</span>
          </AnalysisField>
        </dl>

        <section className="flex flex-col gap-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Supporting logs and metrics</h3>
          <ul className="flex flex-col gap-2">
            {aiAnalysis.supportingEvidence.map((item) => (
              <li key={item} className="flex gap-2 text-sm text-foreground">
                <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <pre className="overflow-x-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed text-muted-foreground">
            {incident.logs.join("\n")}
          </pre>
        </section>
      </CardContent>
    </Card>
  );
}

function AnalysisField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-background p-4">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="flex flex-col gap-2 text-sm leading-relaxed text-foreground">{children}</dd>
    </div>
  );
}
