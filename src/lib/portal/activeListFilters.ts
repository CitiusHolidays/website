import { formatDisplayDate } from "@/lib/formatDate";

interface FilterOption {
  label: string;
  value: string;
}

export interface ListFilterDefinition {
  /** Set when another control on the page owns this filter, so the filter menu leaves it out. */
  control?: string;
  field: string;
  label: string;
  options?: FilterOption[] | string;
}

interface ActiveListFilter {
  /** Clears this one filter through the page's own setter. */
  clear: () => void;
  id: string;
  label: string;
  /** False when another control owns it, so the Filters button does not count it. */
  menu: boolean;
}

interface ActiveListFiltersInput {
  config: readonly ListFilterDefinition[];
  dateRange?: { from?: string | null; to?: string | null };
  dateRangeSubject?: string;
  jobCardLabel?: string;
  setDateRange?: (range: { from: null; to: null }) => void;
  setJobCardFilter?: (jobCardId: string) => void;
  setListFilterValue?: (field: string, value: string) => void;
  values: Record<string, string>;
}

function rangeLabel(from: string, to: string, subject: string) {
  const [start, end] = [from, to].map((day) => day && formatDisplayDate(day));
  if (start && end) {
    return `${subject}${start} – ${end}`;
  }
  return start ? `${subject}From ${start}` : `${subject}To ${end}`;
}

function optionLabel({ options }: ListFilterDefinition, value: string) {
  return Array.isArray(options)
    ? (options.find((option) => option.value === value)?.label ?? value)
    : value;
}

/** Every filter that is on, in the order of the filter menu. The search text shows in its field. */
export function activeListFilters({
  config,
  dateRange = {},
  dateRangeSubject = "",
  jobCardLabel = "",
  setDateRange,
  setJobCardFilter,
  setListFilterValue,
  values,
}: ActiveListFiltersInput): ActiveListFilter[] {
  const active: ActiveListFilter[] = [];
  if (dateRange.from || dateRange.to) {
    active.push({
      clear: () => setDateRange?.({ from: null, to: null }),
      id: "dates",
      label: rangeLabel(
        dateRange.from ?? "",
        dateRange.to ?? "",
        dateRangeSubject && `${dateRangeSubject} `
      ),
      menu: true,
    });
  }
  if (jobCardLabel) {
    active.push({
      clear: () => setJobCardFilter?.(""),
      id: "job-card",
      label: `Job Card: ${jobCardLabel}`,
      menu: true,
    });
  }
  for (const definition of config) {
    const { control, field, label } = definition;
    const value = values[field];
    if (value) {
      active.push({
        clear: () => setListFilterValue?.(field, ""),
        id: field,
        label: `${label}: ${optionLabel(definition, value)}`,
        menu: !control,
      });
    }
  }
  return active;
}
