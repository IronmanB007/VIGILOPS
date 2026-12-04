import { Suspense } from "react";
import { IncidentsWorkspace } from "@/components/incidents/incidents-workspace";

export default function IncidentsPage() {
  return (
    <Suspense fallback={null}>
      <IncidentsWorkspace />
    </Suspense>
  );
}
