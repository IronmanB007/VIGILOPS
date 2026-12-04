"use client";

import { useMemo, useState } from "react";
import { History as HistoryIcon } from "lucide-react";
import { HistoryFilters } from "@/components/history/history-filters";
import { HistoryTable } from "@/components/history/history-table";
import { HistoryTimelineDialog } from "@/components/history/history-timeline-dialog";
import { EmptyState } from "@/components/shared/empty-state";
import { PageIntro } from "@/components/shared/page-intro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HISTORICAL_INCIDENTS, NOW_ISO } from "@/lib/mock-data";
import { useVigilops } from "@/lib/vigilops-store";

const ALL = "all";
const DAY_MS = 24 * 60 * 60 * 1000;

export function HistoryWorkspace() {
  const { isReady } = useVigilops();

  const [query, setQuery] = useState("");
  const [priority, setPriority] = useState(ALL);
  const [category, setCategory] = useState(ALL);
  const [resolution, setResolution] = useState(ALL);
  const [dateRangeDays, setDateRangeDays] = useState(ALL);
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);

  const visibleItems = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const cutoff = dateRangeDays === ALL ? null : Date.parse(NOW_ISO) - Number(dateRangeDays) * DAY_MS;

    return HISTORICAL_INCIDENTS.filter((item) => {
      const matchesQuery =
        normalizedQuery === "" ||
        [item.id, item.title, item.assignedTeam, item.category].some((value) =>
          value.toLowerCase().includes(normalizedQuery),
        );
      const matchesDate = cutoff === null || Date.parse(item.resolvedAt) >= cutoff;

      return (
        matchesQuery &&
        matchesDate &&
        (priority === ALL || item.priority === priority) &&
        (category === ALL || item.category === category) &&
        (resolution === ALL || item.resolutionStatus === resolution)
      );
    }).sort((a, b) => b.resolvedAt.localeCompare(a.resolvedAt));
  }, [query, priority, category, resolution, dateRangeDays]);

  if (!isReady) {
    return <HistoryLoading />;
  }

  const hasActiveFilters = query !== "" || priority !== ALL || category !== ALL || resolution !== ALL || dateRangeDays !== ALL;
  const selectedItem = HISTORICAL_INCIDENTS.find((item) => item.id === selectedHistoryId) ?? null;

  function clearFilters() {
    setQuery("");
    setPriority(ALL);
    setCategory(ALL);
    setResolution(ALL);
    setDateRangeDays(ALL);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageIntro description="Search resolved and closed incidents. Open any record to review its historical timeline." />

      <HistoryFilters
        query={query}
        onQueryChange={setQuery}
        priority={priority}
        onPriorityChange={setPriority}
        category={category}
        onCategoryChange={setCategory}
        resolution={resolution}
        onResolutionChange={setResolution}
        dateRangeDays={dateRangeDays}
        onDateRangeChange={setDateRangeDays}
      />

      <Card>
        {visibleItems.length === 0 ? (
          <EmptyState
            icon={HistoryIcon}
            title="No history matches these filters"
            description="Try a different search term or widen the date range."
          >
            {hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </EmptyState>
        ) : (
          <HistoryTable items={visibleItems} onViewTimeline={setSelectedHistoryId} />
        )}
      </Card>

      <HistoryTimelineDialog
        item={selectedItem}
        open={selectedItem !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedHistoryId(null);
        }}
      />
    </div>
  );
}

function HistoryLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading history">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
