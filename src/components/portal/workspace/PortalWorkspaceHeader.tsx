"use client";

import { canViewPassengerKinds } from "@convex/crm/passengerKindPolicy";
import { Download, MoreHorizontal, Plus, Upload } from "lucide-react";
import type { ComponentProps, ReactElement } from "react";
import { useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import PortalListToolbar from "@/components/portal/PortalListToolbar";
import { PipelineListHead } from "@/components/portal/pipeline/PipelineListHead";
import type { PipelineMode } from "@/components/portal/pipeline/pipelineModel";
import type { QueryListArgs } from "@/components/portal/pipeline/useColumnPages";
import { usePortalFilterActions } from "@/components/portal/portalFilterActionsState";
import {
  jobCardFilterOptions,
  withSelectedJobCard,
} from "@/components/portal/workspace/portalOperationsHelpers";
import { Button } from "@/components/ui/application-button";
import type { JsonObject } from "@/lib/jsonValue";
import type { ListFilterDefinition } from "@/lib/portal/activeListFilters";
import { PORTAL_PERMISSIONS } from "@/lib/portal/constants";
import { viewHasPeriodFilter } from "@/lib/portal/listFilterConfig";
import { canAssignTourManagers, canHeadAssignQueryTeams } from "@/lib/portal/permissions";
import type { PortalDialogId } from "@/lib/portal/portalDialogs";
import {
  type PortalRouteDefinition,
  resolvePortalRoutePagination,
} from "@/lib/portal/portalRouteManifest";
import type { PortalSearchInput } from "@/lib/portal/searchInput";
import { hasOwnKey } from "../../../lib/runtimeValues";
import type {
  PortalAccessSlice,
  PortalPaginationSlice,
  PortalPermissionChecker,
  PortalRoomCountSummary,
} from "./portalViewTypes";
import { QueriesListHead } from "./stageBar/QueriesListHead";

const P = PORTAL_PERMISSIONS;

function WorkspaceErrorBanner({ message }: { message: string }) {
  return (
    <>
      <div aria-atomic="true" aria-live="assertive" className="sr-only" role="alert">
        {message}
      </div>
      {message ? (
        <div
          aria-hidden="true"
          className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700 text-sm"
        >
          {message}
        </div>
      ) : null}
    </>
  );
}

export interface PortalWorkspaceHeaderSlice {
  access?: PortalAccessSlice;
  allowed?: boolean;
  calendarOpen?: boolean;
  canFetch?: boolean;
  clearAllFilters: () => void;
  dateRange: { from?: string | null; to?: string | null };
  error: string;
  filtersActive: boolean;
  has: PortalPermissionChecker;
  jobCardFilter: string;
  jobCards?: Array<{ clientName?: string; id: string; jobCode: string }>;
  listFilterConfig: ListFilterDefinition[];
  listFilters: Record<string, string>;
  meta: PortalRouteDefinition;
  modal: string | null;
  openModal: (modal: PortalDialogId, initial?: JsonObject) => void;
  pagination: Record<string, PortalPaginationSlice>;
  periodFiltered: {
    approvals: unknown[];
    expenses: unknown[];
    invoices: unknown[];
    jobCards: unknown[];
    leaves: unknown[];
    pnrs: unknown[];
    proposals: unknown[];
    queries: unknown[];
    seats: unknown[];
    tickets: unknown[];
    tourManagers: unknown[];
    travellers: Array<{ hotelAllocation?: string; roomType?: string }>;
    visas: unknown[];
  };
  /** The list's filters for the board's columns; null while they may not be asked for yet. */
  pipelineFilters?: QueryListArgs | null;
  /** Which pipeline the board shows. */
  pipelineMode?: PipelineMode;
  roomCountSummary?: PortalRoomCountSummary;
  rowsUpdating: boolean;
  search: string;
  searchInput: PortalSearchInput;
  searchPreparing: boolean;
  setDateRangeWithUrl: (value: { from: string | null; to: string | null }) => void;
  setJobCardFilterWithUrl: (value: string) => void;
  setLeadStage: (stage: string) => void;
  setListFilterValue: (key: string, value: string) => void;
  showJobCardFilter: boolean;
  team: unknown[];
  view: string;
  viewResultCount: number | null;
}

function HeaderMoreMenu({
  actions,
  label,
}: {
  actions: { icon: ReactElement; label: string; onClick: () => void }[];
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const renderTrigger = (props: ComponentProps<typeof Button>) => (
    <Button {...props} className="portal-small-btn bg-white" type="button">
      <MoreHorizontal aria-hidden size={16} />
      <span className="sr-only sm:not-sr-only">More</span>
    </Button>
  );
  if (actions.length === 0) {
    return null;
  }
  return (
    <PortalActionMenu
      align="right"
      aria-label={label}
      onOpenChange={setOpen}
      open={open}
      trigger={renderTrigger}
    >
      {actions.map((action) => (
        <HeaderMenuAction action={action} key={action.label} />
      ))}
    </PortalActionMenu>
  );
}

/** One line of the menu. The menu hands it `itemProps`, which carry the arrow keys and close it on a click. */
function HeaderMenuAction({
  action,
  ...itemProps
}: {
  action: { icon: ReactElement; label: string; onClick: () => void };
} & ComponentProps<typeof Button>) {
  const handleClick: ComponentProps<typeof Button>["onClick"] = (event) => {
    itemProps.onClick?.(event);
    action.onClick();
  };
  return (
    <Button
      {...itemProps}
      className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-brand-dark text-sm hover:bg-brand-light data-[highlighted]:bg-brand-light"
      onClick={handleClick}
      type="button"
    >
      {action.icon}
      {action.label}
    </Button>
  );
}

function ModalActionButton({
  label,
  modal,
  openModal,
}: {
  label: string;
  modal: PortalDialogId;
  openModal: (modal: PortalDialogId, initial?: JsonObject) => void;
}) {
  const handleClick = () => openModal(modal);
  return (
    <Button className="portal-primary-btn" onClick={handleClick} type="button">
      <Plus aria-hidden size={16} />
      {label}
    </Button>
  );
}

const PASSPORT_LIST_ACTIONS = {
  exportLabel: "Export Passport",
  exportModal: "passportExport",
  importLabel: "Import Passport",
  importModal: "passportImport",
} as const;

/** Sheets of the passport list that are only exported, each for exactly the staff the server lets make it. */
const PASSPORT_EXPORT_ONLY_SHEETS = [
  { exportKind: "insurance", exportLabel: "Export Insurance", exportModal: "insuranceExport" },
  {
    exportKind: "exceptions",
    exportLabel: "Export Passport Exceptions",
    exportModal: "passportExceptionsExport",
  },
] as const;

const HEADER_BULK_ACTIONS = {
  flights: {
    exportLabel: "Export Flights",
    exportModal: "flightExport",
    importLabel: "Import Flights",
    importModal: "flightImport",
    menuLabel: "Flights list actions",
    primaryLabel: "Add PNR",
    primaryModal: "pnr",
  },
  hotels: {
    exportLabel: "Export Rooming",
    exportModal: "roomingExport",
    importLabel: "Import Rooming",
    importModal: "roomingImport",
    menuLabel: "Hotels and rooming actions",
    primaryLabel: "Add Hotel",
    primaryModal: "hotel",
  },
  ticketing: {
    exportLabel: "Export Passengers",
    exportModal: "passengerExport",
    importLabel: "Import Passengers",
    importModal: "passengerImport",
    menuLabel: "Ticketing list actions",
    primaryLabel: "Issue Ticket",
    primaryModal: "ticket",
  },
  travellers: {
    exportLabel: "Export Traveller Master",
    exportModal: "travellerExport",
    importLabel: "Import Traveller Master",
    importModal: "travellerImport",
    menuLabel: "Traveller list actions",
    primaryLabel: "Add Traveller",
    primaryModal: "traveller",
  },
  visa: {
    exportLabel: "Export Visa",
    exportModal: "visaExport",
    importLabel: "Import Visa",
    importModal: "visaImport",
    menuLabel: "Visa list actions",
    primaryLabel: "Create Visa Record",
    primaryModal: "visa_create",
  },
} as const;

type HeaderBulkActionKind = keyof typeof HEADER_BULK_ACTIONS;

function bulkActionKind(view: string, has: PortalPermissionChecker): HeaderBulkActionKind | null {
  if (view === "travellers" && has(P.MANAGE_TRAVELLERS)) {
    return "travellers";
  }
  if ((view === "ticketing" || view === "flights") && has(P.MANAGE_TICKETING)) {
    return view;
  }
  if (view === "hotels" && has(P.MANAGE_OPERATIONS)) {
    return "hotels";
  }
  if (view === "visa" && has(P.MANAGE_VISA)) {
    return "visa";
  }
  return null;
}

type OpenModal = (modal: PortalDialogId, initial?: JsonObject) => void;

interface ExportEntry {
  exportLabel: string;
  exportModal: PortalDialogId;
}

function exportAction({ exportLabel, exportModal }: ExportEntry, openModal: OpenModal) {
  return {
    icon: <Download size={16} />,
    label: exportLabel,
    onClick: () => openModal(exportModal),
  };
}

function exportAndImportActions(
  entry: ExportEntry & { importLabel: string; importModal: PortalDialogId },
  openModal: OpenModal
) {
  return [
    exportAction(entry, openModal),
    {
      icon: <Upload size={16} />,
      label: entry.importLabel,
      onClick: () => openModal(entry.importModal),
    },
  ];
}

/** The passport list creates nothing, so it has the menu alone, and none for staff who may use no line of it. */
function PassportListActions({
  access,
  has,
  openModal,
}: {
  access: PortalAccessSlice;
  has: PortalPermissionChecker;
  openModal: OpenModal;
}) {
  const actions = [
    ...(has(P.MANAGE_VISA) ? exportAndImportActions(PASSPORT_LIST_ACTIONS, openModal) : []),
    ...PASSPORT_EXPORT_ONLY_SHEETS.filter(({ exportKind }) =>
      canViewPassengerKinds(access, [exportKind])
    ).map((sheet) => exportAction(sheet, openModal)),
  ];
  return <HeaderMoreMenu actions={actions} label="Passport list actions" />;
}

function HeaderBulkActions({
  kind,
  openModal,
}: {
  kind: HeaderBulkActionKind;
  openModal: OpenModal;
}) {
  const config = HEADER_BULK_ACTIONS[kind];
  return (
    <div className="flex shrink-0 flex-nowrap items-center gap-2">
      <HeaderMoreMenu
        actions={exportAndImportActions(config, openModal)}
        label={config.menuLabel}
      />
      <ModalActionButton
        label={config.primaryLabel}
        modal={config.primaryModal}
        openModal={openModal}
      />
    </div>
  );
}

function primaryHeaderAction(
  view: string,
  has: PortalPermissionChecker,
  access: PortalAccessSlice
): false | [PortalDialogId, string] {
  const actions = {
    contracting: canHeadAssignQueryTeams(access) ? ["assignQueryTeams", "Assign teams"] : false,
    "employees-on-leave":
      has(P.REQUEST_LEAVE) || has(P.MANAGE_LEAVE)
        ? ["leave_create", has(P.MANAGE_LEAVE) ? "Record Leave" : "Request Leave"]
        : false,
    expenses: has(P.CREATE_EXPENSES) ? ["expense", "Add Expense"] : false,
    pipeline: has(P.MANAGE_QUERIES) ? ["query", "New Query"] : false,
    proposals: has(P.MANAGE_PROPOSALS) ? ["proposal", "New Proposal"] : false,
    queries: has(P.MANAGE_QUERIES) ? ["query", "New Query"] : false,
    "seat-allocation": has(P.MANAGE_TICKETING) ? ["seat", "Add seat"] : false,
    settings: has(P.MANAGE_STAFF) ? ["staff", "Add Staff"] : false,
    tickets: has(P.MANAGE_TICKETING) ? ["ticket", "Issue Ticket"] : false,
    "tour-managers": canAssignTourManagers(access) ? ["tourManager", "Add Tour Manager"] : false,
  } satisfies Record<string, false | [PortalDialogId, string]>;
  return hasOwnKey(actions, view) ? actions[view] : false;
}

function HeaderActions({
  view,
  openModal,
  has,
  access,
}: {
  access: PortalAccessSlice;
  has: PortalPermissionChecker;
  openModal: (modal: PortalDialogId, initial?: JsonObject) => void;
  view: string;
}) {
  if (view === "passport") {
    return <PassportListActions access={access} has={has} openModal={openModal} />;
  }
  const bulkKind = bulkActionKind(view, has);
  if (bulkKind) {
    return <HeaderBulkActions kind={bulkKind} openModal={openModal} />;
  }
  const action = primaryHeaderAction(view, has, access);
  if (!action) {
    return null;
  }
  return <ModalActionButton label={action[1]} modal={action[0]} openModal={openModal} />;
}

/**
 * Inbound leads own their status, source and search controls so the review and conversion panel stay
 * together. Home, Event Photo Booth and Office check-in likewise own their head.
 */
const VIEWS_WITH_OWN_HEAD = new Set([
  "dashboard",
  "inbound-leads",
  "event-photo-booth",
  "office-check-in",
]);

/** The rows the filter menu counts its options from. */
function filterSourceRowsFor({
  periodFiltered,
  team,
  view,
}: PortalWorkspaceHeaderSlice): unknown[] | undefined {
  const rowsByView = {
    approvals: periodFiltered.approvals,
    "employees-on-leave": periodFiltered.leaves,
    expenses: periodFiltered.expenses,
    finance: periodFiltered.invoices,
    flights: periodFiltered.pnrs,
    hotels: periodFiltered.travellers.filter((row) => row.roomType || row.hotelAllocation),
    "job-cards": periodFiltered.jobCards,
    passport: periodFiltered.travellers,
    proposals: periodFiltered.proposals,
    "seat-allocation": periodFiltered.seats,
    team,
    tickets: periodFiltered.tickets,
    "tour-managers": periodFiltered.tourManagers,
    travellers: periodFiltered.travellers,
    visa: periodFiltered.visas,
  } satisfies Record<string, unknown[] | undefined>;
  return hasOwnKey(rowsByView, view) ? rowsByView[view] : periodFiltered.queries;
}

function resultProps(workspace: PortalWorkspaceHeaderSlice) {
  if (workspace.calendarOpen) {
    // Result and filter counts describe loaded list rows. The travel calendar loads none.
    return { dateRangeSubject: "Created", filterSourceRows: null, resultCount: null };
  }
  const pagination = resolvePortalRoutePagination(workspace.view, workspace.pagination);
  return {
    filterSourceRows: filterSourceRowsFor(workspace),
    resultCount: workspace.viewResultCount,
    resultsPartial: Boolean(pagination?.canLoadMore || pagination?.isLoadingMore),
    resultsUpdating: workspace.rowsUpdating,
    resultsWholeList: pagination?.wholeList,
  };
}

function toolbarProps(workspace: PortalWorkspaceHeaderSlice) {
  const { view } = workspace;
  return {
    ...resultProps(workspace),
    actions: (
      <HeaderActions
        access={workspace.access ?? {}}
        has={workspace.has}
        openModal={workspace.openModal}
        view={view}
      />
    ),
    dateRange: workspace.dateRange,
    filtersActive: workspace.filtersActive,
    jobCardFilter: workspace.jobCardFilter,
    jobCardFilterOptions,
    // `?jc=` may name a Job Card beyond the loaded page. Hotels' own summary knows its code.
    jobCards: withSelectedJobCard(
      workspace.jobCards,
      workspace.jobCardFilter,
      workspace.roomCountSummary?.jobBreakdown
    ),
    listFilterConfig: workspace.listFilterConfig,
    listFilters: workspace.listFilters,
    onClearAllFilters: workspace.clearAllFilters,
    search: workspace.search,
    searchInput: workspace.searchInput,
    setDateRange: workspace.setDateRangeWithUrl,
    setJobCardFilter: workspace.setJobCardFilterWithUrl,
    setListFilterValue: workspace.setListFilterValue,
    showJobCardFilter: workspace.showJobCardFilter,
    showPeriodFilter: viewHasPeriodFilter(view),
    // These two show totals; only their dates can narrow them.
    showSearch: view !== "ticketing" && view !== "reports",
    title: workspace.meta.title,
    view,
  };
}

export type PortalListToolbarProps = ReturnType<typeof toolbarProps>;

// Notifications reads the same for every role. The activity log for Admin and Directors owns its
// search, dates, type filter and paging inside its section.
function ActivityHead({ meta }: { meta: PortalRouteDefinition }) {
  return (
    <h2 className="portal-page-title mb-6 font-heading font-semibold text-brand-dark">
      {meta.title}
    </h2>
  );
}

function ViewHead(head: {
  toolbar: PortalListToolbarProps;
  workspace: PortalWorkspaceHeaderSlice;
}) {
  switch (head.workspace.view) {
    case "pipeline":
      return <PipelineListHead {...head} />;
    case "queries":
      return <QueriesListHead {...head} />;
    default:
      return <PortalListToolbar {...head.toolbar} />;
  }
}

function ListHead({ workspace }: { workspace: PortalWorkspaceHeaderSlice }) {
  const toolbar = toolbarProps(workspace);
  return (
    <>
      <ViewHead toolbar={toolbar} workspace={workspace} />
      {workspace.searchPreparing ? (
        <div
          className="mb-4 rounded-md border border-portal-attention-line bg-portal-attention-soft px-3 py-2 text-portal-attention text-sm"
          role="status"
        >
          Search is not ready yet. Check back shortly. What you typed is kept.
        </div>
      ) : null}
    </>
  );
}

export function PortalWorkspaceHeader({ workspace }: { workspace: PortalWorkspaceHeaderSlice }) {
  if (workspace.view === "activity") {
    return (
      <>
        <ActivityHead meta={workspace.meta} />
        <WorkspaceErrorBanner message={workspace.error} />
      </>
    );
  }
  return (
    <>
      {VIEWS_WITH_OWN_HEAD.has(workspace.view) ? null : <ListHead workspace={workspace} />}
      <WorkspaceErrorBanner message={workspace.modal ? "" : workspace.error} />
    </>
  );
}

/**
 * Loads more on a page whose content is not one main table; a main table pages for itself.
 * `countInTitle` keeps the loaded amount for screen readers only: the title already shows it.
 */
export function WorkspacePagination({
  countInTitle = false,
  pagination,
}: {
  countInTitle?: boolean;
  pagination?: PortalPaginationSlice;
}) {
  const { tablesPaging = 0 } = usePortalFilterActions();
  if (
    tablesPaging > 0 ||
    !(pagination && (pagination.loadedCount || pagination.canLoadMore || pagination.isLoadingMore))
  ) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
      <span
        aria-live="polite"
        className={countInTitle ? "sr-only" : "text-brand-muted text-xs"}
        role="status"
      >
        {pagination.loadedCount ?? 0} authorized records loaded
        {pagination.canLoadMore ? "; more are available." : "; all available records are loaded."}
      </span>
      {pagination.canLoadMore || pagination.isLoadingMore ? (
        <Button
          aria-busy={pagination.isLoadingMore || undefined}
          className="portal-small-btn bg-white"
          disabled={pagination.isLoadingMore}
          onClick={pagination.loadMore}
          type="button"
        >
          {pagination.isLoadingMore ? "Loading more…" : "Load more records"}
        </Button>
      ) : null}
    </div>
  );
}
