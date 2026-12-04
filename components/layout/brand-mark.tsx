import { Radar } from "lucide-react";

export function BrandMark() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-accent/40 bg-accent/10 text-accent">
      <Radar aria-hidden="true" className="size-4" />
    </span>
  );
}
