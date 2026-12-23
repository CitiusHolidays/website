"use client";

import { api } from "@convex/_generated/api";
import { useEffect, useState } from "react";
import { ListLoadingPanel } from "@/components/portal/ListDetailLoadingPanel";
import { PortalFilterActionsProvider } from "@/components/portal/PortalFilterActions";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { InboundIntentRecord } from "@/components/portal/record/inboundIntent/InboundIntentRecord";
import { RecordDrawerFrame } from "@/components/portal/record/RecordDrawerFrame";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { rowIds } from "@/components/portal/record/useRecordRow";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import type { RecordLink } from "@/lib/portal/recordLink";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { useTrackedPaginatedQuery as usePaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { INBOUND_LEAD_COLUMNS, inboundLeadLabel } from "./inboundLeads/inboundLeadColumns";
import { INBOUND_FILTERS, type InboundLeadFilters } from "./inboundLeads/inboundLeadPresentation";
import { useRowsDuringSearch, viewerScope } from "./useRowsDuringSearch";

type ViewerAccess = Parameters<typeof viewerScope>[0];

const KIND = "inboundIntent";
const NO_FILTERS: InboundLeadFilters = { source: "", status: "" };
/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

function useInboundLeadFilters() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [searchInput] = useState(() => createPortalSearchInput(""));
  useEffect(() => {
    searchInput.connect(setSearch);
    return searchInput.stop;
  }, [searchInput]);
  const setFilter = (field: string, value: string) =>
    setFilters((current) => ({ ...current, [field]: value }));
  const clearFilters = () => {
    setFilters(NO_FILTERS);
    setSearch("");
    searchInput.reset("");
  };
  return {
    clearFilters,
    filters,
    filtersActive: Boolean(filters.status || filters.source || search.trim()),
    search,
    searchInput,
    setFilter,
  };
}

function useInboundLeadsList(shouldFetch: boolean, access: ViewerAccess) {
  const filterState = useInboundLeadFilters();
  const { filters, search } = filterState;
  const page = usePaginatedQuery(
    api.crm.inboundQueryIntents.list,
    shouldFetch
      ? {
          search: search.trim() || undefined,
          source: filters.source || undefined,
          status: filters.status || "pending",
        }
      : "skip",
    { initialNumItems: 50 }
  );
  // Until the first page arrives the list is unknown, not empty.
  const loadedRows =
    page.status === "LoadingFirstPage"
      ? undefined
      : page.results.map((lead) => ({ ...lead, id: lead._id }));
  const { rows, updating } = useRowsDuringSearch({
    request: { filters, search },
    rows: loadedRows,
    scope: shouldFetch ? JSON.stringify(viewerScope(access)) : null,
  });
  return {
    ...filterState,
    canLoadMore: page.status === "CanLoadMore" || page.status === "LoadingMore",
    isLoadingMore: page.status === "LoadingMore",
    loadedRows,
    loadMore: () => page.loadMore(50),
    rows,
    updating,
  };
}

function InboundLeadsList({ list }: { list: ReturnType<typeof useInboundLeadsList> }) {
  const {
    canLoadMore,
    clearFilters,
    filters,
    filtersActive,
    isLoadingMore,
    loadMore,
    rows,
    searchInput,
    setFilter,
    updating,
  } = list;
  const { current, openRecord } = useRecordDrawer();
  return (
    <PortalFilterActionsProvider
      clearAllFilters={clearFilters}
      moreToLoad={canLoadMore}
      rowsUpdating={updating}
    >
      <PortalListToolbar
        actions={undefined}
        dateRange={undefined}
        filterSourceRows={null}
        filtersActive={filtersActive}
        jobCardFilterOptions={undefined}
        listFilterConfig={INBOUND_FILTERS}
        listFilters={filters}
        onClearAllFilters={clearFilters}
        resultCount={rows ? rows.length : null}
        resultsPartial={canLoadMore}
        resultsUpdating={updating}
        search={undefined}
        searchInput={searchInput}
        searchLabel="Search inbound leads"
        setDateRange={undefined}
        setJobCardFilter={undefined}
        setListFilterValue={setFilter}
        showPeriodFilter={false}
        title="Inbound Leads"
        view="inbound-leads"
      />
      <SelectableDataTable
        canLoadMore={canLoadMore}
        columns={INBOUND_LEAD_COLUMNS}
        columnsId="inbound-leads"
        compact
        empty="No pending inbound leads yet."
        filtersActive={filtersActive}
        isLoadingMore={isLoadingMore}
        loadingRows={LOADING_ROWS}
        onLoadMore={loadMore}
        onOpenRow={(lead, options) => openRecord({ id: lead.id, kind: KIND }, options)}
        openRowId={current?.kind === KIND ? current.id : null}
        rowLabel={inboundLeadLabel}
        rows={rows}
      />
    </PortalFilterActionsProvider>
  );
}

export function InboundLeadsView({
  access,
  allowed,
  canFetch,
  covered = false,
}: {
  access: ViewerAccess;
  allowed: boolean;
  canFetch: boolean;
  /** Another window lies over the page. */
  covered?: boolean;
}) {
  const shouldFetch = allowed && canFetch;
  const list = useInboundLeadsList(shouldFetch, access);
  const renderRecord = ({ id, kind }: RecordLink) =>
    kind === KIND ? <InboundIntentRecord id={id} rows={list.loadedRows} /> : null;
  // Signing in to the data service is part of loading, not an empty page.
  return (
    <RecordDrawerFrame
      allowed={shouldFetch}
      covered={covered}
      listedIds={() => rowIds(list.rows)}
      renderRecord={renderRecord}
    >
      {shouldFetch ? (
        <InboundLeadsList list={list} />
      ) : (
        <ListLoadingPanel columnCount={4} title="Inbound Leads" />
      )}
    </RecordDrawerFrame>
  );
}
