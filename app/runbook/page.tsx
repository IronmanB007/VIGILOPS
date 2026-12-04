import { AiCapabilitiesPanel } from "@/components/runbook/ai-capabilities-panel";
import { RunbookCategories } from "@/components/runbook/runbook-categories";
import { RunbookOverview } from "@/components/runbook/runbook-overview";

export default function RunbookPage() {
  return (
    <div className="flex flex-col gap-10">
      <RunbookOverview />
      <RunbookCategories />
      <AiCapabilitiesPanel />
    </div>
  );
}
