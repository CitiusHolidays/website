"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import { PortalPageMessage } from "@/components/portal/PortalPageMessage";
import { boardStage } from "@/components/portal/pipeline/boardStage";
import type { PipelineMode } from "@/components/portal/pipeline/pipelineModel";
import type { PortalWorkspaceImplementationState } from "@/components/portal/usePortalWorkspaceState";
import { buttonVariants } from "@/components/ui/application-button-variants";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import {
  canAssignTourManagers,
  canHeadAssignQueryTeams,
  canScanPassportNamesInWorkspace,
  canViewPassportScansInWorkspace,
} from "@/lib/portal/permissions";
import { getHistoryEntryKey } from "@/lib/portal/portalHistoryEntry";
import {
  getPortalRouteAccessibilityMetadata,
  getPortalRouteDefinition,
  resolvePortalRoutePagination,
} from "@/lib/portal/portalRouteManifest";
import { queryHistoryScopeForView } from "@/lib/portal/queryHistory";
import { queryViewHrefs } from "@/lib/portal/queryViews";
import { LoadingPanel } from "./portalAdminHelpers";
import {
  AccountsJobCardView,
  ActivityView,
  ApprovalsView,
  ContractingView,
  DashboardView,
  EventPhotoBoothView,
  ExpensesView,
  FinanceView,
  HotelRoomingView,
  InboundLeadsView,
  JobCardsView,
  LeaveView,
  OfficeCheckInView,
  PassportDocumentsView,
  PipelineView,
  PnrView,
  ProposalsView,
  QueriesView,
  ReportsView,
  SeatView,
  SettingsView,
  TeamView,
  TicketDashboardView,
  TicketsView,
  TourManagersView,
  TravellersView,
  VisaTrackingView,
} from "./portalLazyViews";
import type { ActivityLogControls, PortalPaginationSlice } from "./portalViewTypes";

/** One list for "none", so rows drawn from it are not drawn again for a new empty one. */
const NO_JOB_CARDS: never[] = [];
const NO_ACCESS = {};

/** The two forms that decide a row still on screen behind them, and the field that names it. */
const DECISION_FORM_ROWS = { approvalDecide: "approvalId", expenseReject: "expenseId" } as const;

function formSavingRowId({
  form,
  isSaving,
  modal,
}: PortalWorkspaceImplementationState): string | undefined {
  if (!isSaving || (modal !== "approvalDecide" && modal !== "expenseReject")) {
    return;
  }
  return form[DECISION_FORM_ROWS[modal]];
}

export interface PortalRouteModel {
  component: string;
  content: ReactNode;
  family: string;
  pagination: PortalPaginationSlice | undefined;
  /** Each tab shows its own paging control, or needs none. */
  placesPagination: boolean;
  view: string;
}

interface PortalNavigationMemory {
  historyPathname: string | null;
  readyView: string | null;
  shownEntries: Set<string>;
}

/**
 * Every portal page mounts its own PortalWorkspace, so what came before is kept outside the
 * component: the last view that was ready, the history entries already shown, and the path a
 * `popstate` led to (for browsers without history entry keys).
 */
const navigation: PortalNavigationMemory = {
  historyPathname: null,
  readyView: null,
  shownEntries: new Set(),
};

/** Records this page as shown. True when it is a new one, not the first and not a Back or Forward. */
function isForwardNavigation(view: string) {
  const { historyPathname, readyView, shownEntries } = navigation;
  const entry = getHistoryEntryKey();
  const returned =
    (entry !== null && shownEntries.has(entry)) || historyPathname === window.location.pathname;
  navigation.readyView = view;
  navigation.historyPathname = null;
  if (entry) {
    shownEntries.add(entry);
  }
  return readyView !== null && !returned;
}

export function PortalRouteAccessibility({ gate, view }: { gate: string; view: string }) {
  const metadata = getPortalRouteAccessibilityMetadata(view);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const markHistoryNavigation = () => {
      navigation.historyPathname = window.location.pathname;
    };
    window.addEventListener("popstate", markHistoryNavigation);
    return () => window.removeEventListener("popstate", markHistoryNavigation);
  }, []);

  useEffect(() => {
    document.title = metadata.documentTitle;
    if (gate !== "ready" || navigation.readyView === view) {
      return;
    }

    if (!isForwardNavigation(view)) {
      return;
    }

    // By ref, not by id: the router keeps the previous page mounted but hidden, with the same id.
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  }, [gate, metadata.documentTitle, view]);

  return (
    <h1 className="sr-only" id={metadata.headingId} ref={headingRef} tabIndex={-1}>
      {metadata.headingText}
    </h1>
  );
}

function assertNeverRouteComponent(component: never): never {
  throw new Error(`Unsupported portal route component: ${String(component)}`);
}

export function PortalRouteLifecycleBoundary({
  children,
  gate,
  view,
}: {
  children: ReactNode;
  gate: string;
  view: string;
}) {
  const route = getPortalRouteDefinition(view);
  if (gate === "loading") {
    return <LoadingPanel />;
  }
  if (gate === "denied") {
    return (
      <PortalPageMessage
        actions={
          // The dashboard itself redirects a login without it to its first page (PortalWorkspace).
          view === "dashboard" ? null : (
            <Link
              className={buttonVariants({ variant: "primary" })}
              href="/portal"
              prefetch={false}
            >
              Go to your workspace
            </Link>
          )
        }
        body="Your staff role does not include this page."
        data-portal-route-family={route.family}
        heading="div"
        title="You do not have access to this page"
      />
    );
  }
  return (
    <div data-portal-route-component={route.component} data-portal-route-family={route.family}>
      {children}
    </div>
  );
}

function activityLogControls(
  workspace: PortalWorkspaceImplementationState
): ActivityLogControls | undefined {
  if (!workspace.has(P.VIEW_ACTIVITY)) {
    return undefined;
  }
  return {
    clearFilters: workspace.clearAllFilters,
    dateRange: workspace.dateRange,
    filterConfig: workspace.listFilterConfig,
    filterRows: workspace.periodFiltered.activity,
    filters: workspace.listFilters,
    filtersActive: workspace.filtersActive,
    pagination: workspace.pagination.activity,
    rows: workspace.filteredActivity ?? [],
    search: workspace.search,
    searchInput: workspace.searchInput,
    setDateRange: workspace.setDateRangeWithUrl,
    setFilter: workspace.setListFilterValue,
  };
}

/** The filters that reach a table which does not follow every filter of its page. */
function partialFilters({ dateRange, jobCardFilter, search }: PortalWorkspaceImplementationState) {
  const dates = Boolean(dateRange.from || dateRange.to);
  const datesAndJobCard = dates || Boolean(jobCardFilter);
  const searching = Boolean(search.trim());
  return {
    dates,
    datesAndJobCard,
    datesAndSearch: dates || searching,
    hotels: datesAndJobCard || searching,
  };
}

/** The Job Cards that date the tickets, for staff who may read them. */
function ticketJobCards({ has, jobCards }: PortalWorkspaceImplementationState) {
  return has(P.VIEW_JOB_CARDS) ? (jobCards ?? NO_JOB_CARDS) : undefined;
}

/** On Finance, the search and every filter but the dates reach the invoices and nothing else. */
function invoicesFiltered({
  jobCardFilter,
  listFilters,
  search,
}: Pick<PortalWorkspaceImplementationState, "jobCardFilter" | "listFilters" | "search">) {
  return Boolean(jobCardFilter || search.trim() || Object.values(listFilters).some(Boolean));
}

/** A filter opens the schedule's earlier flights, so kept flights go by the one that loaded them. */
function scheduleFiltered({ rowsRequest }: PortalWorkspaceImplementationState) {
  const { from, to } = rowsRequest.dateRange;
  return Boolean(from || to) || invoicesFiltered(rowsRequest);
}

/** What the board shows of its filters, and the pipeline and stage it can change them to. */
function pipelineBoardFilters(workspace: PortalWorkspaceImplementationState) {
  const { pick, picked, totalsHidden } = boardStage(workspace);
  return {
    filtersActive: workspace.filtersActive,
    listHref: queryViewHrefs(workspace).list,
    onPickStage: pick,
    pickedStage: picked,
    setMode: (mode: PipelineMode) => {
      if (picked && mode !== workspace.pipelineMode) {
        // The other pipeline has other stages, and could not show or clear this one.
        pick("");
      }
      workspace.setPipelineMode(mode);
    },
    totalsHidden,
  };
}

function selectPortalRouteContent(
  view: string,
  workspace: PortalWorkspaceImplementationState
): ReactNode {
  const { component } = getPortalRouteDefinition(view);
  const access = workspace.access ?? NO_ACCESS;
  const queryHistoryScope = queryHistoryScopeForView(view, workspace.listFilters);
  const listedHistoryScope = queryHistoryScopeForView(view, workspace.rowsRequest.listFilters);
  switch (component) {
    case "AccountsJobCardView":
      return (
        <AccountsJobCardView
          access={access}
          creators={workspace.accountsJobCardCreators}
          filtersActive={workspace.filtersActive}
          jobCards={workspace.filteredJobCards}
          openModal={workspace.openModal}
          pagination={resolvePortalRoutePagination(view, workspace.pagination)}
          rows={workspace.filteredAccountsQueries}
          setJobCardCreatorAccess={workspace.setJobCardCreatorAccess}
        />
      );
    case "ActivityView":
      return (
        <ActivityView
          access={access}
          activityLog={activityLogControls(workspace)}
          deleteItem={workspace.deleteItem}
          emailDeliverySummaries={workspace.emailDeliverySummaries}
          markNotificationRead={workspace.markNotificationRead}
          notifications={workspace.periodFiltered.notifications}
          notificationsLoading={workspace.notifications === undefined}
          removeNotification={workspace.removeNotification}
          showsEmailDelivery={workspace.has(P.VIEW_EMAIL_DELIVERY_STATUS)}
        />
      );
    case "ApprovalsView":
      return (
        <ApprovalsView
          decideApproval={workspace.decideApproval}
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          formSavingRowId={formSavingRowId(workspace)}
          getExpenseAttachmentUrl={workspace.getExpenseAttachmentUrl}
          has={workspace.has}
          openModal={workspace.openModal}
          removeApproval={workspace.removeApproval}
          rows={workspace.filteredApprovals}
        />
      );
    case "ContractingView":
      return (
        <ContractingView
          access={access}
          canAssign={canHeadAssignQueryTeams(workspace.access ?? {})}
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          getFinalizedPdfUrl={workspace.getFinalizedPdfUrl}
          getQueryAttachmentUrl={workspace.getQueryAttachmentUrl}
          has={workspace.has}
          historyScope={queryHistoryScope}
          listedHistoryScope={listedHistoryScope}
          loading={workspace.filteredContractingQueries === undefined}
          onHistoryScopeChange={workspace.setQueryHistoryScope}
          openModal={workspace.openModal}
          removeQuery={workspace.removeQuery}
          rows={workspace.filteredContractingQueries}
          team={workspace.pagination.team.awaitingRows ? undefined : workspace.team}
        />
      );
    case "DashboardView":
      return (
        <DashboardView
          access={access}
          dateRange={{ from: workspace.dateRange.from ?? null, to: workspace.dateRange.to ?? null }}
          decideApproval={workspace.decideApproval}
          decideLeave={workspace.decideLeave}
          formSavingRowId={formSavingRowId(workspace)}
          has={workspace.has}
          openModal={workspace.openModal}
          setDateRange={workspace.setDateRangeWithUrl}
          signedIn={Boolean(workspace.canFetch)}
          submitToContracting={workspace.submitToContracting}
          summary={workspace.summary}
        />
      );
    case "LeaveView":
      return (
        <LeaveView
          access={access}
          decideLeave={workspace.decideLeave}
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          leaveBalances={workspace.leaveBalances}
          openModal={workspace.openModal}
          removeLeave={workspace.removeLeave}
          rows={workspace.filteredLeaves}
          staff={workspace.staff || workspace.team || []}
        />
      );
    case "ExpensesView":
      return (
        <ExpensesView
          decideExpenseFinance={workspace.decideExpenseFinance}
          decideExpenseManager={workspace.decideExpenseManager}
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          formSavingRowId={formSavingRowId(workspace)}
          getExpenseAttachmentUrl={workspace.getExpenseAttachmentUrl}
          has={workspace.has}
          openModal={workspace.openModal}
          removeExpense={workspace.removeExpense}
          removeExpenseProof={workspace.removeExpenseProof}
          rows={workspace.filteredExpenses}
          submitExpenseForApproval={workspace.submitExpenseForApproval}
        />
      );
    case "FinanceView":
      return (
        <FinanceView
          deleteItem={workspace.deleteItem}
          detailsFiltered={partialFilters(workspace).dates}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          invoicePagination={workspace.pagination.invoices}
          invoicesFiltered={invoicesFiltered(workspace)}
          loading={
            workspace.filteredInvoices === undefined || workspace.financeOverview === undefined
          }
          openModal={workspace.openModal}
          overview={workspace.financeOverview}
          removeInvoice={workspace.removeInvoice}
          rows={workspace.filteredInvoices}
        />
      );
    case "PnrView":
      return (
        <PnrView
          allPnrs={workspace.pnrs}
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          itinerary={workspace.itineraryRows}
          openModal={workspace.openModal}
          pnrPagination={workspace.pagination.pnrs}
          removeManyPnrs={workspace.removeManyPnrs}
          removePnr={workspace.removePnr}
          rows={workspace.filteredPnrs}
          scheduleFiltered={scheduleFiltered(workspace)}
          search={workspace.rowsRequest.search}
          status={workspace.rowsRequest.listFilters.status}
        />
      );
    case "HotelRoomingView":
      return (
        <HotelRoomingView
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          hotels={workspace.filteredHotels}
          hotelsFiltered={partialFilters(workspace).hotels}
          hotelsPagination={workspace.pagination.hotels}
          jobCardFilter={workspace.rowsRequest.jobCardFilter}
          jobCards={workspace.jobCards || NO_JOB_CARDS}
          loading={
            workspace.filteredHotels === undefined ||
            workspace.filteredRoomingTravellers === undefined ||
            workspace.roomCountSummary === undefined
          }
          openModal={workspace.openModal}
          removeHotel={workspace.removeHotel}
          removeManyHotels={workspace.removeManyHotels}
          removeManyTravellers={workspace.removeManyTravellers}
          removeTraveller={workspace.removeTraveller}
          roomCountFiltered={partialFilters(workspace).datesAndJobCard}
          roomCountPagination={workspace.pagination.jobCards}
          roomCountSummary={workspace.roomCountSummary}
          roomingPagination={workspace.pagination.travellers}
          roomingRows={workspace.filteredRoomingTravellers}
          setJobCardFilter={workspace.setJobCardFilterWithUrl}
        />
      );
    case "InboundLeadsView":
      return (
        <InboundLeadsView
          access={workspace.access}
          allowed={Boolean(workspace.allowed)}
          canFetch={Boolean(workspace.canFetch)}
          covered={Boolean(workspace.modal)}
        />
      );
    case "OfficeCheckInView":
      return (
        <OfficeCheckInView
          access={workspace.access}
          allowed={Boolean(workspace.allowed)}
          canFetch={Boolean(workspace.canFetch)}
          has={workspace.has}
        />
      );
    case "EventPhotoBoothView":
      return (
        <EventPhotoBoothView allowed={workspace.allowed} canFetch={Boolean(workspace.canFetch)} />
      );
    case "JobCardsView":
      return (
        <JobCardsView
          access={access}
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          jobCardDeletionOperations={workspace.jobCardDeletionOperations}
          loading={workspace.filteredJobCards === undefined}
          openModal={workspace.openModal}
          removeJobCard={workspace.removeJobCard}
          rows={workspace.filteredJobCards}
          updateJobStatus={workspace.updateJobStatus}
        />
      );
    case "PassportDocumentsView":
      return (
        <PassportDocumentsView
          canScanPassportNames={canScanPassportNamesInWorkspace(workspace.access)}
          canViewPassportScans={canViewPassportScansInWorkspace(workspace.access)}
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          encryptAndStorePassport={workspace.encryptAndStorePassport}
          filtersActive={workspace.filtersActive}
          generateUploadUrl={workspace.generateUploadUrl}
          getPassportDocument={workspace.getPassportDocument}
          has={workspace.has}
          removeManyTravellers={workspace.removeManyTravellers}
          removePassport={workspace.removePassport}
          removeTraveller={workspace.removeTraveller}
          travellers={workspace.filteredPassportTravellers}
        />
      );
    case "PipelineView":
      return (
        <PipelineView
          canMoveContractingPipeline={workspace.canMoveContractingPipeline}
          canMoveSalesPipeline={workspace.canMoveSalesPipeline}
          {...pipelineBoardFilters(workspace)}
          mode={workspace.pipelineMode}
          moveContractingPipelineStage={workspace.moveContractingPipelineStage}
          moveSalesPipelineStage={workspace.moveSalesPipelineStage}
        />
      );
    case "ProposalsView":
      return (
        <ProposalsView
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          getFinalizedPdfUrl={workspace.getFinalizedPdfUrl}
          getProposalAttachmentUrl={workspace.getProposalAttachmentUrl}
          has={workspace.has}
          loading={workspace.filteredProposals === undefined}
          openModal={workspace.openModal}
          removeProposal={workspace.removeProposal}
          rows={workspace.filteredProposals}
          sendProposalToSales={workspace.sendProposalToSales}
        />
      );
    case "QueriesView":
      return (
        <QueriesView
          access={access}
          calendar={workspace.queryCalendar}
          createdRange={workspace.dateRange}
          deleteItem={workspace.deleteItem}
          filtersActive={workspace.filtersActive}
          getFinalizedPdfUrl={workspace.getFinalizedPdfUrl}
          getQueryAttachmentUrl={workspace.getQueryAttachmentUrl}
          has={workspace.has}
          historyScope={listedHistoryScope}
          loading={workspace.filteredQueries === undefined}
          openModal={workspace.openModal}
          removeQuery={workspace.removeQuery}
          rows={workspace.filteredQueries}
          submitToContracting={workspace.submitToContracting}
        />
      );
    case "ReportsView":
      return (
        <ReportsView report={workspace.reports} revenueFiltered={partialFilters(workspace).dates} />
      );
    case "SeatView":
      return (
        <SeatView
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          openModal={workspace.openModal}
          removeManySeatAllocations={workspace.removeManySeatAllocations}
          removeSeatAllocation={workspace.removeSeatAllocation}
          rows={workspace.filteredSeats}
        />
      );
    case "SettingsView":
      return (
        <SettingsView
          access={access}
          deleteItem={workspace.deleteItem}
          dropdowns={workspace.dropdowns || {}}
          openModal={workspace.openModal}
          removeStaff={workspace.removeStaff}
          search={workspace.search}
          staff={workspace.filteredStaff}
          startStaffOnboarding={workspace.startStaffOnboarding}
        />
      );
    case "TeamView":
      return <TeamView filtersActive={workspace.filtersActive} rows={workspace.filteredTeam} />;
    case "TicketDashboardView":
      return (
        <TicketDashboardView
          dateRange={workspace.dateRange}
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          has={workspace.has}
          openModal={workspace.openModal}
          previewFiltered={partialFilters(workspace).dates}
          removeManyTickets={workspace.removeManyTickets}
          removeTicket={workspace.removeTicket}
          summary={workspace.ticketDashboard}
        />
      );
    case "TicketsView":
      return (
        <TicketsView
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          jobCards={ticketJobCards(workspace)}
          loading={workspace.filteredAllTickets === undefined}
          openModal={workspace.openModal}
          removeManyTickets={workspace.removeManyTickets}
          removeTicket={workspace.removeTicket}
          rows={workspace.filteredAllTickets}
        />
      );
    case "TourManagersView":
      return (
        <TourManagersView
          assignments={workspace.periodFiltered.tourManagers}
          callingBoard={workspace.callingBoard}
          canAssign={canAssignTourManagers(workspace.access ?? {})}
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          loadedRowsFiltered={partialFilters(workspace).datesAndSearch}
          openModal={workspace.openModal}
          removeManyTourManagers={workspace.removeManyTourManagers}
          removeTourManager={workspace.removeTourManager}
          rows={workspace.filteredTourManagers}
          updateCallingStatus={workspace.updateCallingStatus}
        />
      );
    case "TravellersView":
      return (
        <TravellersView
          countRows={workspace.travellerCountRows}
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          jobCardFilter={workspace.jobCardFilter}
          jobCards={workspace.jobCards || NO_JOB_CARDS}
          openModal={workspace.openModal}
          removeManyTravellers={workspace.removeManyTravellers}
          removeTraveller={workspace.removeTraveller}
          rows={workspace.filteredTravellers}
          setJobCardFilter={workspace.setJobCardFilterWithUrl}
        />
      );
    case "VisaTrackingView":
      return (
        <VisaTrackingView
          deleteItem={workspace.deleteItem}
          deleteSelected={workspace.deleteSelected}
          filtersActive={workspace.filtersActive}
          has={workspace.has}
          loading={workspace.filteredVisas === undefined}
          openModal={workspace.openModal}
          removeManyVisas={workspace.removeManyVisas}
          removeVisa={workspace.removeVisa}
          rows={workspace.filteredVisas}
        />
      );
    default:
      return assertNeverRouteComponent(component);
  }
}

export function createPortalRouteModel(
  view: string,
  workspace: PortalWorkspaceImplementationState
): PortalRouteModel {
  const definition = getPortalRouteDefinition(view);
  return Object.freeze({
    component: definition.component,
    content: selectPortalRouteContent(view, workspace),
    family: definition.family,
    // The activity log pages inside its own section, not under the personal inbox. The travel
    // calendar shows a month at a time and has no pages. The pipeline board pages by column, and
    // Finance pages each of its tables.
    pagination:
      ["ActivityView", "FinanceView", "PipelineView"].includes(definition.component) ||
      workspace.calendarOpen
        ? undefined
        : resolvePortalRoutePagination(view, workspace.pagination),
    placesPagination: ["AccountsJobCardView", "HotelRoomingView"].includes(definition.component),
    view,
  });
}

export function renderPortalRoute(route: PortalRouteModel): ReactNode {
  return route.content;
}
