"use client";

import { useEffect, useRef } from "react";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { jobCardActionVisibility } from "@/lib/portal/jobCardActions";
import { getJobCardAttention, missingJobCardOwners } from "@/lib/portal/jobCardListPresentation";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import type { PortalGridAttention } from "@/lib/portal/portalDataGrid";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import type { JobCardsViewProps, PortalJobCardListRow } from "../portalViewTypes";
import { useActiveLocalReferenceDate } from "../usePortalReferenceClock";
import { useRowDecisions } from "../useRowDecisions";
import { JobCardDeletionStatusRegion } from "./JobCardDeletionStatusRegion";
import { jobCardColumns } from "./jobCardList/jobCardColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

/** A closed Job Card waits for nobody. */
function jobCardRowAttention(row: PortalJobCardListRow): PortalGridAttention | undefined {
  const attention = row.status === "Closed" ? undefined : getJobCardAttention(row);
  const ownerColumns = missingJobCardOwners(row).map((owner) => `${owner.toLowerCase()}-owner`);
  return attention && { ...attention, repeats: ownerColumns };
}

function jobCardHref(row: PortalJobCardListRow) {
  return `/portal/job-cards/${String(row.id)}`;
}

export function JobCardsView({
  rows,
  filtersActive = false,
  updateJobStatus,
  openModal,
  access,
  deleteItem,
  removeJobCard,
  jobCardDeletionOperations,
  loading = false,
}: JobCardsViewProps) {
  useEffect(() => {
    if (!loading) {
      reportPortalDestinationReady("/portal/job-cards");
      markPortalNavigationFirstContent("job-cards", rows?.length ? "row" : "empty");
    }
  }, [loading, rows]);
  const list = useRef<HTMLElement>(null);
  const today = useActiveLocalReferenceDate(true);
  const { hold, savingAction } = useRowDecisions();
  const isMoving = (row: PortalJobCardListRow) => savingAction(row.id) === "move";

  return (
    <>
      <JobCardDeletionStatusRegion focusAfter={list} operations={jobCardDeletionOperations} />
      <section
        aria-label="Job Cards list"
        className="rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue"
        ref={list}
        tabIndex={-1}
      >
        <SelectableDataTable<PortalJobCardListRow>
          columns={jobCardColumns({
            deleteItem,
            hold,
            isMoving,
            openModal,
            removeJobCard,
            today,
            updateJobStatus,
            visibility: jobCardActionVisibility(access),
          })}
          columnsId="job-cards"
          compact
          empty="No Job Cards yet."
          filtersActive={filtersActive}
          isSavingRow={(row) => savingAction(row.id) !== undefined}
          loadingRows={LOADING_ROWS}
          rowAttention={jobCardRowAttention}
          rowHref={jobCardHref}
          rows={rows}
        />
      </section>
    </>
  );
}
