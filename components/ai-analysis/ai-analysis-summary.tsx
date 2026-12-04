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
          <CardDescription>Mock / demo AI output — Gemini integration is not connected yet.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <section className="flex flex-col gap-2">
          <SourceLabel kind="ai" />
          <p className="text-sm leading-relaxed text-foreground">{aiAnalysis.summary}</p>
        </section>

        <dl className="divide-y divide-border border-y border-border">
          <AnalysisPoint label="Scenario">
            <span className="font-mono text-xs text-accent">{incident.scenarioKey}</span>
          </AnalysisPoint>
          <AnalysisPoint label="Analysis status">{aiAnalysis.analysisStatus}</AnalysisPoint>
          <AnalysisPoint label="Confidence">{aiAnalysis.confidenceLevel}</AnalysisPoint>
          <AnalysisPoint label="Classification">{aiAnalysis.classification}</AnalysisPoint>
          <AnalysisPoint label="Priority">
            <span className="flex flex-wrap items-center gap-2">
              <PriorityBadge priority={incident.priority} />
              <span>{aiAnalysis.priorityRecommendation}</span>
            </span>
          </AnalysisPoint>
          <AnalysisPoint label="Root cause">{aiAnalysis.probableRootCause}</AnalysisPoint>
          <AnalysisPoint label="Runbook">
            <Link
              href="/runbook"
              className="font-medium text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {RUNBOOK_ID} · {runbookCategory?.name ?? "General"}
            </Link>
          </AnalysisPoint>
          <AnalysisPoint label="Suggested remediation">{aiAnalysis.suggestedNextAction}</AnalysisPoint>
          <AnalysisPoint label="Risk">
            <span className="flex flex-wrap items-center gap-2">
              <RiskBadge risk={incident.riskLevel} />
              <span>{aiAnalysis.riskAssessment}</span>
            </span>
          </AnalysisPoint>
        </dl>

        <div className="flex flex-col gap-2 pt-1">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Evidence</h3>
          <ul className="flex flex-col gap-1.5">
            {aiAnalysis.supportingEvidence.map((item) => (
              <li key={item} className="flex gap-2 text-sm text-foreground">
                <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}

function AnalysisPoint({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 py-3 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-start sm:gap-4">
      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-sm leading-relaxed text-foreground">{children}</dd>
    </div>
  );
}
