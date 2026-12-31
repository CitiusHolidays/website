import { listSet, listSetOptions } from "@convex/crm/figureLists";
import {
  APPROVAL_STATUSES,
  CONTRACTING_STATUSES,
  EXPENSE_APPROVAL_STATUSES,
  EXPENSE_HEADS,
  INVOICE_STATUSES,
  JOB_CARD_STATUSES,
  LEAD_STAGES,
  LEAVE_STATUSES,
  LEAVE_TYPES,
  PROPOSAL_STATUSES,
  QUERY_TYPES,
  REIMBURSEMENT_STATUSES,
  ROOM_TYPES,
  SALES_STATUSES,
  SEAT_STATUSES,
  TICKET_STATUSES,
  TICKET_TYPES,
  TOUR_MANAGER_STATUSES,
  VISA_STATUSES,
} from "@/lib/portal/constants";
import { VIEWS_WITH_JOB_CARD_FILTER as JOB_CARD_FILTER_VIEWS } from "@/lib/portal/jobCardFilterViews.js";
import { buildFilterOptions } from "@/lib/portal/listFilters";
import {
  filterByPassportCheck,
  PASSPORT_CHECK_STATUSES,
  PASSPORT_CHECKS,
} from "@/lib/portal/passportCheck";
import {
  filterByPassportExpiryUrgency,
  PASSPORT_EXPIRY_URGENCY_OPTIONS,
} from "@/lib/portal/passportExpiry";
import { displayPortalTerm } from "@/lib/portal/productTerminology";
import { getSalesPipelineStage } from "@/lib/portal/workflow";

const ALL_PREFIX_PATTERN = /^All /;

function staticOptions(values, allLabel, displayLabel = (value) => value) {
  return [
    { label: allLabel, value: "" },
    ...values.map((value) => ({ label: displayLabel(value), value })),
  ];
}

function fromRows(field, allLabel) {
  return {
    field,
    label: allLabel.replace(ALL_PREFIX_PATTERN, ""),
    options: "fromRows",
    resolveOptions(rows) {
      return [
        { label: allLabel, value: "" },
        ...buildFilterOptions(rows, field).map((v) => ({ label: v, value: v })),
      ];
    },
  };
}

/** The viewer's own day, YYYY-MM-DD. */
function localDay() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}

/**
 * Records that no single status names, such as every order still open. A number of a home or a
 * dashboard opens its list with this filter, and both read the same rule.
 * @param {keyof typeof import("@convex/crm/figureLists").LIST_SETS} table
 * @param {string[]} shown The sets this page offers.
 */
function showFilter(table, shown) {
  const offered = new Set(shown);
  return {
    field: "show",
    filterFn: (rows, value) => {
      const set = listSet(table, value);
      const day = localDay();
      return set ? rows.filter((row) => set.holds(row, day)) : rows;
    },
    label: "Show",
    options: [
      { label: "All", value: "" },
      ...listSetOptions(table).filter(({ value }) => offered.has(value)),
    ],
  };
}

/** Matches by the stage a Query is counted under, so older rows without a Lead Stage are found. */
const LEAD_STAGE_FILTER = {
  field: "leadStage",
  filterFn: (rows, stage) => rows.filter((row) => getSalesPipelineStage(row) === stage),
  label: "Lead stage",
  options: staticOptions(LEAD_STAGES, "All lead stages"),
};

/** Portal workspace views that render list tables or filterable grids. */
export const PORTAL_LIST_VIEWS = [
  "dashboard",
  "queries",
  "pipeline",
  "proposals",
  "contracting",
  "accounts-job-cards",
  "job-cards",
  "travellers",
  "passport",
  "visa",
  "hotels",
  "tour-managers",
  "ticketing",
  "flights",
  "tickets",
  "seat-allocation",
  "finance",
  "expenses",
  "approvals",
  "employees-on-leave",
  "team",
  "activity",
  "reports",
  "settings",
];

/** @type {Record<string, import('./listFilters.js').ListFilterDef[]>} */
export const LIST_FILTER_CONFIG = {
  "accounts-job-cards": [
    {
      field: "queryType",
      label: "Query type",
      options: staticOptions(QUERY_TYPES, "All query types"),
    },
  ],
  activity: [fromRows("entityType", "All entity types")],
  approvals: [
    { field: "status", label: "Status", options: staticOptions(APPROVAL_STATUSES, "All statuses") },
    { field: "type", label: "Type", options: staticOptions(["Expense", "Finance"], "All types") },
  ],
  contracting: [
    showFilter("queries", ["costing", "toCost"]),
    {
      field: "contractingStatus",
      label: "Contracting status",
      options: staticOptions(CONTRACTING_STATUSES, "All contracting statuses"),
    },
    {
      field: "queryType",
      label: "Query type",
      options: staticOptions(QUERY_TYPES, "All query types"),
    },
  ],
  dashboard: [],
  "employees-on-leave": [
    showFilter("staffLeaveRecords", ["awayThisWeek"]),
    { field: "status", label: "Status", options: staticOptions(LEAVE_STATUSES, "All statuses") },
    {
      field: "leaveType",
      label: "Leave type",
      options: staticOptions(LEAVE_TYPES, "All leave types"),
    },
  ],
  expenses: [
    {
      field: "approvalStatus",
      label: "Approval status",
      options: staticOptions(EXPENSE_APPROVAL_STATUSES, "All approval statuses"),
    },
    {
      field: "reimbursementStatus",
      label: "Reimbursement",
      options: staticOptions(REIMBURSEMENT_STATUSES, "All reimbursement statuses"),
    },
    {
      field: "category",
      label: "Category",
      options: staticOptions(EXPENSE_HEADS, "All categories"),
    },
  ],
  finance: [
    showFilter("invoices", ["unpaid", "overdue"]),
    {
      field: "status",
      label: "Invoice status",
      options: staticOptions(INVOICE_STATUSES, "All statuses"),
    },
  ],
  flights: [fromRows("status", "All PNR statuses")],
  hotels: [
    { field: "roomType", label: "Room type", options: staticOptions(ROOM_TYPES, "All room types") },
  ],
  "job-cards": [
    showFilter("jobCards", ["open", "departing"]),
    { field: "status", label: "Status", options: staticOptions(JOB_CARD_STATUSES, "All statuses") },
    {
      field: "queryType",
      label: "Query type",
      options: staticOptions(QUERY_TYPES, "All query types"),
    },
  ],
  passport: [
    {
      field: "passportStatus",
      label: "Passport status",
      options: staticOptions(["Pending", "Received"], "All passport statuses"),
    },
    {
      field: "passportCheckStatus",
      filterFn: filterByPassportCheck,
      label: "Details check",
      options: staticOptions(
        PASSPORT_CHECK_STATUSES,
        "All details checks",
        (status) => PASSPORT_CHECKS[status].label
      ),
    },
  ],
  // Contracting's board. Sales's board takes the filters of Sales Queries.
  pipeline: [
    {
      field: "salesStatus",
      label: "Sales Decision",
      options: staticOptions(SALES_STATUSES, "All Sales Decisions", displayPortalTerm),
    },
    {
      control: "stageBar",
      field: "contractingStatus",
      label: "Contracting status",
      options: staticOptions(CONTRACTING_STATUSES, "All contracting statuses"),
    },
    {
      field: "queryType",
      label: "Query type",
      options: staticOptions(QUERY_TYPES, "All query types"),
    },
  ],
  proposals: [
    { field: "status", label: "Status", options: staticOptions(PROPOSAL_STATUSES, "All statuses") },
  ],
  queries: [
    showFilter("queries", ["active", "yours", "needsYou"]),
    {
      field: "salesStatus",
      label: "Sales Decision",
      options: staticOptions(SALES_STATUSES, "All Sales Decisions", displayPortalTerm),
    },
    {
      field: "contractingStatus",
      label: "Contracting status",
      options: staticOptions(CONTRACTING_STATUSES, "All contracting statuses"),
    },
    {
      field: "queryType",
      label: "Query type",
      options: staticOptions(QUERY_TYPES, "All query types"),
    },
    // The stage bar above the list sets this one, so the filter menu leaves it out.
    { ...LEAD_STAGE_FILTER, control: "stageBar" },
  ],
  reports: [],
  "seat-allocation": [
    { field: "status", label: "Status", options: staticOptions(SEAT_STATUSES, "All statuses") },
  ],
  settings: [],
  team: [fromRows("department", "All departments")],
  // Totals and the newest tickets follow the dates only.
  ticketing: [],
  tickets: [
    showFilter("tickets", ["attention", "refundOrCancelled"]),
    {
      field: "ticketStatus",
      label: "Ticket status",
      options: staticOptions(TICKET_STATUSES, "All ticket statuses"),
    },
    {
      field: "ticketType",
      label: "Ticket type",
      options: staticOptions(TICKET_TYPES, "All ticket types"),
    },
  ],
  "tour-managers": [
    {
      field: "status",
      label: "Status",
      options: staticOptions(TOUR_MANAGER_STATUSES, "All statuses"),
    },
    {
      field: "callingStatus",
      label: "Calling status",
      options: staticOptions(["Pending", "Done", "No response"], "All calling statuses"),
    },
  ],
  travellers: [
    showFilter("travellers", [
      "detailsMissing",
      "visaNotReady",
      "withoutHotel",
      "withoutPassport",
      "withoutTourManager",
    ]),
    {
      field: "visaStatus",
      label: "Visa status",
      options: staticOptions(VISA_STATUSES, "All visa statuses"),
    },
    {
      field: "ticketStatus",
      label: "Ticket status",
      options: staticOptions(TICKET_STATUSES, "All ticket statuses"),
    },
    {
      field: "callingStatus",
      label: "Calling status",
      options: staticOptions(["Pending", "Done", "No response"], "All calling statuses"),
    },
    {
      field: "passportExpiryUrgency",
      filterFn: filterByPassportExpiryUrgency,
      label: "Passport expiry",
      options: PASSPORT_EXPIRY_URGENCY_OPTIONS,
    },
  ],
  visa: [
    showFilter("visaRecords", ["pending"]),
    { field: "status", label: "Status", options: staticOptions(VISA_STATUSES, "All statuses") },
  ],
};

export const VIEWS_WITH_JOB_CARD_FILTER = JOB_CARD_FILTER_VIEWS;

/** Settings and Team list current staff, so their pages have no date filter. */
export function viewHasPeriodFilter(view) {
  return view !== "settings" && view !== "team";
}

/** Fields the page search matches, for both the list and its filter option counts. */
const VIEW_FILTER_SEARCH_KEYS = {
  "accounts-job-cards": ["queryCode", "clientName", "destination"],
  activity: ["action", "summary", "entityType", "actorName"],
  approvals: ["requestCode", "summary", "requestedByName", "type"],
  contracting: ["queryCode", "clientName", "destination", "queryType"],
  "employees-on-leave": ["staffName", "staffEmail", "department", "reason", "leaveType", "status"],
  expenses: ["particulars", "paidBy", "tourManagerName", "jobCode"],
  finance: ["invoiceNumber", "jobCode", "clientName"],
  flights: ["pnrCode", "airline", "route", "jobCode"],
  hotels: [
    "fullName",
    "jobCode",
    "travelHub",
    "hotelAllocation",
    "roomType",
    "travelBatchReference",
  ],
  "job-cards": ["jobCode", "clientName", "destination"],
  passport: ["fullName", "jobCode", "travelHub", "passportStatus", "travelBatchReference"],
  pipeline: ["queryCode", "clientName", "destination", "queryType", "salesOwnerName"],
  proposals: ["proposalCode", "clientName", "preparedBy"],
  queries: ["queryCode", "clientName", "destination", "queryType", "salesOwnerName"],
  "seat-allocation": ["seatNumber", "travellerName", "jobCode"],
  team: ["name", "email", "department", "function", "location", "mobile", "roles"],
  tickets: ["ticketNumber", "travellerName", "jobCode", "pnrCode"],
  "tour-managers": ["name", "email", "phone", "jobCode"],
  travellers: ["fullName", "jobCode", "travelHub", "sourceDealerName", "travelBatchReference"],
  visa: ["travellerName", "jobCode", "travelHub", "status"],
};

export function getViewFilterSearchKeys(view) {
  return VIEW_FILTER_SEARCH_KEYS[view] ?? VIEW_FILTER_SEARCH_KEYS.queries;
}

/**
 * `canViewPassportExpiry: false` (for example a Tour Manager-only user) drops the passport-expiry
 * filter: those users see no expiry dates, and the server refuses the expiry-urgency filter.
 * `canViewPassportScans: false` drops the filter by details check for the same reason.
 */
export function getListFilterConfig(
  view,
  { canViewPassportExpiry = true, canViewPassportScans = true, pipelineMode = "sales" } = {}
) {
  if (!(canViewPassportExpiry && canViewPassportScans)) {
    return getListFilterConfig(view, { pipelineMode }).filter(
      (def) =>
        (canViewPassportExpiry || def.field !== "passportExpiryUrgency") &&
        (canViewPassportScans || def.field !== "passportCheckStatus")
    );
  }
  if (view === "pipeline") {
    // The sales board is another view of Sales Queries, so a filter survives going from one to the other.
    return pipelineMode === "sales" ? LIST_FILTER_CONFIG.queries : LIST_FILTER_CONFIG.pipeline;
  }
  return LIST_FILTER_CONFIG[view] ?? [];
}
