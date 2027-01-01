import {
  APPROVAL_STATUSES,
  CALLING_STATUSES,
  CONTRACTING_STATUSES,
  EXPENSE_APPROVAL_STATUSES,
  INVOICE_STATUSES,
  JOB_CARD_STATUSES,
  LEAD_STAGES,
  LEAVE_STATUSES,
  PROPOSAL_STATUSES,
  SALES_STATUSES,
  SEAT_STATUSES,
  TOUR_MANAGER_STATUSES,
  VISA_STATUSES,
} from "./constants.js";
import { BEING_CREATED, PAYMENT_LINK_STAGE_WORDS } from "./paymentLinkPresentation";
import { CANONICAL_TICKET_STATUSES } from "./ticketListPresentation";

export type StatusDomain =
  | "approval"
  | "calling"
  | "dashboardReadiness"
  | "expense"
  | "invoice"
  | "jobCard"
  | "leave"
  | "leaveReview"
  | "paymentLink"
  | "proposal"
  | "queryContracting"
  | "queryLeadStage"
  | "querySales"
  | "seat"
  | "ticketing"
  | "tourManager"
  | "visa";

/** `warning` is drawn amber and means a person has to act now; a stage that is running is `progress`. */
export type SemanticTone = "danger" | "info" | "neutral" | "positive" | "progress" | "warning";

export type BadgeTone = "amber" | "blue" | "gray" | "green" | "purple" | "red";

export interface StatusPresentation {
  badgeTone: BadgeTone;
  meaning: string;
  semanticTone: SemanticTone;
}

export const DASHBOARD_READINESS_STATUSES = ["Ready", "Docs pending", "Ticketing"] as const;

export const CANONICAL_STATUSES_BY_DOMAIN = {
  approval: APPROVAL_STATUSES,
  calling: CALLING_STATUSES,
  dashboardReadiness: DASHBOARD_READINESS_STATUSES,
  expense: EXPENSE_APPROVAL_STATUSES,
  invoice: INVOICE_STATUSES,
  jobCard: JOB_CARD_STATUSES,
  leave: LEAVE_STATUSES,
  leaveReview: LEAVE_STATUSES,
  paymentLink: [...Object.values(PAYMENT_LINK_STAGE_WORDS), BEING_CREATED],
  proposal: [
    ...PROPOSAL_STATUSES,
    "With Sales",
    "Sent to Client",
    "Confirmed",
    "Another proposal chosen",
    "Lost",
  ],
  queryContracting: CONTRACTING_STATUSES,
  queryLeadStage: LEAD_STAGES,
  querySales: SALES_STATUSES,
  seat: SEAT_STATUSES,
  ticketing: CANONICAL_TICKET_STATUSES,
  tourManager: TOUR_MANAGER_STATUSES,
  visa: VISA_STATUSES,
} as const satisfies Record<StatusDomain, readonly string[]>;

function presentation(
  semanticTone: SemanticTone,
  meaning: string,
  badgeTone?: BadgeTone
): StatusPresentation {
  return {
    badgeTone: badgeTone ?? badgeToneForSemantic(semanticTone),
    meaning,
    semanticTone,
  };
}

function badgeToneForSemantic(semanticTone: SemanticTone): BadgeTone {
  switch (semanticTone) {
    case "positive":
      return "green";
    case "progress":
    case "warning":
      return "amber";
    case "danger":
      return "red";
    case "info":
      return "blue";
    default:
      return "gray";
  }
}

function fallbackPresentation(status: string): StatusPresentation {
  return presentation("neutral", `Status: ${status}`);
}

function inferCrossCuttingPresentation(status: string): StatusPresentation | null {
  const normalized = status.trim();
  const lower = normalized.toLowerCase();

  if (lower.includes("unassigned")) {
    return presentation("warning", `${normalized}: owner assignment required`);
  }
  if (lower === "overdue" || lower.startsWith("overdue ")) {
    return presentation("warning", "Overdue: action required urgently");
  }
  if (lower === "blocked" || lower.startsWith("blocked ")) {
    return presentation("danger", "Blocked: cannot go on until somebody has checked it");
  }
  if (lower === "waiting" || lower.startsWith("waiting ")) {
    return presentation("warning", "Waiting: follow-up required");
  }
  if (lower === "pending" || lower.endsWith(" pending")) {
    return presentation("warning", "Pending: awaiting action");
  }

  return null;
}

const WITH_SALES_PRESENTATION = presentation("info", "With Sales: awaiting Sales Decision");

const DOMAIN_STATUS_MAP = {
  approval: {
    Approved: presentation("positive", "Approved: the request was agreed"),
    "Needs Info": presentation("warning", "Needs info: additional details required"),
    Pending: presentation("warning", "Pending decision: approval required"),
    Rejected: presentation("danger", "Rejected: review required"),
  },
  calling: {
    Done: presentation("positive", "Calling complete"),
    "No response": presentation("warning", "No response: follow-up calling required"),
    Pending: presentation("neutral", "Calling pending"),
  },
  dashboardReadiness: {
    "Docs pending": presentation("warning", "Documents pending before departure"),
    Ready: presentation("positive", "Ready for departure: tickets and visas complete"),
    Ticketing: presentation("progress", "Ticketing in progress: visas ready"),
  },
  expense: {
    Approved: presentation("positive", "Approved: reimbursement can proceed"),
    "Needs Info": presentation("warning", "Needs info: additional expense details required"),
    Pending: presentation("warning", "Pending decision: expense approval required"),
    Rejected: presentation(
      "danger",
      "Rejected: it was not approved. The person who claimed it can change it and submit it again"
    ),
  },
  invoice: {
    Draft: presentation("neutral", "Draft invoice: not generated yet"),
    Generated: presentation("progress", "Generated: payment not received"),
    Overdue: presentation("warning", "Overdue: the payment date has passed"),
    Paid: presentation("positive", "Paid: nothing left to pay"),
    "Part Paid": presentation("progress", "Part paid: balance outstanding"),
  },
  jobCard: {
    Closed: presentation("neutral", "Closed: job card completed"),
    "In Operations": presentation("progress", "In operations: pre-departure work underway"),
    "On Tour": presentation("positive", "On tour: the group is travelling"),
    Open: presentation("progress", "Open: job card work started"),
    "Ready for Departure": presentation("positive", "Ready for departure"),
  },
  leave: {
    Approved: presentation("positive", "Approved: leave granted"),
    Pending: presentation("warning", "Pending decision: leave approval required"),
    Rejected: presentation("danger", "Rejected: leave declined"),
  },
  leaveReview: {
    Approved: presentation("positive", "Approved: review complete"),
    Pending: presentation("warning", "Pending decision: review required"),
    Rejected: presentation("danger", "Rejected: review declined"),
  },
  paymentLink: {
    "Being created": presentation("info", "Being created: waiting for Cashfree"),
    Cancelled: presentation("neutral", "Cancelled: the customer can no longer pay"),
    Expired: presentation("neutral", "Expired: the customer can no longer pay"),
    "Expired, not checked": presentation(
      "warning",
      "Expired, not checked: it may have been paid just before"
    ),
    "Expired, not closed": presentation(
      "warning",
      "Expired, not closed: Cashfree has not closed it yet"
    ),
    "Not confirmed": presentation("warning", "Not confirmed: press Check status"),
    "Not created": presentation("danger", "Not created: the customer got no link"),
    "Not known to Cashfree": presentation("warning", "Not known to Cashfree: do not send it again"),
    Paid: presentation("positive", "Paid: added to the invoice"),
    "Paid in another currency": presentation(
      "warning",
      "Paid in another currency: not added to the invoice automatically"
    ),
    "Paid, not added yet": presentation(
      "info",
      "Paid, not added yet: waiting for Cashfree's payment notice"
    ),
    "Part refunded": presentation("neutral", "Part of the payment went back to the customer"),
    Refunded: presentation("neutral", "The whole payment went back to the customer"),
    "Waiting for payment": presentation("info", "Waiting for payment: the customer can pay"),
  },
  proposal: {
    Accepted: presentation("positive", "Accepted: the proposal was agreed"),
    "Another proposal chosen": presentation(
      "neutral",
      "Another proposal chosen: the order is confirmed on it"
    ),
    Confirmed: presentation("positive", "Confirmed: the order is confirmed"),
    Draft: presentation("progress", "Draft: proposal not sent"),
    Lost: presentation("neutral", "Lost: the order is lost"),
    Rejected: presentation(
      "danger",
      "Rejected: this proposal is closed and cannot be sent to Sales"
    ),
    Sent: WITH_SALES_PRESENTATION,
    "Sent to Client": presentation("positive", "Sent to client: delivery recorded"),
    "With Sales": WITH_SALES_PRESENTATION,
  },
  queryContracting: {
    "Change in destination": presentation(
      "danger",
      "Change in destination: the trip needs a different destination"
    ),
    "Date/Destination Change Required": presentation(
      "danger",
      "Waiting for Sales to change the dates or the destination"
    ),
    "Order Confirmed": presentation("positive", "Order confirmed: operations handoff"),
    "Order Lost": presentation("danger", "Order lost: no further work"),
    "Proposal in progress": presentation("progress", "Proposal in progress: costing underway"),
    "Proposal sent": WITH_SALES_PRESENTATION,
    "Query Received": presentation("neutral", "Query received: contracting not started"),
  },
  queryLeadStage: {
    Confirmation: presentation("positive", "Confirmation stage: order nearing completion"),
    Inquiry: presentation("progress", "Inquiry: Sales is finding out what the client needs"),
    Lost: presentation("danger", "Lost: query closed without order"),
    Negotiation: presentation(
      "progress",
      "Negotiation: Sales and the client are agreeing the terms",
      "purple"
    ),
    Proposal: presentation("progress", "Proposal stage: commercial work underway"),
  },
  querySales: {
    "Change in destination": presentation(
      "danger",
      "Change in destination: the trip needs a different destination"
    ),
    "Date/Destination Change Required": presentation(
      "danger",
      "Sales changed the dates or the destination and asked Contracting for a new Proposal"
    ),
    "Order Confirmed": presentation("positive", "Order confirmed"),
    "Order Lost": presentation("danger", "Order lost: sales closed"),
    "Proposal in discussion": presentation("progress", "Under Discussion: sales review underway"),
  },
  seat: {
    Assigned: presentation("positive", "Assigned: seat allocated"),
    Available: presentation("positive", "Available: seat open"),
    Blocked: presentation("danger", "Blocked: seat unavailable"),
    Held: presentation("warning", "Held: seat reserved pending confirmation"),
  },
  ticketing: {
    Cancelled: presentation("info", "Cancelled: check whether a refund is due"),
    Issued: presentation("positive", "Issued: the ticket is done"),
    "Name Change Required": presentation("danger", "Blocked: name change required", "purple"),
    "Pending Issue": presentation("warning", "Pending issue: ticket not issued"),
    "Refund Pending": presentation("warning", "Refund pending"),
    Refunded: presentation("neutral", "Refunded: the money went back"),
    "Reissue Required": presentation("danger", "Blocked: reissue required", "purple"),
  },
  tourManager: {
    Assigned: presentation("positive", "Assigned: tour manager allocated"),
    Available: presentation("positive", "Available: tour manager ready"),
    Inactive: presentation("danger", "Inactive: tour manager unavailable"),
  },
  visa: {
    "Appointment Scheduled": presentation("progress", "Appointment scheduled: submission pending"),
    Approved: presentation("positive", "Approved: visa granted"),
    Awaiting: presentation("progress", "Awaiting: embassy decision pending"),
    "Checklist Shared": presentation("progress", "Checklist shared: documents gathering"),
    "Documents Pending": presentation("progress", "Documents pending: traveller action required"),
    "Documents Verified": presentation("progress", "Documents verified: submission next"),
    "Not Required": presentation("neutral", "Not required: visa not needed"),
    "Not Started": presentation("neutral", "Not started: visa process pending"),
    "Re-applied": presentation("progress", "Re-applied: follow embassy outcome", "purple"),
    Rejected: presentation("danger", "Rejected: visa blocked"),
    Submitted: presentation("progress", "Submitted: awaiting embassy decision"),
    "Visa on Arrival": presentation("positive", "Visa on arrival: nothing to apply for"),
  },
} satisfies Record<StatusDomain, Record<string, StatusPresentation>>;

const LEGACY_STATUS_ALIASES = {
  Active: presentation("positive", "Active: in progress"),
  Assigned: presentation("positive", "Assigned: owner allocated"),
  Available: presentation("positive", "Available"),
  Awaiting: presentation("warning", "Awaiting: follow-up required"),
  Blocked: presentation("danger", "Blocked: cannot go on until somebody has checked it"),
  Cancelled: presentation("danger", "Cancelled: review required"),
  Closed: presentation("neutral", "Closed: no further work"),
  Confirmation: presentation("positive", "Confirmation stage: order nearing completion"),
  Done: presentation("positive", "Done: complete"),
  Held: presentation("warning", "Held: pending confirmation"),
  Inactive: presentation("danger", "Inactive: unavailable"),
  Inquiry: presentation("progress", "Inquiry: Sales is finding out what the client needs"),
  Lost: presentation("danger", "Lost: closed without success"),
  Negotiation: presentation(
    "progress",
    "Negotiation: Sales and the client are agreeing the terms",
    "purple"
  ),
  Open: presentation("progress", "Open: work started"),
  Overdue: presentation("warning", "Overdue: action required urgently"),
  Paid: presentation("positive", "Paid: settled"),
  Pending: presentation("warning", "Pending: awaiting action"),
  Proposal: presentation("progress", "Proposal stage: commercial work underway"),
  Rejected: presentation("danger", "Rejected: review required"),
  Sent: WITH_SALES_PRESENTATION,
  Ticketing: presentation("progress", "Ticketing in progress"),
} satisfies Record<string, StatusPresentation>;

export function getStatusPresentation(
  domain: StatusDomain,
  status: string | null | undefined
): StatusPresentation {
  const normalized = String(status ?? "").trim();
  if (!normalized) {
    return presentation("neutral", "Status not set");
  }

  const domainMap = DOMAIN_STATUS_MAP[domain];
  const domainPresentation = hasOwnKey(domainMap, normalized) ? domainMap[normalized] : undefined;
  if (domainPresentation) {
    return domainPresentation;
  }

  const crossCutting = inferCrossCuttingPresentation(normalized);
  if (crossCutting) {
    return crossCutting;
  }

  const legacy = hasOwnKey(LEGACY_STATUS_ALIASES, normalized)
    ? LEGACY_STATUS_ALIASES[normalized]
    : undefined;
  if (legacy) {
    return legacy;
  }

  return fallbackPresentation(normalized);
}

import { hasOwnKey } from "../runtimeValues";
