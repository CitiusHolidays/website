"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { RecordDrawerFrame } from "@/components/portal/record/RecordDrawerFrame";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { NewTrip, TripRecord } from "@/components/portal/record/trip/TripRecord";
import { rowIds } from "@/components/portal/record/useRecordRow";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { NEW_RECORD_ID, type RecordLink } from "@/lib/portal/recordLink";
import { useActiveLocalReferenceDate } from "../workspace/usePortalReferenceClock";
import { TRIP_COLUMNS } from "./schedule/tripColumns";
import { scheduleTrips, type TravelView, tripFilters, tripLabel } from "./schedule/trips";

const KIND = "trip";
const TRAVEL_VIEWS: readonly { label: string; value: TravelView }[] = [
  { label: "Team travel", value: "team" },
  { label: "My trips", value: "mine" },
];
const EMPTY_TEXT = {
  mine: "You have no trips recorded.",
  team: "No current or upcoming team travel.",
} satisfies Record<TravelView, string>;
/** The first page the server is asked for. */
const PAGE_SIZE = 30;

function useTripList() {
  const [view, setView] = useState<TravelView>("team");
  const [when, setWhen] = useState("");
  const referenceDate = useActiveLocalReferenceDate(true);
  const page = usePaginatedQuery(
    view === "mine" ? api.crm.staffTravel.listMine : api.crm.staffTravel.list,
    { referenceDate },
    { initialNumItems: PAGE_SIZE }
  );
  const trips =
    page.status === "LoadingFirstPage" ? undefined : scheduleTrips(page.results, referenceDate);
  const changeView = (next: TravelView) => {
    setView(next);
    setWhen("");
  };
  return {
    canLoadMore: page.status === "CanLoadMore" || page.status === "LoadingMore",
    changeView,
    isLoadingMore: page.status === "LoadingMore",
    loadMore: () => page.loadMore(PAGE_SIZE),
    referenceDate,
    rows: when ? trips?.filter((trip) => trip.group === when) : trips,
    setWhen,
    trips,
    view,
    when,
  };
}

function TripList({ canAdd, list }: { canAdd: boolean; list: ReturnType<typeof useTripList> }) {
  const { canLoadMore, changeView, isLoadingMore, loadMore, rows, setWhen, view, when } = list;
  const { current, openRecord } = useRecordDrawer();
  const filter = (_field: string, value: string) => setWhen(value);
  const clearFilter = () => setWhen("");
  const add = () => openRecord({ id: NEW_RECORD_ID, kind: KIND });
  return (
    <>
      <h1 className="sr-only">Travel schedule</h1>
      <PortalListToolbar
        actions={
          canAdd ? (
            <Button onClick={add} type="button" variant="primary">
              Add travel
            </Button>
          ) : null
        }
        dateRange={undefined}
        filterSourceRows={null}
        filtersActive={when !== ""}
        jobCardFilterOptions={undefined}
        listFilterConfig={tripFilters(view)}
        listFilters={{ when }}
        onClearAllFilters={clearFilter}
        resultCount={rows ? rows.length : null}
        resultsPartial={canLoadMore}
        search=""
        searchInput={undefined}
        setDateRange={undefined}
        setJobCardFilter={undefined}
        setListFilterValue={filter}
        showPeriodFilter={false}
        showSearch={false}
        title="Travel schedule"
      />
      <div className="mb-4">
        <PortalViewToggle
          label="Travel view"
          onChange={changeView}
          options={TRAVEL_VIEWS}
          value={view}
        />
      </div>
      <SelectableDataTable
        canLoadMore={canLoadMore}
        columns={TRIP_COLUMNS}
        columnsId="travel-schedule"
        compact
        empty={EMPTY_TEXT[view]}
        filtersActive={when !== ""}
        isLoadingMore={isLoadingMore}
        loadingRows={PAGE_SIZE}
        onLoadMore={loadMore}
        onOpenRow={(trip, options) => openRecord({ id: trip.id, kind: KIND }, options)}
        openRowId={current?.kind === KIND ? current.id : null}
        rowLabel={tripLabel}
        rows={rows}
      />
    </>
  );
}

export default function StaffTravelWorkspace() {
  const access = useQuery(api.crm.staffTravel.getAccess, {});
  const list = useTripList();
  const renderRecord = ({ id, kind }: RecordLink) => {
    if (kind !== KIND) {
      return null;
    }
    return id === NEW_RECORD_ID ? (
      <NewTrip access={access} />
    ) : (
      <TripRecord id={id} referenceDate={list.referenceDate} trips={list.trips} />
    );
  };
  return (
    <RecordDrawerFrame allowed listedIds={() => rowIds(list.rows)} renderRecord={renderRecord}>
      <TripList canAdd={Boolean(access?.staffId)} list={list} />
    </RecordDrawerFrame>
  );
}
