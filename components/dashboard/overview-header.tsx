import { OverviewSimulationLauncher } from "@/components/simulation/overview-simulation-launcher";
import { SystemStatusIndicator } from "@/components/shared/system-status-indicator";
import { SERVICE_HEALTH } from "@/lib/mock-data";
import { getOverallServiceState } from "@/lib/utils";

export function OverviewHeader() {
  const overallState = getOverallServiceState(SERVICE_HEALTH);

  return (
    <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div className="flex flex-col gap-1">
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-foreground">Good morning, Engineer</h1>
        <p className="text-sm text-muted-foreground">Here is your IT operations overview.</p>
      </div>
      <div className="flex items-center gap-3 self-start md:self-auto">
        <div className="flex items-center gap-3 rounded-md border border-border bg-panel px-3 py-2">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">System status</span>
          <SystemStatusIndicator state={overallState} />
        </div>
        <OverviewSimulationLauncher />
      </div>
    </header>
  );
}
