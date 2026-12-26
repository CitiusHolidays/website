"use client";

import { X } from "lucide-react";
import type { activeListFilters } from "@/lib/portal/activeListFilters";

type ActiveFilters = ReturnType<typeof activeListFilters>;

/** Which chips fit the one toolbar row; the Filters button still counts those that do not. */
const SHOWN_FROM = ["flex", "hidden xl:flex", "hidden 2xl:flex"];

/** What was chosen matters most: where the row is short the filter's own name is only spoken. */
function ChipLabel({ label }: { label: string }) {
  const valueAt = label.indexOf(": ") + 1;
  return (
    <span className="truncate">
      <span className="@max-3xl:sr-only">{label.slice(0, valueAt)}</span>
      {label.slice(valueAt)}
    </span>
  );
}

/** One removable chip per active filter, from tablet width up. A long one is cut, never the row. */
export function PortalFilterChips({
  filters,
  onRemoved,
}: {
  filters: ActiveFilters;
  /** Called after a chip has gone, so focus can move to a control that is still there. */
  onRemoved: () => void;
}) {
  if (filters.length === 0) {
    return null;
  }
  return (
    <ul aria-label="Active filters" className="hidden min-w-0 items-center gap-1.5 md:flex">
      {filters.slice(0, SHOWN_FROM.length).map((filter, index) => (
        <li className={`min-w-0 ${SHOWN_FROM[index]}`} key={filter.id}>
          <button
            aria-label={`Remove filter ${filter.label}`}
            className="portal-filter-chip min-w-0"
            onClick={() => {
              filter.clear();
              onRemoved();
            }}
            type="button"
          >
            <ChipLabel label={filter.label} />
            <X aria-hidden className="shrink-0" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
