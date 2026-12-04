import { SearchField } from "@/components/shared/search-field";
import { SelectField } from "@/components/shared/select-field";
import { Card } from "@/components/ui/card";
import { INCIDENT_CATEGORIES, INCIDENT_STATUSES, PRIORITIES } from "@/lib/constants";
import { PRIORITY_META } from "@/lib/utils";

const ALL = "all";

type IncidentFiltersProps = {
  query: string;
  onQueryChange: (value: string) => void;
  priority: string;
  onPriorityChange: (value: string) => void;
  status: string;
  onStatusChange: (value: string) => void;
  category: string;
  onCategoryChange: (value: string) => void;
};

export function IncidentFilters({
  query,
  onQueryChange,
  priority,
  onPriorityChange,
  status,
  onStatusChange,
  category,
  onCategoryChange,
}: IncidentFiltersProps) {
  return (
    <Card className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
      <div className="flex flex-col gap-1.5 sm:col-span-2 xl:col-span-1">
        <span className="text-xs font-medium text-muted-foreground">Search</span>
        <SearchField
          label="Search incidents"
          placeholder="Search by ID, title, service or category"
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
        label="Status"
        value={status}
        onValueChange={onStatusChange}
        options={[{ value: ALL, label: "All statuses" }, ...INCIDENT_STATUSES.map((item) => ({ value: item, label: item }))]}
      />
      <SelectField
        label="Category"
        value={category}
        onValueChange={onCategoryChange}
        options={[{ value: ALL, label: "All categories" }, ...INCIDENT_CATEGORIES.map((item) => ({ value: item, label: item }))]}
      />
    </Card>
  );
}
