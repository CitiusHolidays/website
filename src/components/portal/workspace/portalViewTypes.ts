import type { PageAccess } from "@convex/crm/notificationPaths";
import type { CurrencyAmount } from "@convex/lib/money";
import type { Key } from "react";
import type { PortalWorkspaceImplementationState } from "@/components/portal/usePortalWorkspaceState";
import type { PortalPermission } from "@/lib/portal/workspaceContract";
import type { CallingBoard } from "./useCallingBoard";

type PortalWorkspaceState = PortalWorkspaceImplementationState;

export interface PortalAttachmentSummary {
  fileName: string;
  id: string;
}

export interface PortalQueryListRow {
  acceptedProposalId?: string | null;
  approxMargin?: number | null;
  attachmentCount?: number;
  attachments?: PortalAttachmentSummary[];
  batchingNotes?: string;
  budgetAmount?: number;
  clientName?: string;
  commercialProjectionState?: "preparing" | "ready";
  confirmedAt?: string | null;
  confirmedOffer?: {
    airfarePerPax: number;
    approxMargin: number | null;
    confirmedPax: number;
    destination: string;
    landCostPerPax: number;
    profitPerPax: number;
    proposalId: string;
    sellingPricePerPax: number;
    travelEndDate: string;
    travelStartDate: string;
    visaCostPerPax: number;
  } | null;
  contactMobile?: string;
  contactPerson?: string;
  contractingOwnerId?: string;
  contractingOwnerName?: string;
  contractingStatus?: string;
  createdAt?: string;
  destination?: string;
  id: Key;
  jobCardCode?: string | null;
  jobCardId?: string | null;
  leadStage?: string;
  lostReason?: string;
  notes?: string;
  paxCount?: number;
  proposalDocument?: {
    fileName: string;
    proposalId: string;
    uploadedAt?: string | null;
  } | null;
  proposalPreview?: {
    costPrice: number;
    handedOffRevision?: number | null;
    proposalCode: string;
    proposalId: string;
    proposalRevision: number;
    status: string;
    updatedAt: number;
  } | null;
  queryCode?: string;
  queryType?: string;
  salesOwnerName?: string;
  salesStageChangedAt?: string | null;
  salesStatus?: string;
  source?: string;
  submittedToContractingAt?: string | null;
  ticketingOwnerId?: string;
  ticketingOwnerName?: string;
  ticketingScope?: string;
  travelEndDate?: string;
  travelInBatches?: boolean;
  travelStartDate?: string;
  travelType?: string;
}

export interface PortalProposalListRow {
  airfarePerPax?: number;
  attachmentCount?: number;
  attachments?: PortalAttachmentSummary[];
  /** The linked queries this revision can still be sent to Sales for. */
  /** The server's answer for this person: a proposal that an order rests on has to stay. */
  canDelete?: boolean;
  canEdit?: boolean;
  clientName?: string;
  costPrice?: number;
  createdAt?: string;
  finalizedPdf?: {
    fileName: string;
    uploadedAt?: string | null;
  } | null;
  hasCollaborators?: boolean;
  id: Key;
  itinerarySummary?: string;
  /** The numbers of the Job Cards opened from it. */
  jobCodes?: string[];
  landCostPerPax?: number;
  lastEditedAt?: string | null;
  lastEditedByName?: string | null;
  linkedQueryCount?: number;
  preparedBy?: string;
  previewQueryIds?: string[];
  pricingEnteredAt?: string | null;
  proposalCode?: string;
  proposalRevision: number;
  queriesToSend?: Array<{ id: string; queryCode: string }>;
  query?: {
    clientName?: string;
    contractingOwnerId?: string | null;
    id?: string;
    paxCount?: number;
    queryCode?: string;
  } | null;
  queryId?: string;
  queryPreview?: Array<{
    clientName?: string;
    contractingOwnerId?: string | null;
    id?: string;
    paxCount?: number;
    queryCode?: string;
  }>;
  sellingPrice?: number;
  sentToClientAt?: string | null;
  sentToSalesAt?: string | null;
  status?: string;
  taxRate?: number | null;
  updatedAt?: string;
  visaCostPerPax?: number;
}

export interface PortalTeamMemberRow {
  email?: string;
  id: string;
  location?: string;
  name: string;
  roles: string[];
}

export interface PortalContractingTeamRow {
  activeQueries: number;
  email?: string;
  id: string;
  location: string;
  name: string;
}

export type PortalPermissionChecker = (permission: PortalPermission | string) => boolean;

export type PortalModalOpener = PortalWorkspaceState["openModal"];

export type PortalDeleteHandler = PortalWorkspaceState["deleteItem"];

export interface PortalAccessSlice {
  email?: string | null;
  permissions?: string[];
  roles?: string[];
}

/** The travel calendar's part of the workspace; null while the list is shown. */
export interface QueryCalendarSlice {
  /** Null while the browser signs in or the search index answers. */
  filters: NonNullable<PortalWorkspaceState["queryCalendar"]>["filters"];
  /** The month in the address, or null for the current one. */
  month: string | null;
}

export interface QueriesViewProps {
  access: PortalAccessSlice;
  calendar?: QueryCalendarSlice | null;
  /** The created-date filter. */
  createdRange?: { from?: string | null; to?: string | null };
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  getFinalizedPdfUrl: PortalWorkspaceState["getFinalizedPdfUrl"];
  getQueryAttachmentUrl: PortalWorkspaceState["getQueryAttachmentUrl"];
  has: PortalPermissionChecker;
  historyScope?: "active" | "lost";
  loading?: boolean;
  openModal: PortalModalOpener;
  removeQuery: PortalWorkspaceState["removeQuery"];
  rows: PortalQueryListRow[] | undefined;
  submitToContracting: PortalWorkspaceState["submitToContracting"];
}

export interface ContractingViewProps {
  access: PortalAccessSlice;
  canAssign: boolean;
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  getFinalizedPdfUrl: PortalWorkspaceState["getFinalizedPdfUrl"];
  getQueryAttachmentUrl: PortalWorkspaceState["getQueryAttachmentUrl"];
  has: PortalPermissionChecker;
  historyScope?: "active" | "lost";
  /** What the listed rows are: the other scope's rows stay until its own have loaded. */
  listedHistoryScope?: "active" | "lost";
  loading?: boolean;
  onHistoryScopeChange?: (scope: "active" | "lost") => void;
  openModal: PortalModalOpener;
  removeQuery: PortalWorkspaceState["removeQuery"];
  rows: PortalQueryListRow[] | undefined;
  team: PortalTeamMemberRow[] | undefined;
}

export interface ProposalsViewProps {
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  getFinalizedPdfUrl: PortalWorkspaceState["getFinalizedPdfUrl"];
  getProposalAttachmentUrl: PortalWorkspaceState["getProposalAttachmentUrl"];
  has: PortalPermissionChecker;
  loading?: boolean;
  openModal: PortalModalOpener;
  removeProposal: PortalWorkspaceState["removeProposal"];
  rows: PortalProposalListRow[] | undefined;
  sendProposalToSales: PortalWorkspaceState["sendProposalToSales"];
}

export interface PortalAccountsJobCardCreatorRow {
  email?: string;
  id: string;
  jobCardCreatorEnabled?: boolean;
  name: string;
  roles: string[];
}

export interface PortalPaymentTermsReferenceRow {
  advance: string;
  balance: string;
  id: string;
  notify: string;
  type: string;
}

export interface AccountsJobCardViewProps {
  access: PortalAccessSlice;
  creators: PortalAccountsJobCardCreatorRow[] | undefined;
  filtersActive?: boolean;
  jobCards: PortalJobCardListRow[] | undefined;
  openModal: PortalModalOpener;
  /** The orders' own paging, shown under their tab only. */
  pagination?: PortalPaginationSlice;
  rows: PortalQueryListRow[] | undefined;
  setJobCardCreatorAccess: (args: { enabled: boolean; staffId: string }) => Promise<{ id: string }>;
}

export interface PortalJobCardListRow {
  /** The server's answers for this person and this Job Card. */
  canEdit?: boolean;
  canMoveOn?: boolean;
  clientName?: string;
  confirmedPax?: number;
  contractingOwnerName?: string;
  createdAt?: string;
  destination?: string;
  hasCollaborators?: boolean;
  id: Key;
  jobCode: string;
  lastEditedAt?: string | null;
  lastEditedByName?: string | null;
  operationsOwnerName?: string;
  proposalId?: string;
  queryId?: string;
  roomCount?: number;
  status?: string;
  ticketingOwnerName?: string;
  tourManagerName?: string;
  travelBatchCount?: number;
  travelEndDate?: string;
  travelStartDate?: string;
}

export interface PortalTravellerLink {
  fullName: string;
  id: Key;
}

/** Operations' "Parental consent received" mark on a minor (ADR 0018). */
export interface PortalParentalConsent {
  note: string;
  receivedAt: number;
  recordedByName: string;
}

export interface PortalTravellerListRow {
  arrivingEarly?: boolean;
  biometricAppointmentDate?: string;
  callingStatus?: string;
  clientName?: string;
  contactNo?: string;
  domesticTravelRequired?: boolean;
  email?: string;
  extensionOfTour?: boolean;
  foodPreference?: string;
  fullName: string;
  gender?: string;
  givenName?: string;
  guardianOf?: PortalTravellerLink[];
  guardianSheetReferences?: string[];
  guardians?: PortalTravellerLink[];
  guestCompanions?: string;
  guestType?: string;
  hotelAllocation?: string;
  id: Key;
  isMinor?: boolean | null;
  jobCardId?: string;
  jobCode?: string;
  marketingConsent?: string;
  marketingConsentNote?: string;
  notes?: string;
  parentalConsent?: PortalParentalConsent | null;
  passportExpiryDate?: string;
  passportStatus?: string;
  paymentType?: string;
  roomType?: string;
  specialRequests?: string;
  surname?: string;
  ticketStatus?: string;
  travelBatchCode?: string;
  travelBatchId?: string;
  travelBatchReference?: string;
  travelDate?: string;
  travelHub?: string;
  travelStartDate?: string;
  visaRequired?: boolean;
  visaStatus?: string;
}

export interface PortalPassportTravellerRow extends PortalTravellerListRow {
  hasPassportScan?: boolean;
  /**
   * Where the staff check of the details stands: "none" where nothing is stored to check, blank for
   * someone who may not open the passport.
   */
  passportCheckStatus?: string;
}

export interface PortalVisaListRow {
  appointmentDate?: string;
  id: Key;
  jobCardId?: string;
  jobCode?: string;
  notes?: string;
  status?: string;
  travelBatchCode?: string;
  travelBatchId?: string;
  travelBatchReference?: string;
  travelHub?: string;
  travellerName: string;
}

export interface PortalHotelListRow {
  checkInDate?: string;
  checkOutDate?: string;
  city?: string;
  clientName?: string;
  id: Key;
  jobCardId?: string;
  jobCode?: string;
  name: string;
  specialInstructions?: string;
}

export interface PortalRoomCountSummary {
  breakdownComplete?: boolean;
  complete?: boolean;
  jobBreakdown?: Array<{
    assignments: number;
    clientName?: string;
    id: Key;
    jobCode: string;
    roomTypes: Array<{ assignments: number; roomType: string }>;
  }>;
  roomTypes?: Array<{ assignments: number; roomType: string }>;
  scope?: string;
  totalAssignments?: number;
}

export interface PortalPaginationSlice {
  /** The first page has not arrived, so no rows does not mean none exist. */
  awaitingRows?: boolean;
  canLoadMore?: boolean;
  isLoadingMore?: boolean;
  loadedCount?: number;
  loadMore?: () => void;
  /** Set for a list that reads itself to the end: still at it, or stopped at its limit. */
  wholeList?: "limited" | "loading";
}

export interface PortalTourManagerListRow {
  availabilityDate?: string;
  callingStatus?: string;
  currentTour?: string;
  email?: string;
  id: Key;
  jobCardId?: null | string;
  jobCode?: string;
  name: string;
  notes?: string;
  phone?: string;
  reportingInstructions?: string;
  staffId?: null | string;
  status?: string;
  travelBatchId?: null | string;
}

export interface PortalTourManagerAssignmentRow {
  jobCardId?: Key;
  name: string;
  travelBatchId?: string;
}

export type PortalBulkDeleteHandler = PortalWorkspaceState["deleteSelected"];

export type PortalJobCardDeletionStatus = "complete" | "failed" | "running";

export interface PortalJobCardDeletionOperation {
  completedAt?: number;
  deletedCount: number;
  failedAt?: number;
  failureSummary?: string;
  id: string;
  jobCardId: string;
  jobCode: string;
  lastProgressAt: number;
  stage: string;
  stageCounts: Array<{ count: number; stage: string }>;
  stalled: boolean;
  startedAt: number;
  status: PortalJobCardDeletionStatus;
}

export interface JobCardsViewProps {
  access: PortalAccessSlice;
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  jobCardDeletionOperations?: PortalJobCardDeletionOperation[];
  loading?: boolean;
  openModal: PortalModalOpener;
  removeJobCard: PortalWorkspaceState["removeJobCard"];
  rows: PortalJobCardListRow[] | undefined;
  updateJobStatus: PortalWorkspaceState["updateJobStatus"];
}

export interface TravellersViewProps {
  countRows: PortalTravellerListRow[] | undefined;
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  jobCardFilter: string;
  jobCards: PortalJobCardOption[];
  openModal: PortalModalOpener;
  removeManyTravellers: PortalWorkspaceState["removeManyTravellers"];
  removeTraveller: PortalWorkspaceState["removeTraveller"];
  rows: PortalTravellerListRow[] | undefined;
  setJobCardFilter: (value: string) => void;
}

export interface PortalJobCardOption {
  clientName?: string;
  id: string;
  jobCode: string;
  tourManagerName?: string;
  travelStartDate?: string;
}

export interface PassportDocumentsViewProps {
  /** Office manage:visa holders read passport names from a Drive folder (ADR 0021). */
  canScanPassportNames?: boolean;
  /** False for Tour Manager-only users: scans open in the tour manager app during the trip instead. */
  canViewPassportScans: boolean;
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  encryptAndStorePassport: PortalWorkspaceState["encryptAndStorePassport"];
  filtersActive?: boolean;
  generateUploadUrl: PortalWorkspaceState["generateUploadUrl"];
  getPassportDocument: PortalWorkspaceState["getPassportDocument"];
  has: PortalPermissionChecker;
  removeManyTravellers: PortalWorkspaceState["removeManyTravellers"];
  removePassport: PortalWorkspaceState["removePassport"];
  removeTraveller: PortalWorkspaceState["removeTraveller"];
  travellers: PortalPassportTravellerRow[] | undefined;
}

export interface VisaTrackingViewProps {
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  loading?: boolean;
  openModal: PortalModalOpener;
  removeManyVisas: PortalWorkspaceState["removeManyVisas"];
  removeVisa: PortalWorkspaceState["removeVisa"];
  rows: PortalVisaListRow[] | undefined;
}

export interface HotelRoomingViewProps {
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  hotels: PortalHotelListRow[] | undefined;
  /** Search, dates or Job Card; the rooming filters do not apply to hotels. */
  hotelsFiltered?: boolean;
  hotelsPagination?: PortalPaginationSlice;
  jobCardFilter: string;
  jobCards: PortalJobCardOption[];
  loading?: boolean;
  openModal: PortalModalOpener;
  removeHotel: PortalWorkspaceState["removeHotel"];
  removeManyHotels: PortalWorkspaceState["removeManyHotels"];
  removeManyTravellers: PortalWorkspaceState["removeManyTravellers"];
  removeTraveller: PortalWorkspaceState["removeTraveller"];
  roomCountFiltered?: boolean;
  roomCountPagination?: PortalPaginationSlice;
  roomCountSummary?: PortalRoomCountSummary;
  roomingPagination?: PortalPaginationSlice;
  roomingRows: PortalTravellerListRow[] | undefined;
  setJobCardFilter: (value: string) => void;
}

export interface TourManagersViewProps {
  assignments: PortalTourManagerAssignmentRow[];
  /** Undefined while the travellers are loading. */
  callingBoard: CallingBoard | undefined;
  canAssign: boolean;
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  /** Search or dates are on; the server knows neither, so they narrow only what has loaded. */
  loadedRowsFiltered?: boolean;
  openModal: PortalModalOpener;
  removeManyTourManagers: PortalWorkspaceState["removeManyTourManagers"];
  removeTourManager: PortalWorkspaceState["removeTourManager"];
  rows: PortalTourManagerListRow[] | undefined;
  updateCallingStatus: PortalWorkspaceState["updateCallingStatus"];
}

export interface PortalTicketDashboardSummary {
  aggregateCoverage?: {
    bucketCount: number;
    complete: boolean;
    scope: string;
    updatedAt: string | null;
  };
  attention?: number;
  cancelled?: number;
  fitTickets?: number;
  groupTickets?: number;
  issued?: number;
  issuedSeats?: number;
  pending?: number;
  pnrCount?: number;
  preview: PortalTicketListRow[];
  refunded?: number;
  totalSeats?: number;
  workCoverage?: {
    distinctJobCount: number;
    from: string;
    pnrRowsRead: number;
    ticketRowsRead: number;
    to: string;
    truncated: boolean;
  };
}

export interface PortalTicketListRow {
  /** The airline and route of the ticket's PNR. */
  airline?: string;
  cabinClass?: string;
  id: Key;
  jobCardId?: string;
  jobCode?: string;
  mealPreference?: string;
  paymentType?: string;
  pnrCode?: string;
  pnrId?: null | string;
  route?: string;
  seatNumber?: string;
  seatPreference?: string;
  ticketNumber?: string;
  ticketStatus?: string;
  ticketType?: string;
  travelBatchCode?: string;
  travelBatchReference?: string;
  travellerId?: null | string;
  travellerName?: string;
}

export interface PortalPnrListRow {
  airline?: string;
  clientName?: string;
  fareType?: string;
  flightGroupId?: null | string;
  id: Key;
  issuedSeats?: number;
  jobCardId?: string;
  jobCode?: string;
  pnrCode: string;
  route?: string;
  status?: string;
  totalSeats?: number;
}

export interface PortalFlightItineraryGroup {
  clientName: string;
  id: string;
  /** The sheet and position this group was imported from; a later upload replaces the group it matches. */
  importKey?: string;
  jobCardId?: string;
  jobCode: string;
  name: string;
  route: string;
  segments: Array<{
    airline: string;
    arriveTime?: string;
    dateLabel: string;
    departTime?: string;
    destination: string;
    duration?: string;
    flightNumber: string;
    id: string;
    importKey: string;
    origin: string;
    transit?: string;
  }>;
  sourceSheet?: string;
}

export interface PortalSeatListRow {
  clientName?: string;
  id: Key;
  jobCardId?: string;
  jobCode?: string;
  notes?: string;
  pnrId?: null | string;
  seatNumber: string;
  status?: string;
  travellerId?: null | string;
  travellerName?: string;
}

export interface TicketDashboardViewProps {
  /** The page's date filter, carried to the lists the totals lead to. */
  dateRange: { from?: string | null; to?: string | null };
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  has: PortalPermissionChecker;
  openModal: PortalModalOpener;
  /** Dates; the other page filters do not apply to the ticket preview. */
  previewFiltered?: boolean;
  removeManyTickets: PortalWorkspaceState["removeManyTickets"];
  removeTicket: PortalWorkspaceState["removeTicket"];
  summary?: PortalTicketDashboardSummary;
}

export interface TicketsViewProps {
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  /** Gives each ticket its travel date. Without it the table has no such column. */
  jobCards?: PortalJobCardOption[];
  loading?: boolean;
  openModal: PortalModalOpener;
  removeManyTickets: PortalWorkspaceState["removeManyTickets"];
  removeTicket: PortalWorkspaceState["removeTicket"];
  rows: PortalTicketListRow[] | undefined;
}

export interface PnrViewProps {
  /** The loaded PNRs before the page filters; they give the schedule its passengers and state. */
  allPnrs?: readonly PortalPnrListRow[];
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  itinerary: PortalFlightItineraryGroup[] | undefined;
  openModal: PortalModalOpener;
  /** The PNR list's own paging; the schedule pages through PNRs and itineraries together. */
  pnrPagination?: PortalPaginationSlice;
  removeManyPnrs: PortalWorkspaceState["removeManyPnrs"];
  removePnr: PortalWorkspaceState["removePnr"];
  rows: PortalPnrListRow[] | undefined;
  /** Whether a filter chose the flights shown; `filtersActive` when nothing is loading. */
  scheduleFiltered?: boolean;
  search?: string;
  /** The PNR status picked in Filters. */
  status?: string;
}

export interface SeatViewProps {
  deleteItem: PortalDeleteHandler;
  deleteSelected: PortalBulkDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  openModal: PortalModalOpener;
  removeManySeatAllocations: PortalWorkspaceState["removeManySeatAllocations"];
  removeSeatAllocation: PortalWorkspaceState["removeSeatAllocation"];
  rows: PortalSeatListRow[] | undefined;
}

export interface PortalFinancePnlRow {
  clientName?: string;
  /** INR only, like the profit and margin worked out from it. */
  expense?: number;
  expenseOtherCurrencies?: CurrencyAmount[];
  id: Key;
  jobCode?: string;
  marginPercent?: number;
  profit?: number;
  revenue?: number;
}

export interface PortalFinanceOutstandingRow {
  clientName?: string;
  dueAmount?: number;
  dueDate?: string;
  id: Key;
  jobCode?: string;
  status?: string;
}

export interface PortalFinanceOverview {
  aggregateCoverage?: {
    bucketCount?: number;
    complete?: boolean;
    updatedAt?: null | string;
  };
  fundProjections?: {
    advancePipeline?: number;
    expectedCollections?: number;
    pendingExpenseApprovals?: number;
    pendingExpenseApprovalsOtherCurrencies?: CurrencyAmount[];
    pendingReimbursements?: number;
    pendingReimbursementsOtherCurrencies?: CurrencyAmount[];
  };
  outstanding?: PortalFinanceOutstandingRow[];
  outstandingPagination?: PortalPaginationSlice;
  pnl?: PortalFinancePnlRow[];
  pnlPagination?: PortalPaginationSlice;
  summary: {
    approvedExpenses?: number;
    approvedExpensesOtherCurrencies?: CurrencyAmount[];
    clientOutstanding?: number;
    totalRevenue?: number;
  };
  /** Other dates are loading, and all of this still answers the last ones. */
  updating?: boolean;
}

export interface PortalInvoiceListRow {
  balanceAmount?: number;
  clientName?: string;
  dueDate?: string;
  expectedAmount?: number;
  id: Key;
  invoiceNumber: string;
  jobCardId?: string;
  jobCode?: string;
  receivedAmount?: number;
  status?: string;
}

export interface FinanceViewProps {
  deleteItem: PortalDeleteHandler;
  /** Dates; the invoice filters do not apply to the P&L and outstanding tables. */
  detailsFiltered?: boolean;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  /** Paged under the invoices, not under the page: the other tables have their own pages. */
  invoicePagination?: PortalPaginationSlice;
  /** The search, or a filter other than the dates. */
  invoicesFiltered?: boolean;
  loading?: boolean;
  openModal: PortalModalOpener;
  overview?: PortalFinanceOverview;
  removeInvoice: PortalWorkspaceState["removeInvoice"];
  rows: PortalInvoiceListRow[] | undefined;
}

export interface PortalExpenseListRow {
  amount?: number;
  approvalStatus?: string;
  canApproveFinance?: boolean;
  canApproveManager?: boolean;
  canDelete?: boolean;
  canEdit?: boolean;
  canSubmit?: boolean;
  cardAmount?: number;
  cashAmount?: number;
  category: string;
  currency?: string;
  epayAmount?: number;
  expenseDate?: string;
  financeReviewedAt?: string | null;
  financeReviewedByName?: string;
  financeReviewStatus?: string;
  id: Key;
  jobCardId?: null | string;
  jobCode?: string;
  managerReviewedAt?: string | null;
  managerReviewedByName?: string;
  managerReviewStatus?: string;
  notes?: string;
  paidBy?: string;
  particulars?: string;
  proofAttachment?: { fileName: string; id: string } | null;
  reimbursementStatus?: string;
  /** Why it was rejected; empty for older rejections and for everything else. */
  rejectionReason?: string;
  /** Why it cannot be submitted yet, for the person who made it. */
  submitNeeds?: string | null;
  submittedForApprovalAt?: string | null;
  tourManagerName?: string;
}

export interface ExpensesViewProps {
  decideExpenseFinance: PortalWorkspaceState["decideExpenseFinance"];
  decideExpenseManager: PortalWorkspaceState["decideExpenseManager"];
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  /** The row behind a decision form that is being saved. */
  formSavingRowId?: string;
  getExpenseAttachmentUrl: PortalWorkspaceState["getExpenseAttachmentUrl"];
  has: PortalPermissionChecker;
  openModal: PortalModalOpener;
  removeExpense: PortalWorkspaceState["removeExpense"];
  removeExpenseProof: PortalWorkspaceState["removeExpenseProof"];
  rows: PortalExpenseListRow[] | undefined;
  submitExpenseForApproval: PortalWorkspaceState["submitExpenseForApproval"];
}

export interface PortalApprovalListRow {
  amount?: number;
  /** The server's answer: this person may give the Finance decision on it. */
  canDecide?: boolean;
  createdAt?: string;
  currency?: string;
  decidedAt?: string | null;
  decidedByName?: string;
  decisionNote?: string;
  /** What the request is about; `entityType` "expense" makes this an expense id. */
  entityId?: string;
  entityType?: string;
  /** What the expense says. Absent when this person may not read it, or when it is gone. */
  expense?: Pick<PortalExpenseListRow, "jobCode" | "particulars" | "proofAttachment">;
  id: Key;
  requestCode: string;
  requestedByName?: string;
  status?: string;
  summary?: string;
  type?: string;
}

export interface ApprovalsViewProps {
  decideApproval: PortalWorkspaceState["decideApproval"];
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  /** The row behind a decision form that is being saved. */
  formSavingRowId?: string;
  getExpenseAttachmentUrl: PortalWorkspaceState["getExpenseAttachmentUrl"];
  has: PortalPermissionChecker;
  openModal: PortalModalOpener;
  removeApproval: PortalWorkspaceState["removeApproval"];
  rows: PortalApprovalListRow[] | undefined;
}

export interface PortalReportLocationRow {
  count?: number;
  id: Key;
  location?: string;
}

export interface PortalReportData {
  aggregateCoverage?: { complete: boolean; detailRowLimit: number };
  cut?: { headcount: boolean; totals: boolean };
  locationHeadcount: PortalReportLocationRow[];
  revenueByType: Array<{ count?: number; queryType: string; revenue?: number }>;
  summary: {
    /** This reader's budget and counts hold confirmed queries alone. */
    confirmedOnly?: boolean;
    confirmedQueries?: number;
    confirmedRevenue?: number;
    lostQueries?: number;
    totalPipelineBudget?: number;
  };
}

export interface ReportsViewProps {
  report?: PortalReportData;
  /** Dates; headcount is always current. */
  revenueFiltered?: boolean;
}

export interface PortalTeamDirectoryRow {
  access?: string;
  department?: string;
  email?: string;
  function?: string;
  id: Key;
  isCurrentUser?: boolean;
  location?: string;
  mobile?: string;
  name: string;
  roles: string[];
}

export interface TeamViewProps {
  filtersActive?: boolean;
  rows: PortalTeamDirectoryRow[] | undefined;
}

export interface PortalActivityRow {
  actorName?: string;
  createdAt?: string;
  id: Key;
  message?: string;
}

export interface PortalNotificationRow {
  body?: string;
  createdAt?: string;
  entityId?: string;
  entityType?: string;
  id: Key;
  readAt?: string | null;
  title?: string;
}

/** Filters and paging for the collapsed workspace activity log (Admin and Directors only). */
export interface ActivityLogControls {
  clearFilters: PortalWorkspaceState["clearAllFilters"];
  dateRange: PortalWorkspaceState["dateRange"];
  filterConfig: PortalWorkspaceState["listFilterConfig"];
  filterRows: unknown[];
  filters: PortalWorkspaceState["listFilters"];
  filtersActive: boolean;
  pagination?: PortalPaginationSlice;
  rows: PortalActivityRow[];
  search: string;
  searchInput: PortalWorkspaceState["searchInput"];
  setDateRange: PortalWorkspaceState["setDateRangeWithUrl"];
  setFilter: PortalWorkspaceState["setListFilterValue"];
}

export interface ActivityViewProps {
  access: PageAccess;
  activityLog?: ActivityLogControls;
  deleteItem: PortalDeleteHandler;
  emailDeliverySummaries?: {
    coverage: "complete" | "partial";
    readinessState: "backfilling" | "failed" | "pending" | "ready" | "verifying";
    summaries: Array<{
      eventId: string;
      exhausted: number;
      origin?: { href: string; label: string; opens?: boolean };
      queued: number;
      retrying: number;
      sending: number;
      sent: number;
      skipped: number;
      total: number;
      updatedAt: number;
    }>;
  };
  markNotificationRead: PortalWorkspaceState["markNotificationRead"];
  notifications: PortalNotificationRow[];
  notificationsLoading?: boolean;
  removeNotification: PortalWorkspaceState["removeNotification"];
  /** This person may see the email log, also while `emailDeliverySummaries` is on its way. */
  showsEmailDelivery?: boolean;
}

export interface PortalLeaveBalanceRow {
  availableDays?: number;
  fiscalYear?: string;
  leaveType: string;
}

export interface PortalLeaveListRow {
  canApproveFinal?: boolean;
  canApproveHead?: boolean;
  canApproveHr?: boolean;
  canReject?: boolean;
  department?: string;
  endDate?: string;
  headReviewerRole?: string;
  headReviewStatus?: string;
  hrReviewStatus?: string;
  id: Key;
  leaveType?: string;
  reason?: string;
  staffId?: string;
  staffName?: string;
  startDate?: string;
  status?: string;
}

export interface LeaveViewProps {
  access: PortalAccessSlice & { staffId?: string };
  decideLeave: PortalWorkspaceState["decideLeave"];
  deleteItem: PortalDeleteHandler;
  filtersActive?: boolean;
  has: PortalPermissionChecker;
  leaveBalances?: PortalLeaveBalanceRow[];
  openModal: PortalModalOpener;
  removeLeave: PortalWorkspaceState["removeLeave"];
  rows: PortalLeaveListRow[] | undefined;
  staff?: Array<{ id: string; name: string }>;
}

export interface PortalStaffSettingsRow {
  active?: boolean;
  confirmationDate?: string;
  department?: string;
  email: string;
  emailAlertRoles?: string[];
  employmentStatus?: string;
  function?: string;
  id: Key;
  joiningDate?: string;
  leaveHeadApproverId?: string;
  leaveHeadApproverName?: string;
  leavePolicyGroup?: string;
  location?: string;
  marriageLeaveUsed?: boolean;
  maternityEventsUsed?: number;
  mobile?: string;
  name: string;
  onboardingStatus?: string;
  paternityEventsUsed?: number;
  reportingManagerName?: string;
  reportingManagerStaffId?: string;
  roles: string[];
}

export interface SettingsViewProps {
  access?: PortalAccessSlice;
  deleteItem: PortalDeleteHandler;
  dropdowns: Record<string, string[]>;
  openModal: PortalModalOpener;
  removeStaff: PortalWorkspaceState["removeStaff"];
  search: string;
  staff: PortalStaffSettingsRow[];
  startStaffOnboarding: PortalWorkspaceState["startStaffOnboarding"];
}
