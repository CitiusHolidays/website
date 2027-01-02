import { changedParts, hasParts } from "@convex/lib/expenseForm";
import {
  CONTRACTING_STATUSES,
  PAYMENT_TERMS_BY_QUERY_TYPE,
  PIPELINE_STAGES,
  TICKET_STATUSES,
  VISA_STATUSES,
} from "./constants";

export function getPaymentTermForQueryType(queryType) {
  return (
    PAYMENT_TERMS_BY_QUERY_TYPE[queryType] || {
      maxAdvancePercent: 100,
      minAdvancePercent: 70,
    }
  );
}

export function getPipelineStage(query) {
  if (query?.salesStatus === "Order Lost" || query?.contractingStatus === "Order Lost") {
    return "Order Lost";
  }
  if (query?.salesStatus === "Order Confirmed" || query?.contractingStatus === "Order Confirmed") {
    return "Order Confirmed";
  }
  if (CONTRACTING_STATUSES.includes(query?.contractingStatus)) {
    return query.contractingStatus;
  }
  return "Query Received";
}

/** Sales Decision is final once the order is confirmed or lost. */
export function isQueryDecided(query) {
  return ["Order Confirmed", "Order Lost"].includes(getPipelineStage(query));
}

export function getPipelineBuckets(queries = []) {
  const buckets = Object.fromEntries(PIPELINE_STAGES.map((stage) => [stage, []]));
  for (const query of queries) {
    const stage = getPipelineStage(query);
    buckets[stage] = buckets[stage] || [];
    buckets[stage].push(query);
  }
  return buckets;
}

export function getSalesPipelineStage(query) {
  if (query?.leadStage) {
    return query.leadStage === "Closed" ? "Lost" : query.leadStage;
  }
  if (query?.salesStatus === "Order Lost" || query?.contractingStatus === "Order Lost") {
    return "Lost";
  }
  if (query?.salesStatus === "Order Confirmed" || query?.contractingStatus === "Order Confirmed") {
    return "Confirmation";
  }
  if (query?.contractingStatus === "Proposal sent") {
    return "Proposal";
  }
  if (
    ["Proposal in progress", "Change in destination", "Date/Destination Change Required"].includes(
      query?.contractingStatus
    )
  ) {
    return "Negotiation";
  }
  return "Inquiry";
}

export function isVisaComplete(status) {
  return ["Approved", "Not Required", "Visa on Arrival"].includes(status);
}

export function isTicketComplete(status) {
  return status === "Issued" || status === "Refunded" || status === "Cancelled";
}

export function isValidVisaStatus(status) {
  return VISA_STATUSES.includes(status);
}

export function isValidTicketStatus(status) {
  return TICKET_STATUSES.includes(status);
}

export function getExpenseSplitTotal({ cardAmount = 0, cashAmount = 0, epayAmount = 0 } = {}) {
  const parts = [cardAmount, cashAmount, epayAmount].map((value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  });
  return parts.reduce((sum, value) => sum + value, 0);
}

/**
 * The total an expense form shows: the saved one until a part of it is changed, because a claim can
 * be saved with a total that its parts do not say. `isSavedAlone` is true where the two differ.
 */
export function expenseFormTotal(form) {
  const sum = getExpenseSplitTotal(form);
  const saved = Number(form.amount);
  // After a clash `_saved` holds a colleague's parts, and the total they saved is their sum.
  const isUntouched =
    Boolean(form.entityId && form._opened) &&
    !hasParts(form._saved ?? {}) &&
    changedParts(form, { ...form, ...form._opened }).length === 0;
  const isSavedAlone = isUntouched && saved > 0 && saved !== sum;
  return { isSavedAlone, total: isSavedAlone ? saved : sum };
}
