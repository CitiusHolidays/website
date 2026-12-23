"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import type { PortalGridAttention } from "@/lib/portal/portalDataGrid";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import { getQueryAttentionLabel, queryAttentionColumns } from "@/lib/portal/queryListPresentation";
import { PortalPartLoading } from "./portalAdminHelpers";
import type { PortalQueryListRow, QueriesViewProps } from "./portalViewTypes";
import { QueryHistoryControls } from "./QueryHistoryControls";
import { queryColumns } from "./queryList/queryColumns";
import { useActiveLocalReferenceDate } from "./usePortalReferenceClock";

// Downloaded when the calendar opens. It reads the viewer's own day, which the server cannot know.
const QueryTravelCalendar = dynamic(
  () => import("./queryCalendar/QueryTravelCalendar").then((module) => module.QueryTravelCalendar),
  { loading: () => <PortalPartLoading />, ssr: false }
);

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

/** A lost query waits for nobody; the lost list says why in its own column. */
function queryRowAttention(row: PortalQueryListRow): PortalGridAttention | undefined {
  const label = row.leadStage === "Lost" ? null : getQueryAttentionLabel(row);
  return label ? { label, repeats: queryAttentionColumns(label), tone: "warning" } : undefined;
}

export function QueriesView({
  access,
  calendar = null,
  createdRange,
  deleteItem,
  filtersActive = false,
  getFinalizedPdfUrl,
  getQueryAttachmentUrl,
  has,
  historyScope = "active",
  loading = false,
  openModal,
  removeQuery,
  rows,
  submitToContracting,
}: QueriesViewProps) {
  // The calendar reports its own first content.
  const listReady = !(loading || calendar);
  useEffect(() => {
    if (listReady) {
      reportPortalDestinationReady("/portal/queries");
      markPortalNavigationFirstContent("queries", rows?.length ? "row" : "empty");
    }
  }, [listReady, rows]);
  const today = useActiveLocalReferenceDate(!calendar);
  const { current, openRecord } = useRecordDrawer();
  const lost = historyScope === "lost";

  return (
    <>
      {lost ? (
        <div className="mb-3">
          <QueryHistoryControls scope="lost" />
        </div>
      ) : null}
      {calendar ? (
        <QueryTravelCalendar
          calendar={calendar}
          createdRange={createdRange}
          filtersActive={filtersActive}
          historyScope={historyScope}
        />
      ) : (
        <SelectableDataTable<PortalQueryListRow>
          columns={queryColumns({
            access,
            deleteItem,
            getFinalizedPdfUrl,
            getQueryAttachmentUrl,
            has,
            lost,
            openModal,
            removeQuery,
            submitToContracting,
            today,
          })}
          columnsId={lost ? "queries-lost" : "queries"}
          compact
          empty={lost ? "No lost queries." : "No active queries yet."}
          filtersActive={filtersActive}
          loadingRows={LOADING_ROWS}
          onOpenRow={(row, options) => openRecord({ id: String(row.id), kind: "query" }, options)}
          openRowId={current?.kind === "query" ? current.id : null}
          rowAttention={queryRowAttention}
          rows={rows}
        />
      )}
    </>
  );
}
