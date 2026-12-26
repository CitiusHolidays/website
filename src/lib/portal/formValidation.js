import { PARENTAL_CONSENT_NOTE_MAX_LENGTH } from "@convex/crm/travellerGuardianPolicy";
import { PORTAL_PERMISSIONS as P, TICKETING_SCOPE_OPTIONS } from "@/lib/portal/constants";
import { getDateRangeError } from "@/lib/portal/dateValidation";
import { canHeadAssignQueryTeams, isSalesQueryAssigner } from "@/lib/portal/permissions";
import {
  isProposalPricingComplete,
  PROPOSAL_HANDOFF_TO_SALES_ERROR,
} from "@/lib/portal/proposalPricing";
import { getExpenseSplitTotal } from "@/lib/portal/workflow";

/**
 * @typedef {{ access?: unknown, has?: (permission: string) => boolean, jobCardModals?: ReadonlySet<string> }} ModalFormDeps
 */

const GUEST_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class PortalValidationError extends Error {
  /**
   * @param {string} field
   * @param {string} message
   * @param {Record<string, string>} [fields] Every field that needs attention, this one included.
   */
  constructor(field, message, fields = { [field]: message }) {
    super(message);
    this.name = "PortalValidationError";
    this.field = field;
    this.fields = fields;
  }
}

export function isPortalValidationError(error) {
  return error instanceof PortalValidationError;
}

/** Collects what a form needs, so that one save can show all of it. The first note on a field wins. */
function createProblems() {
  const fields = {};
  let form = "";
  return {
    field: (name, message) => {
      fields[name] ??= message;
    },
    fields,
    /** For what no single field can put right. */
    form: (message) => {
      form ||= message;
    },
    formMessage: () => form,
  };
}

const text = (value) => String(value ?? "").trim();

function requireText(problems, form, field, message) {
  if (!text(form[field])) {
    problems.field(field, message);
  }
}

const MAX_QUERY_NOTES_WORDS = 30;
const WORD_SPLIT_RE = /\s+/;

function countWords(value) {
  const trimmed = text(value);
  return trimmed ? trimmed.split(WORD_SPLIT_RE).length : 0;
}

function requirePositiveInt(
  problems,
  form,
  field,
  label,
  message = `${label} must be at least 1.`
) {
  const parsed = Number(form[field]);
  if (!Number.isFinite(parsed) || parsed < 1) {
    problems.field(field, message);
  }
}

function refuseNegative(problems, form, field, label) {
  const value = form[field];
  if (value === "" || value === null || value === undefined) {
    return;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    problems.field(field, `${label} cannot be negative.`);
  }
}

/** The note goes under the end date, the later of the two to be filled in. */
function requireDateOrder(problems, form, startField, endField, labels) {
  const message = getDateRangeError(form[startField], form[endField], labels);
  if (message) {
    problems.field(endField, message);
  }
}

function refuseUnknownTicketingScope(problems, form) {
  const scope = text(form.ticketingScope);
  if (scope && !TICKETING_SCOPE_OPTIONS.includes(scope)) {
    problems.field("ticketingScope", "Select a valid Ticketing Scope.");
  }
}

function validateQuery(form, problems) {
  requireText(problems, form, "clientName", "Enter a Client / Company.");
  requirePositiveInt(problems, form, "paxCount", "No. of Pax", "Enter No. of Pax as 1 or more.");
  if (countWords(form.notes) > MAX_QUERY_NOTES_WORDS) {
    problems.field("notes", `Notes must be ${MAX_QUERY_NOTES_WORDS} words or fewer.`);
  }
  requireDateOrder(problems, form, "travelStartDate", "travelEndDate", {
    endLabel: "Travel Date To",
    startLabel: "Travel Date From",
  });
  refuseNegative(problems, form, "budgetAmount", "Budget per Person (INR, pre-tax)");
  if (form.entityId) {
    return; // Assign changes the Contracting SPOC and Ticketing Scope of a saved Query.
  }
  refuseUnknownTicketingScope(problems, form);
  const contractingStaffId = text(form.staffId);
  const ticketingScope = text(form.ticketingScope);
  if (contractingStaffId && !ticketingScope) {
    problems.field("ticketingScope", "Select a Ticketing Scope.");
  }
  if (!contractingStaffId && ticketingScope) {
    problems.field("staffId", "Select a Contracting SPOC.");
  }
}

function validateTripSize(form, problems) {
  requirePositiveInt(problems, form, "confirmedPax", "Confirmed pax");
  refuseNegative(problems, form, "roomCount", "Room count");
  requireDateOrder(problems, form, "travelStartDate", "travelEndDate", {
    endLabel: "Travel end date",
    startLabel: "Travel start date",
  });
}

function validateTravelBatch(form, problems) {
  requireText(problems, form, "jobCardId", "Select a job card.");
  validateTripSize(form, problems);
}

function validateJobCard(form, problems) {
  if (!form.entityId) {
    requireText(problems, form, "queryId", "Select a confirmed query before opening a job card.");
    if (form._confirmedOfferState !== "ready") {
      problems.form("A Confirmed Offer is required before opening a job card.");
    }
  }
  validateTripSize(form, problems);
}

function validateTraveller(form, problems) {
  const email = text(form.email);
  if (email && !GUEST_EMAIL_PATTERN.test(email)) {
    problems.field("email", "Enter a valid email address.");
  }
  if (form.marketingConsent === "granted") {
    requireText(
      problems,
      form,
      "marketingConsentNote",
      "Record consent evidence before marking promotional permission granted."
    );
  }
  if (
    form.ageGroup === "minor" &&
    form.parentalConsent === "received" &&
    text(form.parentalConsentNote).length > PARENTAL_CONSENT_NOTE_MAX_LENGTH
  ) {
    problems.field(
      "parentalConsentNote",
      `Keep the consent note to ${PARENTAL_CONSENT_NOTE_MAX_LENGTH} characters or fewer.`
    );
  }
  requireText(problems, form, "fullName", "Traveller name is required.");
}

function validateVisa(form, problems) {
  requireText(problems, form, "visaRecordId", "Select a visa record.");
}

function validateVisaCreate(form, problems) {
  requireText(problems, form, "travellerId", "Select a traveller.");
}

function validateSeat(form, problems) {
  requireText(problems, form, "seatNumber", "Seat number is required.");
}

function validateTourManager(form, problems) {
  requireText(problems, form, "jobCardId", "Select a job card.");
  if (!text(form.tourManagerName)) {
    requireText(problems, form, "staffId", "Select a tour manager.");
  }
}

function validateInvoice(form, problems) {
  requireText(problems, form, "invoiceNumber", "Invoice number is required.");
  refuseNegative(problems, form, "expectedAmount", "Expected amount");
  refuseNegative(problems, form, "receivedAmount", "Received amount");
}

function validateAssignJobCardCreator(form, problems) {
  requireText(problems, form, "queryId", "Select a confirmed query.");
  requireText(
    problems,
    form,
    "staffId",
    "Select the Accounts person who will create the job card."
  );
}

function validateProposalCollaborator(form, problems) {
  if (!text(form.entityId)) {
    requireText(problems, form, "proposalId", "Select a proposal.");
  }
  requireText(problems, form, "staffId", "Select a collaborator.");
}

function validateJobCardCollaborator(form, problems) {
  if (!text(form.entityId)) {
    requireText(problems, form, "jobCardId", "Select a job card.");
  }
  requireText(problems, form, "staffId", "Select a collaborator.");
}

function validateHotel(form, problems) {
  requireText(problems, form, "hotelName", "Hotel name is required.");
  requireDateOrder(problems, form, "checkInDate", "checkOutDate", {
    endLabel: "Check-out date",
    startLabel: "Check-in date",
  });
}

function validateLeaveCreate(form, problems) {
  requireText(problems, form, "startDate", "Enter Start Date.");
  requireText(problems, form, "endDate", "Enter End Date.");
  requireDateOrder(problems, form, "startDate", "endDate", {
    endLabel: "Leave end date",
    startLabel: "Leave start date",
  });
  requireText(problems, form, "reason", "Reason is required.");
}

function validateAssignContracting(form, problems) {
  requireText(problems, form, "queryId", "Select a query.");
  requireText(problems, form, "staffId", "Select a contracting SPOC.");
}

function validateAssignQueryTicketing(form, problems) {
  requireText(problems, form, "queryId", "Select a query.");
  if (!text(form.ticketingStaffId ?? form.staffId)) {
    problems.field("ticketingStaffId", "Select a ticketing SPOC.");
  }
}

function validateAssignQueryTeams(form, problems, deps) {
  requireText(problems, form, "queryId", "Select a query.");
  const access = deps.access || {};
  const salesInitial = isSalesQueryAssigner(access) && !canHeadAssignQueryTeams(access);

  if (salesInitial) {
    requireText(problems, form, "staffId", "Select a Contracting SPOC.");
    requireText(problems, form, "ticketingScope", "Select a Ticketing Scope.");
    if (text(form.ticketingStaffId)) {
      problems.form("Only heads can assign ticketing SPOCs.");
    }
  } else if (!(text(form.staffId) || text(form.ticketingStaffId) || text(form.ticketingScope))) {
    problems.form("Select a contracting SPOC, ticketing SPOC, or Ticketing Scope.");
  }

  refuseUnknownTicketingScope(problems, form);
}

function validateAssignJobCardOwner(form, problems) {
  requireText(problems, form, "jobCardId", "Select a job card.");
  requireText(problems, form, "staffId", "Select a team member.");
}

function validateSalesDecision(form, problems) {
  const decision = form.salesDecision || form.salesStatus || "Proposal in discussion";
  if (decision === "Order Lost") {
    requireText(problems, form, "lostReason", "Select a lost reason.");
    if (form.lostReason === "Other") {
      requireText(problems, form, "lostReasonOther", "Enter the other lost reason.");
    }
  }
  if (decision === "Order Confirmed") {
    requireText(problems, form, "proposalId", "Select the handed-off Proposal revision.");
    const revision = Number(form.proposalRevision);
    if (!(Number.isSafeInteger(revision) && revision > 0)) {
      problems.field("proposalId", "Select the exact handed-off Proposal revision.");
    }
  }
  const confirmed = [decision, form.salesStatus, form.contractingStatus].includes(
    "Order Confirmed"
  );
  if (confirmed && text(form._savedApproxMargin)) {
    requireText(
      problems,
      form,
      "approxMargin",
      "Enter the margin. A saved margin can be changed, but not removed."
    );
  }
}

function validatePnr(form, problems) {
  requireText(problems, form, "pnrCode", "PNR code is required.");
  requirePositiveInt(problems, form, "totalSeats", "Total seats");
}

function validateExpense(form, problems) {
  if (form.expenseType === "jobCard") {
    requireText(problems, form, "jobCardId", "Select Job Card.");
  }
  requireText(problems, form, "expenseDate", "Enter Expense Date.");
  requireText(problems, form, "category", "Select Category.");
  requireText(problems, form, "paidBy", "Enter Paid By.");
  refuseNegative(problems, form, "cardAmount", "Card Amount");
  refuseNegative(problems, form, "cashAmount", "Cash Amount");
  refuseNegative(problems, form, "epayAmount", "E-Pay Amount");
  const total = getExpenseSplitTotal({
    cardAmount: form.cardAmount,
    cashAmount: form.cashAmount,
    epayAmount: form.epayAmount,
  });
  const negative = ["cardAmount", "cashAmount", "epayAmount"].some((name) => problems.fields[name]);
  if (total <= 0 && !negative) {
    problems.field("cardAmount", "Enter at least one expense amount greater than zero.");
  }
}

function validateProposal(form, problems) {
  const linked = Array.isArray(form.queryIds) && form.queryIds.length > 0;
  if (!(linked || form.queryId)) {
    problems.field("queryIds", "Select at least one linked query.");
  }
  refuseNegative(problems, form, "landCostPerPax", "Land cost per pax");
  refuseNegative(problems, form, "airfarePerPax", "Airfare per pax");
  refuseNegative(problems, form, "visaCostPerPax", "Visa cost per pax");
  refuseNegative(problems, form, "sellingPrice", "Selling price");
  refuseNegative(problems, form, "taxRate", "Tax rate");
}

function validateProposalHandoff(form, problems) {
  if (!isProposalPricingComplete(form)) {
    problems.form(PROPOSAL_HANDOFF_TO_SALES_ERROR);
  }
}

function validateStaff(form, problems) {
  requireText(problems, form, "staffEmail", "Email is required.");
  requireText(problems, form, "staffName", "Name is required.");
}

function validateQueryStatus(form, problems, deps) {
  const has = deps.has || (() => false);
  if (has(P.MANAGE_CONTRACTING)) {
    refuseNegative(problems, form, "contractingLandCost", "Land cost");
    refuseNegative(problems, form, "contractingAirlinesCost", "Airlines cost");
    refuseNegative(problems, form, "contractingVisaCost", "Visa cost");
  }
}

function validateApprovalDecision(form, problems) {
  const status = form.approvalStatus;
  if (status === "Rejected" || status === "Needs Info") {
    requireText(
      problems,
      form,
      "decisionNote",
      "A decision note is required when rejecting or requesting details."
    );
  }
}

function validateExpenseReject(form, problems) {
  requireText(problems, form, "decisionNote", "Say why this expense is rejected.");
}

const MODAL_VALIDATORS = {
  addJobCardCollaborator: validateJobCardCollaborator,
  addProposalCollaborator: validateProposalCollaborator,
  approvalDecide: validateApprovalDecision,
  assignContracting: validateAssignContracting,
  assignContractingOwner: validateAssignJobCardOwner,
  assignJobCardCreator: validateAssignJobCardCreator,
  assignOperationsOwner: validateAssignJobCardOwner,
  assignQueryTeams: validateAssignQueryTeams,
  assignQueryTicketing: validateAssignQueryTicketing,
  assignTicketingOwner: validateAssignJobCardOwner,
  expense: validateExpense,
  expenseReject: validateExpenseReject,
  hotel: validateHotel,
  invoice: validateInvoice,
  jobCard: validateJobCard,
  leave_create: validateLeaveCreate,
  pnr: validatePnr,
  proposal: validateProposal,
  proposalHandoff: validateProposalHandoff,
  query: validateQuery,
  queryStatus: validateQueryStatus,
  removeJobCardCollaborator: validateJobCardCollaborator,
  removeProposalCollaborator: validateProposalCollaborator,
  salesDecision: validateSalesDecision,
  seat: validateSeat,
  staff: validateStaff,
  tourManager: validateTourManager,
  travelBatch: validateTravelBatch,
  traveller: validateTraveller,
  visa: validateVisa,
  visa_create: validateVisaCreate,
};

/**
 * @param {string} modal
 * @param {Record<string, unknown>} form
 * @param {ModalFormDeps} deps
 */
function modalFormProblems(modal, form, deps) {
  const problems = createProblems();
  MODAL_VALIDATORS[modal]?.(form, problems, deps);
  return problems;
}

/**
 * What each field of a form still needs, by field name.
 * @param {string} modal
 * @param {Record<string, unknown>} form
 * @param {ModalFormDeps} [deps]
 * @returns {Record<string, string>}
 */
export function modalFieldProblems(modal, form, deps = {}) {
  return modalFormProblems(modal, form, deps).fields;
}

/**
 * Client-side validation before portal modal mutations run.
 * @param {string} modal
 * @param {Record<string, unknown>} form
 * @param {ModalFormDeps} [deps]
 */
export function validateModalForm(modal, form, deps = {}) {
  const problems = modalFormProblems(modal, form, deps);
  const [first] = Object.entries(problems.fields);
  if (first) {
    throw new PortalValidationError(first[0], first[1], problems.fields);
  }
  if (problems.formMessage()) {
    throw new Error(problems.formMessage());
  }
}
