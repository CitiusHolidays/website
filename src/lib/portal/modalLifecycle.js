import {
  applyJobCardLink,
  applyPnrLink,
  applyQueryLink,
  applyTravellerLink,
} from "@/lib/portal/entityModalLinks";
import { isCementScopedUser } from "@/lib/portal/permissions";
import { proposalLinkedQueryIds } from "@/lib/portal/proposalLinks";
import { ownersSeen } from "./ownersSeen";

export const JOB_CARD_MODALS = new Set([
  "traveller",
  "pnr",
  "ticket",
  "seat",
  "invoice",
  "expense",
]);

/**
 * @typedef {{ id: string, queryId?: string, queryIds?: string[], updatedAt?: string | number | Date }} LinkedProposal
 */

/** Why no Job Card can be opened for the chosen Query, in the form and when it is saved. */
export const OFFER_BLOCKERS = {
  missing:
    "This order has no Confirmed Offer saved, so no Job Card can be opened for it. Tell an Admin, so a developer can repair it.",
  unconfirmed:
    "This order is not confirmed by Sales yet, so you cannot open a Job Card for it. Ask Sales.",
  unreadable:
    "This Query was deleted or is not open to you, so you cannot open a Job Card for it. Ask Sales.",
};

/** The server opens a Job Card on the same two statuses (convex/crm/jobCardCreation.ts). */
const isConfirmed = ({ contractingStatus, salesStatus }) =>
  [contractingStatus, salesStatus].includes("Order Confirmed");

function focusedCreationQuery(queryId, queries, focusedQueryDetail) {
  if (!focusedQueryDetail) {
    return queries.find((query) => query.id === queryId);
  }
  return focusedQueryDetail.id === queryId && focusedQueryDetail.row?.id === queryId
    ? focusedQueryDetail.row
    : undefined;
}

/** Where a Query stands on its way to a Job Card. One that cannot be read says nothing of its offer. */
function offerState(query) {
  if (!query || query.confirmedOffer === undefined) {
    return "loading";
  }
  if (!isConfirmed(query)) {
    return "unconfirmed";
  }
  return query.confirmedOffer ? "ready" : "missing";
}

function waitingPatch(form, state) {
  if (form._confirmedOfferState === state) {
    return null;
  }
  return state === "loading"
    ? { _confirmedOfferState: state }
    : { _confirmedOfferState: state, approxMargin: "", profitPerPax: "", proposalId: "" };
}

/**
 * @param {{ form: Record<string, any>, modal: string | null, proposals?: LinkedProposal[], queries?: Record<string, any>[], focusedQueryDetail?: { id: string, row?: Record<string, any> | null } | null }} args
 */
export function jobCardProposalLinkPatch({ form, modal, queries = [], focusedQueryDetail }) {
  if (modal !== "jobCard" || form.entityId || !form.queryId) {
    return null;
  }
  const linkedQuery = focusedCreationQuery(form.queryId, queries, focusedQueryDetail);
  const isGone = focusedQueryDetail?.id === form.queryId && focusedQueryDetail.row === null;
  const state = isGone ? "unreadable" : offerState(linkedQuery);
  if (state !== "ready") {
    return waitingPatch(form, state);
  }
  if (form._confirmedOfferQueryId === form.queryId) {
    return form._confirmedOfferState === "ready"
      ? null
      : {
          _confirmedOfferState: "ready",
          approxMargin: String(linkedQuery.confirmedOffer.approxMargin ?? ""),
          profitPerPax: String(linkedQuery.confirmedOffer.profitPerPax),
          proposalId: linkedQuery.confirmedOffer.proposalId,
        };
  }
  const patch = applyQueryLink(form, linkedQuery);
  patch._confirmedOfferQueryId = form.queryId;
  patch._confirmedOfferState = "ready";
  patch.proposalId = linkedQuery.confirmedOffer.proposalId;
  if (linkedQuery.queryCode) {
    patch._linkedRecordId = form.queryId;
    patch._linkedRecordLabel = `${linkedQuery.queryCode} - ${linkedQuery.clientName}`;
  }
  const changedPatch = Object.fromEntries(
    Object.entries(patch).filter(([field, value]) => form[field] !== value)
  );
  return Object.keys(changedPatch).length > 0 ? changedPatch : null;
}

/** A Job Card has its Query's code only for a person who can see that Query. */
function linkedQueryLabel({ clientName, queryCode }) {
  if (!queryCode) {
    return clientName ? `Query for ${clientName}` : "";
  }
  return clientName ? `${queryCode} - ${clientName}` : queryCode;
}

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: this adapter maps three focused entity contracts explicitly.
export function createFocusedEditModalForm(type, detail) {
  if (type === "query") {
    return {
      _contractingOwnerName: detail.contractingOwnerName || "",
      _savedSalesOwnerName: detail.salesOwnerName || "",
      _submittedToContractingAt: detail.submittedToContractingAt || "",
      _ticketingOwnerId: detail.ticketingOwnerId || "",
      batchingNotes: detail.batchingNotes || "",
      budgetAmount: String(detail.budgetAmount || ""),
      clientName: detail.clientName || "",
      contactMobile: detail.contactMobile || "",
      contactPerson: detail.contactPerson || "",
      destination: detail.destination || "",
      entityId: detail.id,
      notes: detail.notes || "",
      paxCount: String(detail.paxCount || 1),
      queryType: detail.queryType || "MICE",
      salesOwnerName: detail.salesOwnerName || "",
      source: detail.source || "",
      staffId: detail.contractingOwnerId || "",
      ticketingScope: detail.ticketingScope || "",
      travelEndDate: detail.travelEndDate || "",
      travelInBatches: detail.travelInBatches ? "Yes" : "No",
      travelStartDate: detail.travelStartDate || "",
      travelType: detail.travelType || "International Travel",
    };
  }
  if (type === "proposal") {
    return {
      airfarePerPax: String(detail.airfarePerPax ?? ""),
      clientName: detail.clientName || "",
      entityId: detail.id,
      itinerarySummary: detail.itinerarySummary || "",
      landCostPerPax: String(detail.landCostPerPax ?? ""),
      paxCount: String(detail.query?.paxCount ?? 1),
      queryId: detail.queryId || "",
      queryIds: proposalLinkedQueryIds(detail),
      sellingPrice: String(detail.sellingPrice ?? ""),
      taxRate:
        detail.taxRate === null || detail.taxRate === undefined ? "" : String(detail.taxRate),
      visaCostPerPax: String(detail.visaCostPerPax ?? ""),
    };
  }
  if (type === "jobCard") {
    return {
      _linkedRecordId: detail.queryId || "",
      _linkedRecordLabel: linkedQueryLabel(detail),
      clientName: detail.clientName || "",
      confirmedPax: String(detail.confirmedPax || 1),
      destination: detail.destination || "",
      entityId: detail.id,
      proposalId: detail.proposalId || "",
      queryId: detail.queryId || "",
      roomCount: String(detail.roomCount || ""),
      tourManagerName: detail.tourManagerName || "",
      travelEndDate: detail.travelEndDate || "",
      travelStartDate: detail.travelStartDate || "",
    };
  }
  return null;
}

function initializeProposalSelection(next, type) {
  if (type === "proposal") {
    if (!Array.isArray(next.queryIds)) {
      next.queryIds = next.queryId ? [next.queryId] : [];
    }
    next.queryId = next.queryIds[0] || next.queryId || "";
  }
}

function applyInitialQueryLink(next, type, queries) {
  if (next.queryId && (type === "jobCard" || type === "proposal")) {
    const linkedQuery = queries.find((query) => query.id === next.queryId);
    if (linkedQuery) {
      Object.assign(next, applyQueryLink(next, linkedQuery, { onlyEmpty: true }));
    }
    if (type === "jobCard" && linkedQuery?.confirmedOffer) {
      next.proposalId = linkedQuery.confirmedOffer.proposalId;
      next._confirmedOfferQueryId = next.queryId;
      next._confirmedOfferState = "ready";
    }
  }
}

function applyInitialJobCardLink(next, type, jobCards, jobCardFilter) {
  if (
    JOB_CARD_MODALS.has(type) &&
    !next.jobCardId &&
    !next.travellerId &&
    !next.pnrId &&
    !(type === "expense" && next.expenseType === "office")
  ) {
    const filteredJob = jobCards.find((job) => job.id === jobCardFilter);
    if (filteredJob) {
      Object.assign(next, applyJobCardLink(next, filteredJob, type, { onlyEmpty: true }));
    }
  }
  if (JOB_CARD_MODALS.has(type) && !next.jobCardId && jobCards?.length === 1) {
    Object.assign(next, applyJobCardLink(next, jobCards[0], type, { onlyEmpty: true }));
  }
  if (JOB_CARD_MODALS.has(type) && next.jobCardId) {
    const linkedJob = jobCards.find((job) => job.id === next.jobCardId);
    if (linkedJob) {
      Object.assign(next, applyJobCardLink(next, linkedJob, type, { onlyEmpty: true }));
    }
  }
}

function applyInitialTravellerLink(next, type, travellers) {
  if (next.travellerId && ["ticket", "seat"].includes(type)) {
    const linkedTraveller = travellers.find((traveller) => traveller.id === next.travellerId);
    if (linkedTraveller) {
      Object.assign(next, applyTravellerLink(next, linkedTraveller, type, { onlyEmpty: true }));
    }
  }
}

function applyInitialPnrLink(next, type, pnrs) {
  if (next.pnrId && ["ticket", "seat"].includes(type)) {
    const linkedPnr = pnrs.find((pnr) => pnr.id === next.pnrId);
    if (linkedPnr) {
      Object.assign(next, applyPnrLink(next, linkedPnr, type, { onlyEmpty: true }));
    }
  }
}

function applyInitialQueryDefaults(next, type, initial, access) {
  if (type === "query" && !initial.queryType && isCementScopedUser(access)) {
    next.queryType = "Cement";
  }
}

function applyInitialTeamAssignment(next, type, queries) {
  if (type === "assignQueryTeams" && next.queryId) {
    const linkedQuery = queries.find((query) => query.id === next.queryId);
    if (linkedQuery) {
      if (linkedQuery.contractingOwnerId) {
        next.staffId = linkedQuery.contractingOwnerId;
      }
      if (linkedQuery.ticketingOwnerId) {
        next.ticketingStaffId = linkedQuery.ticketingOwnerId;
      }
      if (linkedQuery.ticketingScope) {
        next.ticketingScope = linkedQuery.ticketingScope;
      }
    }
  }
}

export function createInitialModalForm({
  type,
  initial = {},
  initialForm,
  queries = [],
  jobCards = [],
  jobCardFilter = "",
  travellers = [],
  pnrs = [],
  access,
}) {
  const next = {
    ...initialForm,
    ...initial,
    ...ownersSeen(
      type,
      type.startsWith("assignQuery") || type === "assignContracting" ? queries : jobCards,
      initial._owners
    ),
  };
  initializeProposalSelection(next, type);
  // A saved record's blanks are its own. Filling them here would store the filled value on Save.
  if (!next.entityId) {
    applyInitialQueryLink(next, type, queries);
    applyInitialJobCardLink(next, type, jobCards, jobCardFilter);
    applyInitialTravellerLink(next, type, travellers);
    applyInitialPnrLink(next, type, pnrs);
  }
  applyInitialQueryDefaults(next, type, initial, access);
  applyInitialTeamAssignment(next, type, queries);
  if (type === "salesDecision") {
    next._savedApproxMargin = next.approxMargin;
  }
  return next;
}
