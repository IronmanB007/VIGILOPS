import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SERVICE_HEALTH } from "@/lib/mock-data";
import { SERVICE_STATE_META, cn } from "@/lib/utils";

export function ServiceHealthPanel() {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-1">
          <CardTitle>Service health</CardTitle>
          <CardDescription>Uptime over the last 30 days</CardDescription>
        </div>
      </CardHeader>
      <ul className="divide-y divide-border">
        {SERVICE_HEALTH.map((service) => {
          const meta = SERVICE_STATE_META[service.state];
          return (
            <li key={service.name} className="flex items-center justify-between gap-4 px-5 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", meta.dot)} />
                <span className="truncate text-sm font-medium text-foreground">{service.name}</span>
              </div>
              <div className="flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
                <span className="font-mono">{service.uptime}</span>
                <span className="w-14 text-right font-mono">{service.latencyMs} ms</span>
                <span className={cn("w-20 text-right font-medium", meta.text)}>
                  <span className="sr-only">Status: </span>
                  {meta.label}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
