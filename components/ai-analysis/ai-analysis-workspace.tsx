"use client";

import { TriangleAlert } from "lucide-react";
import { AiAnalysisSummary } from "@/components/ai-analysis/ai-analysis-summary";
import { DecisionSeparation } from "@/components/ai-analysis/decision-separation";
import { InvestigationPipeline } from "@/components/ai-analysis/investigation-pipeline";
import { EmptyState } from "@/components/shared/empty-state";
import { PageIntro } from "@/components/shared/page-intro";
import { SelectField } from "@/components/shared/select-field";
import { Card, CardContent } from "@/components/ui/card";
import { useVigilops } from "@/lib/vigilops-store";

export function AiAnalysisWorkspace() {
  const { incidents, approvals, selectedIncidentId, selectIncident } = useVigilops();
  const incident = incidents.find((item) => item.id === selectedIncidentId);
  const approval = approvals.find((item) => item.incidentId === selectedIncidentId);

  if (!incident) {
    return (
      <EmptyState
        icon={TriangleAlert}
        title="No incident selected"
        description="Choose an incident to review the AI investigation."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageIntro description="Review how the AI agent investigated an incident. AI output is a recommendation, while human approvals and execution results are recorded separately." />

      <Card>
        <CardContent className="p-4">
          <SelectField
            label="Selected incident"
            value={incident.id}
            onValueChange={selectIncident}
            options={incidents.map((item) => ({ value: item.id, label: `${item.id} · ${item.title}` }))}
          />
        </CardContent>
      </Card>

      <InvestigationPipeline incident={incident} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <AiAnalysisSummary incident={incident} />
        <DecisionSeparation incident={incident} approval={approval} />
      </div>
    </div>
  );
}
