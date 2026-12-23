"use client";

import { PortalSelectFilter } from "@/components/portal/PortalSelectFilter";
import { enrichFilterOptions, filterScopeRows } from "@/lib/portal/listFilters";

const EMPTY_ARRAY = [];
const EMPTY_OBJECT = {};

function ListFilterControl({ def, onChange, options, showLabel, value }) {
  const handleChange = (next) => onChange(def.field, next);
  return (
    <PortalSelectFilter
      label={def.label}
      onChange={handleChange}
      options={options}
      showLabel={showLabel}
      value={value}
    />
  );
}

/**
 * `rows: null` means no list rows are loaded, so the options carry no counts. `showCounts: false`
 * leaves them out where the rows are only part of the list.
 */
export function PortalListFilters({
  config = EMPTY_ARRAY,
  values = EMPTY_OBJECT,
  onChange,
  rows = EMPTY_ARRAY,
  view = "",
  jobCardFilter = "",
  search = "",
  searchKeys = EMPTY_ARRAY,
  showCounts = true,
  showLabels = false,
}) {
  if (!config.length) {
    return null;
  }

  const scopedRows = filterScopeRows(rows, { jobCardFilter, search, searchKeys, view });

  return (
    <div className="contents">
      {config.map((def) => {
        const baseOptions =
          def.options === "fromRows" && def.resolveOptions
            ? def.resolveOptions(scopedRows)
            : def.options || [];
        const options =
          rows === null || !showCounts
            ? baseOptions
            : enrichFilterOptions({
                config,
                field: def.field,
                filterFn: def.filterFn,
                filterValues: values,
                options: baseOptions,
                rows: scopedRows,
              });
        return (
          <ListFilterControl
            def={def}
            key={def.field}
            onChange={onChange}
            options={options}
            showLabel={showLabels}
            value={values[def.field] || ""}
          />
        );
      })}
    </div>
  );
}
