"use client";

import { api } from "@convex/_generated/api";
import type { PaginationStatus } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import { ShortText } from "@/components/portal/ShortText";
import { Button } from "@/components/ui/application-button";
import { shortTravelDates } from "@/lib/portal/shortText";
import { useTrackedPaginatedQuery as usePaginatedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import {
  buildTravelBatchModalInitial,
  formatTravelBatchOwnerSummary,
  TRAVEL_BATCH_MODAL,
} from "@/lib/portal/workspaceContract";
import type { PortalJobCardListRow, PortalModalOpener } from "../portalViewTypes";
import { StatusBadge } from "../portalWorkspaceListUi";

type TravelBatch = FunctionReturnType<typeof api.crm.jobCards.listTravelBatches>["page"][number];

function TravelBatchRow({
  batch,
  canManage,
  job,
  openModal,
  today,
}: {
  batch: TravelBatch;
  canManage: boolean;
  job: PortalJobCardListRow;
  openModal: PortalModalOpener;
  today: string;
}) {
  const dates = shortTravelDates(batch.travelStartDate, batch.travelEndDate, today);
  const edit = () => {
    openModal(
      TRAVEL_BATCH_MODAL,
      buildTravelBatchModalInitial({ batch, job: { ...job, id: String(job.id) } })
    );
  };
  return (
    <div className="space-y-0.5 border-brand-border/60 border-b pb-1.5 last:border-0 last:pb-0">
      <div className="font-medium text-brand-dark">{batch.batchReference}</div>
      <div className="text-brand-muted">
        {batch.destination || "—"} · {batch.confirmedPax} pax · {batch.roomCount || 0} rooms
      </div>
      <div className="text-brand-muted">{dates ? <ShortText {...dates} /> : "—"}</div>
      <PortalTooltip content={formatTravelBatchOwnerSummary(batch)}>
        <div className="text-brand-muted">
          {formatTravelBatchOwnerSummary(batch)}
          {batch.tourManagerName ? ` · TM ${batch.tourManagerName}` : ""}
        </div>
      </PortalTooltip>
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <StatusBadge domain="jobCard" status={batch.status} />
        {canManage ? (
          <Button className="portal-small-btn" onClick={edit} type="button">
            Edit
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function travelBatchToggleLabel(expanded: boolean, travelBatchCount: number | undefined) {
  if (expanded) {
    return "Hide series";
  }
  return `View series${travelBatchCount ? ` (${travelBatchCount})` : ""}`;
}

/** The expanded series list with its loading, empty and load-more states. */
function TravelBatchSeries({
  batches,
  canManage,
  job,
  onLoadMore,
  openModal,
  status,
  today,
}: {
  batches: TravelBatch[];
  canManage: boolean;
  job: PortalJobCardListRow;
  onLoadMore: () => void;
  openModal: PortalModalOpener;
  status: PaginationStatus;
  today: string;
}) {
  const loadingFirstPage = status === "LoadingFirstPage";
  return (
    <>
      {loadingFirstPage ? <span className="block text-brand-muted">Loading series…</span> : null}
      {!loadingFirstPage && batches.length === 0 ? (
        <span className="block text-brand-muted">No series</span>
      ) : null}
      {batches.map((batch) => (
        <TravelBatchRow
          batch={batch}
          canManage={canManage}
          job={job}
          key={batch.id}
          openModal={openModal}
          today={today}
        />
      ))}
      {status === "CanLoadMore" ? (
        <Button className="portal-small-btn" onClick={onLoadMore} type="button">
          Load more series
        </Button>
      ) : null}
      {status === "LoadingMore" ? (
        <span className="block text-brand-muted">Loading more…</span>
      ) : null}
    </>
  );
}

export function JobCardTravelBatchesCell({
  job,
  openModal,
  canAdd,
  canManage,
  today,
}: {
  canAdd: boolean;
  canManage: boolean;
  job: PortalJobCardListRow;
  openModal: PortalModalOpener;
  /** The viewer's date, YYYY-MM-DD. */
  today: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const batchPage = usePaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    expanded ? { jobCardId: String(job.id) } : "skip",
    { initialNumItems: 4 }
  );
  const toggleExpanded = () => setExpanded((current) => !current);
  const loadMore = () => batchPage.loadMore(4);
  const addBatch = () => {
    openModal(
      TRAVEL_BATCH_MODAL,
      buildTravelBatchModalInitial({ job: { ...job, id: String(job.id) } })
    );
  };
  return (
    <div className="text-[length:var(--portal-meta-size)]">
      <div className="flex items-center gap-1">
        <Button
          aria-expanded={expanded}
          className="portal-small-btn"
          onClick={toggleExpanded}
          type="button"
        >
          {travelBatchToggleLabel(expanded, job.travelBatchCount)}
        </Button>
        {canAdd ? (
          // A phone card has Add Travel Batch in its More menu, so it lists only the series.
          <Button className="portal-small-btn max-md:hidden!" onClick={addBatch} type="button">
            + Series
          </Button>
        ) : null}
      </div>
      {expanded ? (
        <div className="space-y-1.5 px-2.5 py-1.5 max-md:px-0">
          <TravelBatchSeries
            batches={batchPage.results}
            canManage={canManage}
            job={job}
            onLoadMore={loadMore}
            openModal={openModal}
            status={batchPage.status}
            today={today}
          />
        </div>
      ) : null}
    </div>
  );
}
