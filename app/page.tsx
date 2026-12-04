import { AgentActivityFeed } from "@/components/dashboard/agent-activity-feed";
import { LatestIncidentsTable } from "@/components/dashboard/latest-incidents-table";
import { OverviewHeader } from "@/components/dashboard/overview-header";
import { ServiceHealthPanel } from "@/components/dashboard/service-health-panel";
import { SummaryCards } from "@/components/dashboard/summary-cards";

export default function OverviewPage() {
  return (
    <div className="flex flex-col gap-6">
      <OverviewHeader />
      <SummaryCards />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <LatestIncidentsTable />
        <div className="flex flex-col gap-6">
          <ServiceHealthPanel />
          <AgentActivityFeed />
        </div>
      </div>
    </div>
  );
}
