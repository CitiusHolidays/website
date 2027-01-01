/**
 * Where a notice, an email or a change in the activity list leads: one table for the server and the
 * browser. Leaf module without values from other modules, because every portal page loads it.
 */

interface RecordLinkInput {
  entityId?: string;
  entityType?: string;
  title: string;
}

/** What decides whether somebody may open a page. The browser's access and the server's both fit. */
export interface PageAccess {
  allowed?: boolean;
  externalTourManager?: boolean;
  permissions?: readonly string[];
  roles?: readonly string[];
}

/**
 * The permission each page asks for. A test compares it with the pages' own rule in
 * `src/lib/portal/portalRouteManifest.ts` for every role.
 */
const PAGE_PERMISSIONS = {
  "accounts-job-cards": "manage:jobCards",
  approvals: "view:approvals",
  "destination-pages": "manage:operations",
  "employees-on-leave": "view:leave",
  expenses: "view:expenses",
  "external-tour-managers": "view:tourManagers",
  finance: "view:finance",
  flights: "view:ticketing",
  hotels: "view:operations",
  "inbound-leads": "view:queries",
  "job-cards": "view:jobCards",
  passport: "view:visa",
  "post-tour-feedback": null,
  proposals: "view:proposals",
  queries: "view:queries",
  "seat-allocation": "view:ticketing",
  tickets: "view:ticketing",
  "travel-schedule": null,
  travellers: "view:travellers",
  visa: "view:visa",
} as const satisfies Record<string, string | null>;

export type RecordPage = keyof typeof PAGE_PERMISSIONS;

const INBOUND_LEAD_ROLES = new Set([
  "Admin",
  "Director Cement",
  "Directors",
  "Sales",
  "Sales Head",
]);
const CLOSED_TO_EXTERNAL = new Set<RecordPage>(["passport", "travel-schedule"]);

export function canOpenRecordPage(access: PageAccess, page: RecordPage): boolean {
  if (!access.allowed || (access.externalTourManager && CLOSED_TO_EXTERNAL.has(page))) {
    return false;
  }
  if (page === "inbound-leads" && !access.roles?.some((role) => INBOUND_LEAD_ROLES.has(role))) {
    return false;
  }
  // Accounts decides there on the requests whose expense it sees.
  if (page === "approvals" && access.permissions?.includes("manage:finance")) {
    return true;
  }
  const permission = PAGE_PERMISSIONS[page];
  return permission === null || Boolean(access.permissions?.includes(permission));
}

export interface RecordDestination {
  href: string;
  page: RecordPage;
}

type Destinations = (id: string, title: string) => RecordDestination[];

function onPage(page: RecordPage, ...params: [string, string][]): RecordDestination {
  const path = page === "accounts-job-cards" ? "accounts/job-cards" : page;
  return { href: `/portal/${path}?${new URLSearchParams(params)}`, page };
}

/** The record drawer, or for a few kinds a form, on the record's own page. */
const opened =
  (page: RecordPage, open: string): Destinations =>
  (id) => [onPage(page, ["open", open], ["id", id])];

const jobCard: Destinations = (id) => [
  { href: `/portal/job-cards/${encodeURIComponent(id)}`, page: "job-cards" },
];

const ASSIGNMENT_QUERY_TITLES = new Set([
  "Assign Ticketing SPOC",
  "New query received",
  "Query submitted to Contracting",
  "Query ready for assignment",
]);

/** Notices that ask for a Job Card to be created from the query. */
const CREATE_JOB_CARD_TITLES = new Set([
  "Confirmed query needs Job Card",
  "Job Card assigned",
  "Order confirmed",
  "Order confirmed — open Job Card",
]);

const ASSIGN_OWNER_FORMS = new Map([
  ["Assign contracting SPOC", "assignContractingOwner"],
  ["Assign contracting owner", "assignContractingOwner"],
  ["Assign operations owner", "assignOperationsOwner"],
  ["Assign ticketing owner", "assignTicketingOwner"],
]);

/** Sent to the person who asked, who may not open Approvals: they go to the expense it was for. */
const APPROVAL_DECIDED_TITLES = new Set([
  "Approval Approved",
  "Approval Needs Info",
  "Approval Rejected",
]);

function queryDestinations(id: string, title: string): RecordDestination[] {
  const query = onPage("queries", ["open", "query"], ["id", id]);
  if (CREATE_JOB_CARD_TITLES.has(title)) {
    return [onPage("accounts-job-cards", ["open", "jobCard"], ["queryId", id]), query];
  }
  if (title === "Proposal ready for review") {
    return [onPage("queries", ["open", "salesDecision"], ["id", id])];
  }
  return ASSIGNMENT_QUERY_TITLES.has(title)
    ? [onPage("queries", ["open", "assignQueryTeams"], ["id", id])]
    : [query];
}

/** The notice of a passport drop: "JC-1: 38 passports read, 2 need you". Its work is on the trip. */
const PASSPORTS_READ = /: \d+ passports? read\b/;

function jobCardDestinations(id: string, title: string): RecordDestination[] {
  if (PASSPORTS_READ.test(title)) {
    return [
      { href: `/portal/operations/trip/${encodeURIComponent(id)}`, page: "travellers" },
      ...jobCard(id, title),
    ];
  }
  const open = ASSIGN_OWNER_FORMS.get(title);
  return open ? [onPage("job-cards", ["open", open], ["id", id])] : jobCard(id, title);
}

function approvalDestinations(id: string, title: string): RecordDestination[] {
  return APPROVAL_DECIDED_TITLES.has(title)
    ? [{ href: `/portal/expenses/approval/${encodeURIComponent(id)}`, page: "expenses" }]
    : [onPage("approvals", ["open", "approval"], ["id", id])];
}

const nowhere: Destinations = () => [];

/**
 * Every kind of record a notice or an activity row can name, with its pages, the best one first. A
 * kind without a page of its own says so with `nowhere`, and then no link or arrow is shown.
 */
const RECORD_DESTINATIONS = {
  approval: approvalDestinations,
  destinationGuide: (id) => [
    { href: `/portal/destination-pages/${encodeURIComponent(id)}`, page: "destination-pages" },
  ],
  expense: opened("expenses", "expense"),
  externalTourManagerProfile: opened("external-tour-managers", "externalTourManager"),
  // The id is the Job Card the flights were imported for.
  flightGroup: jobCard,
  googleDrive: nowhere,
  hotel: opened("hotels", "hotel"),
  inboundQueryIntent: opened("inbound-leads", "inboundIntent"),
  invoice: opened("finance", "invoice"),
  jobCard: jobCardDestinations,
  leave: opened("employees-on-leave", "leave"),
  notificationEmail: nowhere,
  // The id is the traveller's.
  passport: opened("passport", "passport"),
  pnr: opened("flights", "pnr"),
  // Feedback opens by its Job Card, which these two do not name.
  postTourFeedback: nowhere,
  postTourReport: (id) => [onPage("post-tour-feedback", ["reportId", id], ["view", "report"])],
  productionTest: nowhere,
  proposal: opened("proposals", "proposal"),
  query: queryDestinations,
  seatAllocation: opened("seat-allocation", "seat"),
  staffTravel: opened("travel-schedule", "trip"),
  staffUser: nowhere,
  ticket: opened("tickets", "ticket"),
  // The id is the Tour Manager assignment; that page opens the assignment's Job Card.
  tourManager: (id) => [
    { href: `/portal/job-cards/tour-manager/${encodeURIComponent(id)}`, page: "job-cards" },
  ],
  travelerFeedbackRequest: nowhere,
  traveller: opened("travellers", "traveller"),
  visaRecord: opened("visa", "visa"),
} as const satisfies Record<string, Destinations>;

/** Notices and activity rows are only written about these, so a new kind needs its destination first. */
export type NotificationEntityType = keyof typeof RECORD_DESTINATIONS;

export const NOTIFICATION_ENTITY_TYPES = Object.keys(RECORD_DESTINATIONS);

const destinationsByType = new Map<string, Destinations>(Object.entries(RECORD_DESTINATIONS));

export function recordDestinations(record: RecordLinkInput): RecordDestination[] {
  const { entityId, entityType, title } = record;
  return entityId && entityType
    ? (destinationsByType.get(entityType)?.(entityId, title) ?? [])
    : [];
}

/** The address of the record for this person, or null when there is no page they may open. */
export function recordHrefFor(record: RecordLinkInput, access: PageAccess): string | null {
  return (
    recordDestinations(record).find(({ page }) => canOpenRecordPage(access, page))?.href ?? null
  );
}

/** For a link whose reader is known to have the page. Without a page it leads to Notifications. */
export function getNotificationHref(record: RecordLinkInput): string {
  return recordDestinations(record)[0]?.href ?? "/portal/activity";
}
