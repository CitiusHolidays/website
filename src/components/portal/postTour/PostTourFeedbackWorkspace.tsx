"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery } from "convex/react";
import { useState } from "react";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { RecordDrawerFrame } from "@/components/portal/record/RecordDrawerFrame";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import {
  LatestFeedbackRecord,
  TourFeedbackRecord,
} from "@/components/portal/record/tourFeedback/TourFeedbackRecord";
import { rowIds } from "@/components/portal/record/useRecordRow";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import type { RecordLink } from "@/lib/portal/recordLink";
import { FEEDBACK_JOB_COLUMNS, type FeedbackJobRow, feedbackJobLabel } from "./feedbackJobColumns";
import { FEEDBACK_KIND, LATEST_FEEDBACK_ID, useFeedbackLocation } from "./useFeedbackLocation";

/** The first page the server is asked for. */
const JOBS_PAGE_SIZE = 30;
const JOB_FILTERS = [
  {
    field: "assigned",
    label: "Job Cards",
    options: [
      { label: "All Job Cards", value: "" },
      { label: "Assigned to you", value: "mine" },
    ],
  },
];

function useJobList() {
  const [assigned, setAssigned] = useState("");
  const page = usePaginatedQuery(
    api.crm.postTourFeedback.listJobs,
    {},
    { initialNumItems: JOBS_PAGE_SIZE }
  );
  const jobs =
    page.status === "LoadingFirstPage"
      ? undefined
      : page.results.map((job): FeedbackJobRow => ({ ...job, id: job.jobCardId }));
  return {
    assigned,
    canLoadMore: page.status === "CanLoadMore" || page.status === "LoadingMore",
    isLoadingMore: page.status === "LoadingMore",
    /** Every one that is loaded, for a record whose row the filter leaves out. */
    jobs,
    loadMore: () => page.loadMore(JOBS_PAGE_SIZE),
    rows: assigned ? jobs?.filter((row) => row.canCompose) : jobs,
    setAssigned,
  };
}

function JobCardList({ list }: { list: ReturnType<typeof useJobList> }) {
  const { assigned, canLoadMore, isLoadingMore, loadMore, rows, setAssigned } = list;
  const { current, openRecord } = useRecordDrawer();
  const filter = (_field: string, value: string) => setAssigned(value);
  const clearFilter = () => setAssigned("");
  const openLatest = () => openRecord({ id: LATEST_FEEDBACK_ID, kind: FEEDBACK_KIND });
  return (
    <>
      <h1 className="sr-only">Post-tour feedback</h1>
      <PortalListToolbar
        actions={
          <Button onClick={openLatest} type="button" variant="outline">
            Latest feedback
          </Button>
        }
        dateRange={undefined}
        filterSourceRows={null}
        filtersActive={assigned !== ""}
        jobCardFilterOptions={undefined}
        listFilterConfig={JOB_FILTERS}
        listFilters={{ assigned }}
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
        title="Post-tour feedback"
      />
      <SelectableDataTable
        canLoadMore={canLoadMore}
        columns={FEEDBACK_JOB_COLUMNS}
        columnsId="post-tour-feedback"
        compact
        empty={
          canLoadMore
            ? "None of the Job Cards loaded so far are open to you. Load more records to keep looking."
            : "No Job Cards are open to you yet."
        }
        filtersActive={assigned !== ""}
        isLoadingMore={isLoadingMore}
        loadingRows={JOBS_PAGE_SIZE}
        onLoadMore={loadMore}
        onOpenRow={(row, options) => openRecord({ id: row.id, kind: FEEDBACK_KIND }, options)}
        openRowId={current?.kind === FEEDBACK_KIND ? current.id : null}
        rowLabel={feedbackJobLabel}
        rows={rows}
      />
    </>
  );
}

/** Every Job Card to choose from. A row opens what was said about its tour in the drawer. */
export default function PostTourFeedbackWorkspace() {
  const { setView, view } = useFeedbackLocation();
  const list = useJobList();
  const renderRecord = ({ id, kind }: RecordLink) => {
    if (kind !== FEEDBACK_KIND) {
      return null;
    }
    return id === LATEST_FEEDBACK_ID ? (
      <LatestFeedbackRecord onChangeView={setView} view={view} />
    ) : (
      <TourFeedbackRecord id={id} jobs={list.jobs} onChangeView={setView} view={view} />
    );
  };
  return (
    <RecordDrawerFrame allowed listedIds={() => rowIds(list.rows)} renderRecord={renderRecord}>
      <JobCardList list={list} />
    </RecordDrawerFrame>
  );
}
