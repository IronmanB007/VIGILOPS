import { Card, CardContent } from "@/components/ui/card";
import { AI_CAPABILITIES } from "@/lib/mock-data";

export function AiCapabilitiesPanel() {
  return (
    <section aria-labelledby="ai-capabilities-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="ai-capabilities-heading" className="text-lg font-semibold text-foreground">
          10 AI agent capabilities
        </h2>
        <p className="text-sm text-muted-foreground">Capabilities referenced by the runbook categories above.</p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {AI_CAPABILITIES.map((capability) => (
          <li key={capability.id}>
            <Card className="h-full">
              <CardContent className="flex gap-3 p-4">
                <span className="pt-0.5 font-mono text-xs text-muted-foreground">
                  {String(capability.id).padStart(2, "0")}
                </span>
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">{capability.name}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">{capability.description}</p>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}
