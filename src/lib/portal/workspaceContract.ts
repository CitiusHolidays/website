import type { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";

export type PortalPermission = (typeof P)[keyof typeof P];

export const TRAVEL_BATCH_MODAL = "travelBatch";

export const SPREADSHEET_MODALS = [
  "passengerImport",
  "flightImport",
  "passengerExport",
  "flightExport",
  "travellerImport",
  "travellerExport",
  "roomingImport",
  "roomingExport",
  "passportImport",
  "passportExport",
  "insuranceExport",
  "passportExceptionsExport",
  "visaImport",
  "visaExport",
] as const;

/** What a delete command removes, by the id it is sent. */
const DELETED_RECORDS = {
  approvalId: "approval",
  expenseId: "expense",
  hotelId: "hotel",
  invoiceId: "invoice",
  jobCardId: "Job Card",
  leaveId: "leave",
  pnrId: "PNR",
  proposalId: "Proposal",
  queryId: "Query",
  seatAllocationId: "seat",
  staffId: "staff member",
  ticketId: "ticket",
  tourManagerId: "tour manager",
  travellerId: "traveller",
  visaRecordId: "visa record",
} as const;

/** The arguments of a delete command: the id of one of the records above. */
export type DeleteArgs = { [IdField in keyof typeof DELETED_RECORDS]?: string };

/** The title of the question before Delete. Its text says which record of that kind goes. */
export function deleteQuestionTitle(args: DeleteArgs) {
  const [, noun = "record"] =
    Object.entries(DELETED_RECORDS).find(([idField]) => idField in args) ?? [];
  return `Delete this ${noun}?`;
}

/** Dialogs that show files and save nothing of their own. */
export const READ_ONLY_MODALS = [
  "queryAttachments",
  "proposalAttachments",
  "proposalFinalizedPdf",
] as const;

export const COMMERCIAL_FILES_MODAL = "commercialFiles";

export type SpreadsheetModalId = (typeof SPREADSHEET_MODALS)[number];

export const INITIAL_FORM = {
  ageGroup: "",
  airfarePerPax: "",
  airline: "",
  amount: "",
  appointmentDate: "",
  approvalId: "",
  approvalStatus: "Rejected",
  approxMargin: "",
  arrivingEarly: "No",
  batchingNotes: "",
  batchReference: "",
  biometricAppointmentDate: "",
  budgetAmount: "",
  cabinClass: "Economy",
  cardAmount: "",
  cashAmount: "",
  category: "",
  checkInDate: "",
  checkOutDate: "",
  city: "",
  clientName: "",
  confirmationDate: "",
  confirmedPax: "1",
  contactMobile: "",
  contactNo: "",
  contactPerson: "",
  contractingAirlinesCost: "",
  contractingLandCost: "",
  contractingOwnerId: "",
  contractingOwnerName: "",
  contractingStatus: "Proposal in progress",
  contractingVisaCost: "",
  costPrice: "",
  currency: "INR",
  decisionNote: "",
  department: "",
  destination: "",
  domesticTravelRequired: "No",
  dueDate: "",
  email: "",
  emailAlertRoles: [],
  employmentStatus: "Confirmed",
  endDate: "",
  entityId: "",
  epayAmount: "",
  expectedAmount: "",
  expenseDate: "",
  expenseId: "",
  expenseType: "jobCard",
  extensionOfTour: "No",
  fareType: "",
  flightGroupId: "",
  foodPreference: "Veg",
  fullName: "",
  gender: "",
  givenName: "",
  guardianTravellerId: "",
  guestCompanions: "",
  guestType: "Employee",
  hotelAllocation: "",
  hotelName: "",
  initialGuardianTravellerIds: "",
  initialParentalConsent: "pending",
  initialParentalConsentNote: "",
  invoiceNumber: "",
  itinerarySummary: "",
  jobCardId: "",
  joiningDate: "",
  landCostPerPax: "",
  leadStage: "Inquiry",
  leaveHeadApproverId: "",
  leavePolicyGroup: "",
  leaveType: "Casual",
  location: "",
  lostReason: "Price",
  marketingConsent: "not_recorded",
  marketingConsentNote: "",
  marriageLeaveUsed: false,
  maternityEventsUsed: "0",
  mobile: "",
  notes: "",
  operationsOwnerId: "",
  operationsOwnerName: "",
  ownerName: "",
  paidBy: "",
  parentalConsent: "pending",
  parentalConsentNote: "",
  parentalConsentReceivedAt: "",
  parentalConsentRecordedByName: "",
  particulars: "",
  passportStatus: "Pending",
  paternityEventsUsed: "0",
  paxCount: "1",
  paymentType: "Company Paid",
  pnrCode: "",
  pnrId: "",
  proposalId: "",
  queryCode: "",
  queryId: "",
  queryIds: [],
  queryType: "MICE",
  reason: "",
  receivedAmount: "",
  rejectAs: "",
  reportingManagerName: "",
  reportingManagerStaffId: "",
  roomCount: "",
  roomType: "Twin",
  route: "",
  salesDecision: "Proposal in discussion",
  salesOwnerName: "",
  salesOwnerStaffId: "",
  salesStatus: "Proposal in discussion",
  seatNumber: "",
  seatPreference: "",
  seatStatus: "Assigned",
  secondGuardianTravellerId: "",
  sellingPrice: "",
  source: "Client",
  staffActive: true,
  staffEmail: "",
  staffFunction: "",
  staffId: "",
  staffName: "",
  staffRoles: ["Sales"],
  startDate: "",
  status: "Pending",
  surname: "",
  taxRate: "",
  ticketingOwnerId: "",
  ticketingOwnerName: "",
  ticketingScope: "",
  ticketingStaffId: "",
  ticketNumber: "",
  ticketStatus: "Issued",
  ticketType: "FIT Ticket",
  totalSeats: "1",
  tourManagerName: "",
  travelBatchId: "",
  travelDate: "",
  travelEndDate: "",
  travelHub: "",
  travelInBatches: "No",
  travellerId: "",
  travelStartDate: "",
  travelType: "International Travel",
  visaCostPerPax: "",
  visaRecordId: "",
  visaRequired: "Yes",
  visaStatus: "Checklist Shared",
};

type InitialPortalFormState = typeof INITIAL_FORM;

export type PortalFormState = Omit<
  InitialPortalFormState,
  "emailAlertRoles" | "queryIds" | "staffRoles"
> & {
  emailAlertRoles: string[];
  queryIds: string[];
  staffRoles: string[];
};

export interface TravelBatchOwnerSource {
  batchReference?: string;
  confirmedPax?: number | string;
  contractingOwnerId?: string;
  contractingOwnerName?: string;
  destination?: string;
  id?: string;
  jobCardId?: string;
  jobCode?: string;
  operationsOwnerId?: string;
  operationsOwnerName?: string;
  roomCount?: number | string;
  status?: string;
  ticketingOwnerId?: string;
  ticketingOwnerName?: string;
  tourManagerName?: string;
  travelEndDate?: string;
  travelStartDate?: string;
}

export type TravelBatchModalInitial = Partial<
  Pick<
    PortalFormState,
    | "batchReference"
    | "confirmedPax"
    | "contractingOwnerId"
    | "contractingOwnerName"
    | "destination"
    | "entityId"
    | "jobCardId"
    | "operationsOwnerId"
    | "operationsOwnerName"
    | "roomCount"
    | "status"
    | "ticketingOwnerId"
    | "ticketingOwnerName"
    | "tourManagerName"
    | "travelEndDate"
    | "travelStartDate"
  >
> & { _linkedRecordId?: string; _linkedRecordLabel?: string };

function travelBatchOwnerInitial(source: TravelBatchOwnerSource): TravelBatchModalInitial {
  return {
    confirmedPax: String(source.confirmedPax ?? ""),
    contractingOwnerId: source.contractingOwnerId || "",
    contractingOwnerName: source.contractingOwnerName || "",
    destination: source.destination || "",
    operationsOwnerId: source.operationsOwnerId || "",
    operationsOwnerName: source.operationsOwnerName || "",
    roomCount: String(source.roomCount ?? ""),
    status: source.status || "Open",
    ticketingOwnerId: source.ticketingOwnerId || "",
    ticketingOwnerName: source.ticketingOwnerName || "",
    tourManagerName: source.tourManagerName || "",
    travelEndDate: source.travelEndDate || "",
    travelStartDate: source.travelStartDate || "",
  };
}

export function buildTravelBatchModalInitial({
  job,
  batch,
}: {
  job?: TravelBatchOwnerSource;
  batch?: TravelBatchOwnerSource;
} = {}): TravelBatchModalInitial {
  if (batch) {
    return {
      ...travelBatchOwnerInitial(batch),
      _linkedRecordId: batch.jobCardId,
      _linkedRecordLabel: job?.jobCode || "",
      batchReference: batch.batchReference || "",
      entityId: batch.id,
      jobCardId: batch.jobCardId,
    };
  }
  if (job) {
    return {
      ...travelBatchOwnerInitial(job),
      jobCardId: job.id,
    };
  }
  return {};
}

export function formatTravelBatchOwnerSummary(batch: TravelBatchOwnerSource): string {
  const owners = [
    batch.contractingOwnerName,
    batch.operationsOwnerName,
    batch.ticketingOwnerName,
  ].filter(Boolean);
  return owners.length > 0 ? owners.join(" · ") : "Unassigned";
}
