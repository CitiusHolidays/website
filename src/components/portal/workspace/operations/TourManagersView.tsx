"use client";

import {
  CALLING_BOARD_MAX_ASSIGNMENTS,
  CALLING_BOARD_MAX_TRAVELLERS,
} from "@convex/crm/callingBoardPolicy";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import { QueryRowActions } from "@/components/portal/QueryRowActions";
import { useRecordDrawer } from "@/components/portal/record/recordDrawerContext";
import { SelectableDataTable } from "@/components/portal/SelectableDataTable";
import { Button } from "@/components/ui/application-button";
import { CALLING_STATUSES, PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { listAmount } from "@/lib/portal/listAmount";
import {
  buildTourManagersByJobAndBatch,
  getAssignedTourManagerNames,
  travelBatchDisplayLabel,
} from "../portalOperationsHelpers";
import type { PortalTourManagerListRow, TourManagersViewProps } from "../portalViewTypes";
import {
  Badge,
  DeleteButton,
  EditButton,
  Panel,
  StatusBadge,
  StatusOrWait,
} from "../portalWorkspaceListUi";
import { type RowDecide, useRowDecisions } from "../useRowDecisions";
import { CountLine } from "./CountLine";
import { TOUR_MANAGER_COLUMNS, tourManagerFormFields } from "./tourManagerColumns";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

type CallingBoard = NonNullable<TourManagersViewProps["callingBoard"]>;
type CallingBoardRow = CallingBoard["rows"][number];

function TourManagerRowActions({
  deleteItem,
  openModal,
  removeTourManager,
  row,
}: Pick<TourManagersViewProps, "deleteItem" | "openModal" | "removeTourManager"> & {
  row: PortalTourManagerListRow;
}) {
  const edit = () => openModal("tourManager", tourManagerFormFields(row));
  const remove = () => {
    deleteItem(row.name, removeTourManager, { tourManagerId: String(row.id) });
  };
  return (
    <QueryRowActions
      label={row.name}
      overflowActions={[
        <DeleteButton
          className="portal-danger-btn"
          key="delete"
          label={row.name}
          onClick={remove}
          type="button"
        />,
      ]}
      primaryAction={
        <EditButton aria-label={`Edit ${row.name}`} className="portal-small-btn" onClick={edit} />
      }
    />
  );
}

function CallingStatusButton({
  decide,
  row,
  saving,
  status,
  updateCallingStatus,
}: {
  decide: RowDecide;
  row: CallingBoardRow;
  saving: boolean;
  status: (typeof CALLING_STATUSES)[number];
  updateCallingStatus: TourManagersViewProps["updateCallingStatus"];
}) {
  const update = () =>
    decide({
      action: status,
      rowId: row.id,
      save: () => updateCallingStatus({ callingStatus: status, travellerId: String(row.id) }),
      successMessage: `Calling status set to ${status}`,
    });
  return (
    <Button
      className="portal-small-btn md:px-1.5!"
      disabled={saving}
      onClick={update}
      type="button"
    >
      {status}
    </Button>
  );
}

/** Says whom the figures count, and what to do when they had to stop short. */
function figuresCoverage(
  callingBoard: CallingBoard | undefined,
  tourManagers: TourManagersViewProps["rows"]
) {
  const notes = ["These figures cover the travellers of the Tour Managers listed below."];
  if (callingBoard?.everyTourManagerCounted === false) {
    notes.push(
      `Only the first ${CALLING_BOARD_MAX_ASSIGNMENTS} Tour Managers with a Job Card are counted.`
    );
  }
  if (callingBoard?.complete === false) {
    const limit = CALLING_BOARD_MAX_TRAVELLERS.toLocaleString("en-IN");
    notes.push(`Counting stops at ${limit} travellers.`);
  }
  const stoppedShort = notes.length > 1;
  const jobCards = new Set(tourManagers?.flatMap((row) => row.jobCardId ?? []));
  if (stoppedShort && jobCards.size > 1) {
    notes.push("Choose one Job Card to see its own figures.");
  }
  return notes.join(" ");
}

function TravellerFigures({
  callingBoard,
  loadedRowsFiltered,
  tourManagers,
}: {
  callingBoard: CallingBoard | undefined;
  loadedRowsFiltered: boolean;
  tourManagers: TourManagersViewProps["rows"];
}) {
  const { moreToLoad = false } = usePortalFilterActions();
  const exact = callingBoard?.complete && callingBoard.everyTourManagerCounted;
  const figure = (value: number | undefined) =>
    value === undefined ? "—" : `${value.toLocaleString("en-IN")}${exact ? "" : "+"}`;
  const totals = callingBoard?.totals;
  // The page has two lists, so its title carries no amount; this one belongs to the first list.
  const amount = listAmount({ count: tourManagers?.length ?? null, partial: moreToLoad });
  const coverage = figuresCoverage(callingBoard, tourManagers);
  return (
    <CountLine
      action={
        <p className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          Tour Managers: {amount ?? "—"}
        </p>
      }
      counts={[
        { label: "Total Pax", value: figure(totals?.total) },
        { label: "Onboarded", value: figure(totals?.onboarded) },
        { label: "Docs Pending", value: figure(totals?.docsPending) },
      ]}
      label="Traveller figures"
      note={
        moreToLoad && loadedRowsFiltered
          ? `${coverage} Search and dates cover only the Tour Managers loaded so far. The rest load from the end of the list.`
          : coverage
      }
      steady
    />
  );
}

function tourManagerRowLabel(row: PortalTourManagerListRow) {
  return row.name;
}

export function TourManagersView({
  rows,
  filtersActive = false,
  loadedRowsFiltered = false,
  callingBoard,
  assignments,
  openModal,
  has,
  canAssign,
  deleteItem,
  deleteSelected,
  removeTourManager,
  removeManyTourManagers,
  updateCallingStatus,
}: TourManagersViewProps) {
  const { current, openRecord } = useRecordDrawer();
  const { decide, savingAction } = useRowDecisions();
  const isSaving = (row: CallingBoardRow) => savingAction(row.id) !== undefined;
  const assignedTourManagersByJobAndBatch = buildTourManagersByJobAndBatch(assignments);
  const handleBulkDelete = async (ids: string[]) => {
    await deleteSelected(ids.length, "tour manager", removeManyTourManagers, () => ({
      tourManagerIds: ids,
    }));
    return true;
  };

  return (
    <div className="space-y-4">
      <TravellerFigures
        callingBoard={callingBoard}
        loadedRowsFiltered={loadedRowsFiltered}
        tourManagers={rows}
      />
      <SelectableDataTable<PortalTourManagerListRow>
        columns={[
          ...TOUR_MANAGER_COLUMNS,
          {
            id: "action",
            kind: "action",
            label: "Action",
            render: (row) =>
              canAssign && (
                <TourManagerRowActions
                  deleteItem={deleteItem}
                  openModal={openModal}
                  removeTourManager={removeTourManager}
                  row={row}
                />
              ),
          },
        ]}
        columnsId="tour-managers"
        compact
        empty="No Tour Managers yet."
        entityLabel="tour manager"
        filtersActive={filtersActive}
        loadingRows={LOADING_ROWS}
        onBulkDelete={canAssign ? handleBulkDelete : undefined}
        onOpenRow={(row, options) =>
          openRecord({ id: String(row.id), kind: "tourManager" }, options)
        }
        openRowId={current?.kind === "tourManager" ? current.id : null}
        rowLabel={tourManagerRowLabel}
        rows={rows}
        selectable={canAssign}
      />
      {/* The board stands under the list, so it waits until the list has its length. */}
      {rows ? (
        <Panel title="Calling status board">
          <SelectableDataTable
            canLoadMore={callingBoard?.canLoadMore}
            columns={[
              {
                cellClassName: "font-medium",
                id: "guest",
                kind: "identity",
                label: "Guest",
                // Two lines fit the row, so a long name is read whole beside the call buttons.
                render: (row: CallingBoardRow) => (
                  <span className="line-clamp-2 leading-[1.125rem]" title={row.fullName}>
                    {row.fullName}
                  </span>
                ),
                width: 128,
              },
              { id: "job", label: "Job Card", render: (row: CallingBoardRow) => row.jobCode },
              {
                headerClassName: "md:whitespace-normal leading-4",
                id: "travel-batch",
                label: "Travel in Series",
                render: (row: CallingBoardRow) => travelBatchDisplayLabel(row),
                width: 72,
              },
              {
                id: "tour-manager",
                label: "Tour Manager",
                render: (row: CallingBoardRow) =>
                  getAssignedTourManagerNames(row, assignedTourManagersByJobAndBatch),
                width: 124,
              },
              {
                id: "hub",
                label: "Hub",
                render: (row: CallingBoardRow) => row.travelHub || "-",
              },
              { id: "type", label: "Type", render: (row: CallingBoardRow) => row.guestType },
              {
                id: "cancellation",
                label: "Cancellation",
                render: (row: CallingBoardRow) =>
                  row.cancellation || row.lastMinuteDrop ? (
                    <Badge label="Flagged" tone="red" />
                  ) : (
                    "-"
                  ),
              },
              {
                id: "calling",
                label: "Calling",
                render: (row: CallingBoardRow) => (
                  <StatusOrWait waiting={isSaving(row) ? "Saving…" : undefined}>
                    <StatusBadge domain="calling" status={row.callingStatus} />
                  </StatusOrWait>
                ),
              },
              {
                id: "action",
                kind: "action",
                label: "Action",
                render: (row: CallingBoardRow) =>
                  has(P.MANAGE_TOUR_MANAGERS) && (
                    <div className="flex max-md:flex-wrap max-md:gap-2">
                      {CALLING_STATUSES.map((status) => (
                        <CallingStatusButton
                          decide={decide}
                          key={status}
                          row={row}
                          saving={isSaving(row)}
                          status={status}
                          updateCallingStatus={updateCallingStatus}
                        />
                      ))}
                    </div>
                  ),
              },
            ]}
            compact
            empty="No travellers to call yet."
            isLoadingMore={callingBoard?.isLoadingMore}
            isSavingRow={isSaving}
            onLoadMore={callingBoard?.loadMore}
            rows={callingBoard?.rows}
          />
        </Panel>
      ) : null}
    </div>
  );
}
