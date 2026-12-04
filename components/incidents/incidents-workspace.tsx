"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { IncidentDetailSheet } from "@/components/incidents/incident-detail-sheet";
import { IncidentFilters } from "@/components/incidents/incident-filters";
import { IncidentsTable } from "@/components/incidents/incidents-table";
import { EmptyState } from "@/components/shared/empty-state";
import { PageIntro } from "@/components/shared/page-intro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useVigilops } from "@/lib/vigilops-store";

const ALL = "all";

export function IncidentsWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { incidents, selectedIncidentId, selectIncident } = useVigilops();

  const [query, setQuery] = useState(() => searchParams.get("q") ?? "");
  const [priority, setPriority] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [isDetailOpen, setIsDetailOpen] = useState(false);

  const openIncidentParam = searchParams.get("open");

  useEffect(() => {
    if (!openIncidentParam) return;
    if (selectedIncidentId === openIncidentParam) return;
    const exists = incidents.some((incident) => incident.id === openIncidentParam);
    if (exists) {
      selectIncident(openIncidentParam);
    }
  }, [openIncidentParam, selectedIncidentId, incidents, selectIncident]);

  const visibleIncidents = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return incidents
      .filter((incident) => {
        const matchesQuery =
          normalizedQuery === "" ||
          [incident.id, incident.scenarioKey, incident.title, incident.service, incident.category].some((value) =>
            value.toLowerCase().includes(normalizedQuery),
          );
        return (
          matchesQuery &&
          (priority === ALL || incident.priority === priority) &&
          (status === ALL || incident.status === status) &&
          (category === ALL || incident.category === category)
        );
      })
      .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  }, [incidents, query, priority, status, category]);

  const hasActiveFilters = query !== "" || priority !== ALL || status !== ALL || category !== ALL;
  const selectedIncident = incidents.find((incident) => incident.id === selectedIncidentId) ?? null;
  const sheetOpen =
    selectedIncident !== null &&
    (isDetailOpen || (openIncidentParam !== null && selectedIncident.id === openIncidentParam));

  function openIncidentDetails(incidentId: string) {
    selectIncident(incidentId);
    setIsDetailOpen(true);
  }

  function handleDetailOpenChange(nextOpen: boolean) {
    setIsDetailOpen(nextOpen);
    if (!nextOpen && openIncidentParam) {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("open");
      const qs = nextParams.toString();
      router.replace(qs ? `/incidents?${qs}` : "/incidents");
    }
  }

  function clearFilters() {
    setQuery("");
    setPriority(ALL);
    setStatus(ALL);
    setCategory(ALL);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageIntro description="Search, filter and triage every detected incident. Open an incident to review its evidence, AI summary, runbook, risk and timeline." />

      <IncidentFilters
        query={query}
        onQueryChange={setQuery}
        priority={priority}
        onPriorityChange={setPriority}
        status={status}
        onStatusChange={setStatus}
        category={category}
        onCategoryChange={setCategory}
      />

      <Card>
        {visibleIncidents.length === 0 ? (
          <EmptyState
            icon={TriangleAlert}
            title="No incidents match these filters"
            description="Try a different search term or clear the filters."
          >
            {hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </EmptyState>
        ) : (
          <IncidentsTable incidents={visibleIncidents} onViewDetails={openIncidentDetails} />
        )}
      </Card>

      <IncidentDetailSheet
        incident={selectedIncident}
        open={sheetOpen}
        onOpenChange={handleDetailOpenChange}
      />
    </div>
  );
}
