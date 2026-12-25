/** Every list filter in the URL by field. */
interface ListFilters {
  [field: string]: string;
}

const LOST_DECISION = "Order Lost";

/** The stage the filters pick on Sales Queries. Lost is kept as its own history, not a stage. */
export function selectedLeadStage(filters: ListFilters) {
  if (filters.leadStage) {
    return filters.leadStage;
  }
  return filters.salesStatus === LOST_DECISION ? "Lost" : "";
}

/** The filters with this one stage picked; an empty stage picks none. */
export function withLeadStage(filters: ListFilters, stage: string): ListFilters {
  const { leadStage: _stage, salesStatus = "", ...rest } = filters;
  if (stage === "Lost") {
    // Lost queries are neither open nor in Contracting, so what asks for those goes.
    const { contractingStatus: _contracting, show: _show, ...kept } = rest;
    return { ...kept, salesStatus: LOST_DECISION };
  }
  return {
    ...rest,
    ...(stage && { leadStage: stage }),
    ...(salesStatus && salesStatus !== LOST_DECISION && { salesStatus }),
  };
}

/** Stage totals describe the unfiltered list, so any filter beside the stage makes them wrong. */
export function hasFiltersBesideStage({
  dateRange,
  listFilters,
  search,
}: {
  dateRange: { from?: string | null; to?: string | null };
  listFilters: ListFilters;
  search: string;
}) {
  const beside = withLeadStage(listFilters, "");
  return Boolean(
    search.trim() ||
      dateRange.from ||
      dateRange.to ||
      Object.values(beside).some(Boolean) ||
      (listFilters.leadStage && listFilters.salesStatus === LOST_DECISION)
  );
}
