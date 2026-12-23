"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import {
  ExternalTourManagerRecord,
  NewExternalTourManager,
} from "@/components/portal/record/externalTourManager/ExternalTourManagerRecord";
import { RecordDrawerFrame } from "@/components/portal/record/RecordDrawerFrame";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { rowIds } from "@/components/portal/record/useRecordRow";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { NEW_RECORD_ID, type RecordLink } from "@/lib/portal/recordLink";
import { profileColumns, profileLabel } from "./externalTourManagers/profileColumns";

const KIND = "externalTourManager";
const PROFILE_FILTERS = [
  {
    field: "profiles",
    label: "Profiles",
    options: [
      { label: "Active only", value: "" },
      { label: "Include inactive", value: "all" },
    ],
  },
];
/** The first page the server is asked for. */
const PAGE_SIZE = 30;

function useProfileList() {
  const [shown, setShown] = useState("");
  const includeInactive = shown === "all";
  const page = usePaginatedQuery(
    api.crm.externalTourManagerProfiles.list,
    { includeInactive },
    { initialNumItems: PAGE_SIZE }
  );
  return {
    canLoadMore: page.status === "CanLoadMore" || page.status === "LoadingMore",
    includeInactive,
    isLoadingMore: page.status === "LoadingMore",
    loadMore: () => page.loadMore(PAGE_SIZE),
    rows: page.status === "LoadingFirstPage" ? undefined : page.results,
    setShown,
    shown,
  };
}

function ProfileList({
  canManage,
  list,
}: {
  canManage: boolean;
  list: ReturnType<typeof useProfileList>;
}) {
  const { canLoadMore, includeInactive, isLoadingMore, loadMore, rows, setShown, shown } = list;
  const { current, openRecord } = useRecordDrawer();
  const filter = (_field: string, value: string) => setShown(value);
  const showActive = () => setShown("");
  const add = () => openRecord({ id: NEW_RECORD_ID, kind: KIND });
  return (
    <>
      <h1 className="sr-only">External tour managers</h1>
      <PortalListToolbar
        actions={
          canManage ? (
            <Button onClick={add} type="button" variant="primary">
              Add profile
            </Button>
          ) : null
        }
        dateRange={undefined}
        filterSourceRows={null}
        filtersActive={includeInactive}
        jobCardFilterOptions={undefined}
        listFilterConfig={PROFILE_FILTERS}
        listFilters={{ profiles: shown }}
        onClearAllFilters={showActive}
        resultCount={rows ? rows.length : null}
        resultsPartial={canLoadMore}
        search=""
        searchInput={undefined}
        setDateRange={undefined}
        setJobCardFilter={undefined}
        setListFilterValue={filter}
        showPeriodFilter={false}
        showSearch={false}
        title="External tour managers"
      />
      <SelectableDataTable
        canLoadMore={canLoadMore}
        columns={profileColumns({ canManage, includeInactive })}
        columnsId="external-tour-managers"
        compact
        empty="No external tour-manager profiles yet."
        isLoadingMore={isLoadingMore}
        loadingRows={PAGE_SIZE}
        onLoadMore={loadMore}
        onOpenRow={(profile, options) => openRecord({ id: profile.id, kind: KIND }, options)}
        openRowId={current?.kind === KIND ? current.id : null}
        rowLabel={profileLabel}
        rows={rows}
      />
    </>
  );
}

export default function ExternalTourManagersWorkspace() {
  const access = useQuery(api.crm.externalTourManagerProfiles.getAccess, {});
  const list = useProfileList();
  const renderRecord = ({ id, kind }: RecordLink) => {
    if (kind !== KIND) {
      return null;
    }
    return id === NEW_RECORD_ID ? (
      <NewExternalTourManager canManage={access?.canManage} />
    ) : (
      <ExternalTourManagerRecord id={id} rows={list.rows} />
    );
  };
  return (
    <RecordDrawerFrame allowed listedIds={() => rowIds(list.rows)} renderRecord={renderRecord}>
      <ProfileList canManage={access?.canManage ?? false} list={list} />
    </RecordDrawerFrame>
  );
}
