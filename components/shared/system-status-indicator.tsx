import { SERVICE_STATE_META, cn } from "@/lib/utils";
import type { ServiceState } from "@/types";

export function SystemStatusIndicator({ state }: { state: ServiceState }) {
  const meta = SERVICE_STATE_META[state];
  return (
    <span className={cn("inline-flex items-center gap-2 text-sm font-medium", meta.text)}>
      <span aria-hidden="true" className={cn("size-2 rounded-full", meta.dot)} />
      {meta.overallLabel}
    </span>
  );
}
