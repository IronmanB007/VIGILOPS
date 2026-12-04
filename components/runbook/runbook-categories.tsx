"use client";

import { useMemo, useState } from "react";
import { BookOpen } from "lucide-react";
import { RunbookCategoryItem } from "@/components/runbook/runbook-category-item";
import { EmptyState } from "@/components/shared/empty-state";
import { SearchField } from "@/components/shared/search-field";
import { RUNBOOK_CATEGORIES } from "@/lib/mock-data";

export function RunbookCategories() {
  const [query, setQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<number>>(() => new Set());

  const visibleCategories = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    if (normalizedQuery === "") return RUNBOOK_CATEGORIES;

    return RUNBOOK_CATEGORIES.filter((category) =>
      [category.name, category.description, category.detectionMethod, category.aiCapability].some((value) =>
        value.toLowerCase().includes(normalizedQuery),
      ),
    );
  }, [query]);

  function toggleCategory(categoryId: number) {
    setExpandedIds((previous) => {
      const next = new Set(previous);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
      return next;
    });
  }

  return (
    <section aria-labelledby="runbook-categories-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-col gap-1">
          <h2 id="runbook-categories-heading" className="text-lg font-semibold text-foreground">
            18 troubleshooting categories
          </h2>
          <p className="text-sm text-muted-foreground">
            Expand a category to see its procedure, AI capability, approval rules and verification steps.
          </p>
        </div>
        <div className="w-full md:w-80">
          <SearchField
            label="Search runbook categories"
            placeholder="Search categories"
            value={query}
            onValueChange={setQuery}
          />
        </div>
      </div>

      {visibleCategories.length === 0 ? (
        <EmptyState icon={BookOpen} title="No matching categories" description="Try a different search term." />
      ) : (
        <ul className="flex flex-col gap-3">
          {visibleCategories.map((category) => (
            <RunbookCategoryItem
              key={category.id}
              category={category}
              isExpanded={expandedIds.has(category.id)}
              onToggle={toggleCategory}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
