import { SearchField } from "@/components/shared/search-field";
import { SelectField } from "@/components/shared/select-field";
import { Card } from "@/components/ui/card";
import { INCIDENT_CATEGORIES, PRIORITIES, RESOLUTION_STATUSES } from "@/lib/constants";
import { PRIORITY_META } from "@/lib/utils";

const ALL = "all";

const DATE_RANGE_OPTIONS = [
  { value: ALL, label: "All dates" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

type HistoryFiltersProps = {
  query: string;
  onQueryChange: (value: string) => void;
  priority: string;
  onPriorityChange: (value: string) => void;
  category: string;
  onCategoryChange: (value: string) => void;
  resolution: string;
  onResolutionChange: (value: string) => void;
  dateRangeDays: string;
  onDateRangeChange: (value: string) => void;
};

export function HistoryFilters({
  query,
  onQueryChange,
  priority,
  onPriorityChange,
  category,
  onCategoryChange,
  resolution,
  onResolutionChange,
  dateRangeDays,
  onDateRangeChange,
}: HistoryFiltersProps) {
  return (
    <Card className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
      <div className="flex flex-col gap-1.5 sm:col-span-2 xl:col-span-1">
        <span className="text-xs font-medium text-muted-foreground">Search</span>
        <SearchField
          label="Search history"
          placeholder="Search by ID, name, team or category"
          value={query}
          onValueChange={onQueryChange}
        />
      </div>
      <SelectField
        label="Priority"
        value={priority}
        onValueChange={onPriorityChange}
        options={[
          { value: ALL, label: "All priorities" },
          ...PRIORITIES.map((item) => ({ value: item, label: PRIORITY_META[item].label })),
        ]}
      />
      <SelectField
        label="Category"
        value={category}
        onValueChange={onCategoryChange}
        options={[{ value: ALL, label: "All categories" }, ...INCIDENT_CATEGORIES.map((item) => ({ value: item, label: item }))]}
      />
      <SelectField
        label="Resolution status"
        value={resolution}
        onValueChange={onResolutionChange}
        options={[{ value: ALL, label: "All statuses" }, ...RESOLUTION_STATUSES.map((item) => ({ value: item, label: item }))]}
      />
      <SelectField label="Date" value={dateRangeDays} onValueChange={onDateRangeChange} options={DATE_RANGE_OPTIONS} />
    </Card>
  );
}
