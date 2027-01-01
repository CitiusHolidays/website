import type { Doc } from "../_generated/dataModel";
import { finalOrderOutcome, resolveContractingPipelineColumn } from "./contractingPipelinePolicy";
import { hasOutstandingInvoiceBalance } from "./invoiceOutstandingPolicy";
import { shiftCalendarDate } from "./referenceTimePolicy";

/**
 * What each number of the Staff Workspace counts, and the list that shows those records. The counts,
 * the stored totals, the links and the lists all read their condition here, so a number and its list
 * cannot follow two different rules.
 */

/** How many days ahead "leaving soon" looks. The last day counts. */
export const DEPARTURE_WINDOW_DAYS = 30;

export const OPEN_SALES_STATUSES = [
  "Proposal in discussion",
  "Change in destination",
  "Date/Destination Change Required",
] as const satisfies Doc<"queries">["salesStatus"][];
/** An order that is won or lost waits for nobody. */
export const CLOSED_SALES_STATUSES = [
  "Order Confirmed",
  "Order Lost",
] as const satisfies Doc<"queries">["salesStatus"][];
export const CLOSED_JOB_CARD_STATUS = "Closed" satisfies Doc<"jobCards">["status"];
export const COSTING_STATUSES = ["Query Received", "Proposal in progress"] as const;
export const PENDING_VISA_STATUSES = [
  "Not Started",
  "Checklist Shared",
  "Documents Pending",
  "Awaiting",
] as const satisfies Doc<"visaRecords">["status"][];
/** A traveller needs nothing more for their visa. The stored readiness total counts these. */
export const READY_VISA_STATUSES = [
  "Approved",
  "Not Required",
  "Visa on Arrival",
] as const satisfies Doc<"visaRecords">["status"][];
/** Nobody in the office has anything left to do for the visa of somebody in one of these. */
export const isVisaSettled = (status: string | undefined) => isOneOf(status, READY_VISA_STATUSES);
export const TICKET_ATTENTION_STATUSES = [
  "Name Change Required",
  "Reissue Required",
  "Refund Pending",
] as const satisfies Doc<"tickets">["ticketStatus"][];
const REFUND_OR_CANCELLED_STATUSES = [
  "Refund Pending",
  "Cancelled",
] as const satisfies Doc<"tickets">["ticketStatus"][];

const isOneOf = (value: string | null | undefined, options: readonly string[]) =>
  options.some((option) => option === value);

/** Leave is found by its first day, so a long leave must still be found in its last week. */
export const LEAVE_LOOKBACK_DAYS = 366;
/** Stored due dates before this one are not dates. */
export const FIRST_DUE_DATE = "2000-";

/** Monday to Sunday around a day. */
export function calendarWeek(day: string) {
  const sinceMonday = (new Date(`${day}T00:00:00.000Z`).getUTCDay() + 6) % 7;
  const weekStart = shiftCalendarDate(day, -sinceMonday);
  return { weekEnd: shiftCalendarDate(weekStart, 6), weekStart };
}

type SalesNeed = "dates" | "decision" | "destination" | "handoff" | "revision";

/** What an open query waits for from the person who sells it, or null when it waits for nothing. */
export function salesNeed(query: QueryFacts): SalesNeed | null {
  if (finalOrderOutcome(query)) {
    return null;
  }
  if (query.salesStatus !== "Proposal in discussion") {
    return "revision";
  }
  if (query.contractingStatus === "Proposal sent") {
    return "decision";
  }
  if (!query.submittedToContractingAt) {
    return "handoff";
  }
  if (!query.destination?.trim()) {
    return "destination";
  }
  return query.travelStartDate ? null : "dates";
}

interface InvoiceFacts {
  balanceAmount?: number;
  dueDate?: string | null;
}
interface JobCardFacts {
  status?: string;
  travelStartDate?: string | null;
}
interface QueryFacts {
  contractingStatus?: string | null;
  destination?: string | null;
  salesStatus?: string | null;
  /** A time in the database, a written one in a list row. */
  submittedToContractingAt?: number | string | null;
  travelStartDate?: string | null;
}
interface LeaveFacts {
  endDate?: string;
  startDate?: string;
  status?: string;
}
interface TicketFacts {
  ticketStatus?: string;
}
interface TravellerFacts {
  foodPreference?: string | null;
  fullName?: string | null;
  /** Read from the visa records on the server. */
  hasVisaRecord?: boolean;
  hotelAllocation?: string | null;
  passportStatus?: string | null;
  /** Read from the Job Card on the server; a list row was already asked for by it. */
  tourManagerAssigned?: boolean;
  travelHub?: string | null;
  visaStatus?: string | null;
}
interface VisaFacts {
  status?: string;
}

/**
 * A traveller is added with a visa record, so without one nobody has said anything about their visa,
 * whatever the traveller's own row reads. They are never counted as ready.
 */
export const isVisaReady = ({ hasVisaRecord, visaStatus }: TravellerFacts) =>
  hasVisaRecord === true && isOneOf(visaStatus, READY_VISA_STATUSES);

const isOpenQuery = ({ salesStatus }: QueryFacts) => !isOneOf(salesStatus, CLOSED_SALES_STATUSES);
const isWithContracting = (query: QueryFacts) =>
  isOneOf(resolveContractingPipelineColumn(query), COSTING_STATUSES);
const isOpenJobCard = ({ status }: JobCardFacts) => status !== CLOSED_JOB_CARD_STATUS;

/**
 * Sets of records that no single status names, by table: the values of a list's `show` filter. `day`
 * is the reader's own day, YYYY-MM-DD, and only a set about dates looks at it.
 */
export const LIST_SETS = {
  invoices: {
    overdue: {
      holds: ({ balanceAmount = 0, dueDate }: InvoiceFacts, day: string) =>
        hasOutstandingInvoiceBalance(balanceAmount) &&
        Boolean(dueDate) &&
        String(dueDate) >= FIRST_DUE_DATE &&
        String(dueDate) < day,
      label: "Overdue",
    },
    unpaid: {
      holds: ({ balanceAmount = 0 }: InvoiceFacts) => hasOutstandingInvoiceBalance(balanceAmount),
      label: "Unpaid",
    },
  },
  jobCards: {
    departing: {
      holds: (job: JobCardFacts, day: string) =>
        isOpenJobCard(job) &&
        Boolean(job.travelStartDate) &&
        String(job.travelStartDate) >= day &&
        String(job.travelStartDate) <= shiftCalendarDate(day, DEPARTURE_WINDOW_DAYS),
      label: `Leaving in the next ${DEPARTURE_WINDOW_DAYS} days`,
    },
    open: { holds: isOpenJobCard, label: "Not closed" },
  },
  queries: {
    active: { holds: isOpenQuery, label: "Active" },
    costing: { holds: isWithContracting, label: "With Contracting" },
    // The next three are one person's work: `QUERY_SET_LANES` says whose.
    needsYou: {
      holds: (query: QueryFacts) => isOpenQuery(query) && salesNeed(query) !== null,
      label: "Your queries that need you",
    },
    toCost: { holds: isWithContracting, label: "To cost or send" },
    yours: { holds: isOpenQuery, label: "Your open queries" },
  },
  staffLeaveRecords: {
    awayThisWeek: {
      holds: ({ endDate = "", startDate = "", status }: LeaveFacts, day: string) => {
        const { weekEnd, weekStart } = calendarWeek(day);
        return (
          status === "Approved" &&
          startDate >= shiftCalendarDate(weekStart, -LEAVE_LOOKBACK_DAYS) &&
          startDate <= weekEnd &&
          endDate >= weekStart
        );
      },
      label: "Away this week",
    },
  },
  tickets: {
    attention: {
      holds: ({ ticketStatus }: TicketFacts) => isOneOf(ticketStatus, TICKET_ATTENTION_STATUSES),
      label: "Needs attention",
    },
    refundOrCancelled: {
      holds: ({ ticketStatus }: TicketFacts) => isOneOf(ticketStatus, REFUND_OR_CANCELLED_STATUSES),
      label: "Refund pending or cancelled",
    },
  },
  travellers: {
    detailsMissing: {
      holds: ({ foodPreference, fullName, travelHub }: TravellerFacts) =>
        !(fullName && travelHub && foodPreference),
      label: "Details missing",
    },
    visaNotReady: {
      holds: (traveller: TravellerFacts) => !isVisaReady(traveller),
      label: "Visa not ready",
    },
    withoutHotel: {
      holds: ({ hotelAllocation }: TravellerFacts) => !hotelAllocation,
      label: "Without a hotel",
    },
    withoutPassport: {
      holds: ({ passportStatus }: TravellerFacts) => passportStatus !== "Received",
      label: "Without a passport",
    },
    withoutTourManager: {
      holds: ({ tourManagerAssigned }: TravellerFacts) => !tourManagerAssigned,
      label: "Without a tour manager",
    },
  },
  visaRecords: {
    pending: {
      holds: ({ status }: VisaFacts) => isOneOf(status, PENDING_VISA_STATUSES),
      label: "Pending",
    },
  },
} as const;

/** The sets of queries that are one person's work, and which side of it. */
export const QUERY_SET_LANES = {
  needsYou: "sales",
  toCost: "contracting",
  yours: "sales",
} as const satisfies Partial<Record<keyof typeof LIST_SETS.queries, "contracting" | "sales">>;

/** The statuses to look up for a set that is made of whole statuses. */
export const TICKET_SET_STATUSES = {
  attention: TICKET_ATTENTION_STATUSES,
  refundOrCancelled: REFUND_OR_CANCELLED_STATUSES,
} as const satisfies Record<keyof typeof LIST_SETS.tickets, readonly string[]>;

/**
 * Each counted number: the table it counts, the page its link opens, and the page's filters that leave
 * exactly the counted records. No filter means every record of the table.
 */
export const FIGURES = {
  activeQueries: { filters: { show: "active" }, table: "queries", view: "queries" },
  awayThisWeek: {
    filters: { show: "awayThisWeek" },
    table: "staffLeaveRecords",
    view: "employees-on-leave",
  },
  confirmedJobs: {
    filters: { salesStatus: "Order Confirmed" },
    table: "queries",
    view: "queries",
  },
  departures30d: { filters: { show: "departing" }, table: "jobCards", view: "job-cards" },
  fitTickets: { filters: { ticketType: "FIT Ticket" }, table: "tickets", view: "tickets" },
  groupTickets: { filters: { ticketType: "Group Ticket" }, table: "tickets", view: "tickets" },
  jobCardsOpen: { filters: { show: "open" }, table: "jobCards", view: "job-cards" },
  lostQueries: { filters: { salesStatus: "Order Lost" }, table: "queries", view: "queries" },
  outstanding: { filters: { show: "unpaid" }, table: "invoices", view: "finance" },
  overdueInvoices: { filters: { show: "overdue" }, table: "invoices", view: "finance" },
  ownOpenQueries: { filters: { show: "yours" }, table: "queries", view: "queries" },
  pendingApprovals: {
    filters: { status: "Pending" },
    table: "approvalRequests",
    view: "approvals",
  },
  pendingLeave: {
    filters: { status: "Pending" },
    table: "staffLeaveRecords",
    view: "employees-on-leave",
  },
  proposalsSent: { filters: { status: "Sent" }, table: "proposals", view: "proposals" },
  queriesNeedingYou: { filters: { show: "needsYou" }, table: "queries", view: "queries" },
  queriesToCost: { filters: { show: "toCost" }, table: "queries", view: "contracting" },
  revenuePipeline: { filters: {}, table: "invoices", view: "finance" },
  ticketsAttention: { filters: { show: "attention" }, table: "tickets", view: "tickets" },
  ticketsIssued: { filters: { ticketStatus: "Issued" }, table: "tickets", view: "tickets" },
  ticketsPending: {
    filters: { ticketStatus: "Pending Issue" },
    table: "tickets",
    view: "tickets",
  },
  ticketsRefundOrCancelled: {
    filters: { show: "refundOrCancelled" },
    table: "tickets",
    view: "tickets",
  },
  ticketsReissue: {
    filters: { ticketStatus: "Reissue Required" },
    table: "tickets",
    view: "tickets",
  },
  travellersDetailsMissing: {
    filters: { show: "detailsMissing" },
    table: "travellers",
    view: "travellers",
  },
  travellersVisaNotReady: {
    filters: { show: "visaNotReady" },
    table: "travellers",
    view: "travellers",
  },
  travellersWithoutHotel: {
    filters: { show: "withoutHotel" },
    table: "travellers",
    view: "travellers",
  },
  travellersWithoutPassport: {
    filters: { show: "withoutPassport" },
    table: "travellers",
    view: "travellers",
  },
  travellersWithoutTourManager: {
    filters: { show: "withoutTourManager" },
    table: "travellers",
    view: "travellers",
  },
  visaPending: { filters: { show: "pending" }, table: "visaRecords", view: "visa" },
  withContracting: { filters: { show: "costing" }, table: "queries", view: "contracting" },
} as const;

export type FigureId = keyof typeof FIGURES;

/** The fields the rules look at. A record of any table fits, whatever else it holds. */
interface CountedRecord
  extends InvoiceFacts,
    JobCardFacts,
    LeaveFacts,
    QueryFacts,
    TicketFacts,
    TravellerFacts {
  ticketType?: string;
}

interface AnySet {
  holds: (row: CountedRecord, day: string) => boolean;
  label: string;
}

const setsByTable = new Map<string, Map<string, AnySet>>(
  Object.entries(LIST_SETS).map(([table, sets]) => [table, new Map(Object.entries(sets))])
);

/** The set a list was asked for, or undefined when its table has no such set. */
export function listSet(table: string, show: string | undefined) {
  return show ? setsByTable.get(table)?.get(show) : undefined;
}

/** The sets of a table, as the options of its `show` filter. */
export function listSetOptions(table: keyof typeof LIST_SETS) {
  return [...(setsByTable.get(table) ?? [])].map(([value, { label }]) => ({ label, value }));
}

/** Whether a number counts this record. A number about dates needs the reader's `day`. */
export function isCounted(figure: FigureId, row: CountedRecord, day = "") {
  const { filters, table } = FIGURES[figure];
  const values = new Map(Object.entries(row));
  return Object.entries(filters).every(([field, value]) =>
    field === "show" ? listSet(table, value)?.holds(row, day) : values.get(field) === value
  );
}
