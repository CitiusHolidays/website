import {
  ALL_ROLES,
  CONTRACTING_TEAM_ROLES,
  SALES_REP_ROLES,
  TICKETING_TEAM_ROLES,
} from "../convex/crm/lib/rolePolicy";

export const EXTERNAL_READER = "External tour manager";
export const EVERY_READER = [...ALL_ROLES, EXTERNAL_READER] as const;
const JOB_CARD_CREATORS = ["Accounts", "Accounts Head"] as const;
// A "finance head" is known by their function, and their role can be either of these.
const FINANCE_HEADS = ["Accounts Head", "Finance"] as const;
const OPERATIONS_TEAM = ["Operations", "Operations Cement", "Operations Head"] as const;
const QUERY_INTAKE = [
  "Admin",
  "Contracting Head",
  "Directors",
  "Head of Ticketing",
  "Operations Head",
] as const;

export type NoticeReader = (typeof EVERY_READER)[number];

interface NoticeKind {
  /** Readers whose role has no page for it. They get the notice without an arrow. */
  closedTo?: readonly NoticeReader[];
  entityType: string;
  readers: readonly NoticeReader[];
  titles: readonly string[];
}

/** Every notice the server writes, and the roles of the people it can reach. */
const NOTICES: NoticeKind[] = [
  {
    entityType: "approval",
    readers: ["Directors", "Finance"],
    titles: ["Expense finance approval requested"],
  },
  {
    entityType: "approval",
    readers: EVERY_READER,
    titles: ["Approval Approved", "Approval Needs Info", "Approval Rejected"],
  },
  {
    entityType: "expense",
    readers: EVERY_READER,
    titles: ["Expense approved", "Expense manager approval requested", "Expense rejected"],
  },
  {
    entityType: "inboundQueryIntent",
    readers: ["Sales", "Sales Head"],
    titles: ["New website enquiry", "Qualified inbound query"],
  },
  {
    entityType: "invoice",
    readers: FINANCE_HEADS,
    titles: ["Invoice has overdue balance"],
  },
  {
    // Sales hears that the Job Card exists, and may not open Job Cards.
    closedTo: SALES_REP_ROLES,
    entityType: "jobCard",
    readers: [...FINANCE_HEADS, ...SALES_REP_ROLES],
    titles: ["Job Card opened"],
  },
  {
    closedTo: ["HR", ...SALES_REP_ROLES],
    entityType: "jobCard",
    readers: EVERY_READER,
    titles: ["Job Card access shared"],
  },
  {
    entityType: "jobCard",
    readers: [...CONTRACTING_TEAM_ROLES, ...OPERATIONS_TEAM, ...TICKETING_TEAM_ROLES],
    titles: [
      "Contracting assignment",
      "Job Card needs operations owner",
      "Job Card opened on your query",
      "Job Card opened — start operations",
      "Operations assignment",
      "Passport validity blocks departure",
      "Ticket blockers before departure",
      "Ticketing assignment",
      "Tour Manager changed",
      "Travel dates or destination changed",
      "Visa blockers before departure",
    ],
  },
  {
    entityType: "leave",
    readers: ALL_ROLES,
    titles: [
      "Leave approved",
      "Leave awaiting final authority approval",
      "Leave awaiting your approval",
      "Leave ready for HR approval",
      "Leave rejected",
      "Leave request pending",
      "Leave submitted for HR review",
    ],
  },
  {
    entityType: "postTourReport",
    readers: ALL_ROLES,
    titles: ["Post-tour report submitted"],
  },
  {
    closedTo: ["Sales"],
    entityType: "productionTest",
    readers: ["Sales"],
    titles: ["Production Test notification"],
  },
  {
    closedTo: [
      "Accounts",
      "Accounts Head",
      "Finance",
      "HR",
      "Operations",
      "Operations Cement",
      "Tour Manager",
      EXTERNAL_READER,
    ],
    entityType: "proposal",
    readers: EVERY_READER,
    titles: ["Proposal access shared"],
  },
  {
    entityType: "proposal",
    readers: SALES_REP_ROLES,
    titles: ["Proposal document revised", "Proposal document uploaded"],
  },
  {
    entityType: "query",
    readers: JOB_CARD_CREATORS,
    titles: ["Job Card assigned", "Order confirmed — open Job Card"],
  },
  {
    // Accounts opens the Job Card from its own list and has no Queries page.
    closedTo: ["Accounts"],
    entityType: "query",
    readers: JOB_CARD_CREATORS,
    titles: ["Travel dates or destination changed"],
  },
  {
    closedTo: ["Finance"],
    entityType: "query",
    readers: [...JOB_CARD_CREATORS, "Finance"],
    titles: ["Confirmed query needs Job Card"],
  },
  {
    // Finance is told, and has neither the queries nor Job Card creation.
    closedTo: ["Finance"],
    entityType: "query",
    readers: ["Finance"],
    titles: ["Order confirmed"],
  },
  {
    entityType: "query",
    readers: QUERY_INTAKE,
    titles: [
      "Assign Ticketing SPOC",
      "Order confirmed — prepare operations",
      "Order lost",
      "Query needs Contracting SPOC",
      "Query ready for assignment",
      "Query submitted to Contracting",
      "Query team assigned by Sales",
      "Query team assignment updated",
      "Sales revision — contracting oversight",
      "Sales revision — operations oversight",
      "Sales revision — ticketing oversight",
      "Travel dates or destination changed",
    ],
  },
  {
    entityType: "query",
    readers: [...CONTRACTING_TEAM_ROLES, ...TICKETING_TEAM_ROLES],
    titles: [
      "Contracting assignment",
      "Number of travellers changed",
      "Order confirmed on your query",
      "Order lost on your query",
      "Query submitted for proposal work",
      "Query submitted for ticketing inputs",
      "Revise proposal",
      "Revise proposal costing",
      "Ticketing assignment",
      "Travel dates or destination changed",
    ],
  },
  {
    entityType: "query",
    readers: SALES_REP_ROLES,
    titles: [
      "Proposal document revised",
      "Proposal document uploaded",
      "Proposal price changed",
      "Proposal ready for review",
    ],
  },
  {
    entityType: "ticket",
    readers: [...OPERATIONS_TEAM, ...TICKETING_TEAM_ROLES],
    titles: ["Ticket needs attention", "Ticketing action needed"],
  },
  {
    // Anybody on the staff can be the Tour Manager of a trip.
    closedTo: ["HR", ...SALES_REP_ROLES],
    entityType: "tourManager",
    readers: EVERY_READER,
    titles: ["Tour Manager allocated", "Tour Manager allocation updated"],
  },
];

/** One case for each notice and each role that can receive it. */
export const NOTICE_CASES = NOTICES.flatMap(({ closedTo = [], entityType, readers, titles }) =>
  titles.flatMap((title) =>
    readers.map((reader) => ({ closed: closedTo.includes(reader), entityType, reader, title }))
  )
);
