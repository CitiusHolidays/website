import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { PortalAccessSnapshot } from "@/components/portal/PortalAccessContext";
import type { RecordChip } from "@/components/portal/record/RecordDocument";
import type { RecordFact } from "@/components/portal/record/RecordSection";
import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { daysToGo } from "@/lib/portal/jobCardListPresentation";
import { canAccessPage, hasPermission, isExternalTourManager } from "@/lib/portal/permissions";
import { displayPortalTerm } from "@/lib/portal/productTerminology";

export type JobCardPayload = FunctionReturnType<typeof api.crm.jobCards.getCommandCenter>;
export type JobCardRecord = JobCardPayload["jobCard"];
export type JobCardAccess = PortalAccessSnapshot | null | undefined;

export const JOB_CARDS_HREF = "/portal/job-cards";

/** Someone here only as a tour manager. They see the trip, not who in the office holds the work. */
export function readsAsTourManager(access: JobCardAccess): boolean {
  const roles = access?.roles ?? [];
  return (
    isExternalTourManager(access) ||
    (roles.length > 0 && roles.every((role) => role === "Tour Manager"))
  );
}

/**
 * Whether the server answers this person's read of the customer app invites. It refuses everyone
 * else outright, and an unanswered refusal would replace the whole page with an error.
 */
export function canReadCustomerInvites(access: JobCardAccess): boolean {
  return (
    !isExternalTourManager(access) && Boolean(access?.permissions?.includes(P.VIEW_TRAVELLERS))
  );
}

/**
 * Whether the server answers this person's reads of the Traveller app's parts. All of them ask for
 * Operations with the whole trip, so nobody is shown a tab whose parts refuse them. Whose trip it is
 * comes with the Job Card (`wholeTrip`); before that only the permission is known.
 */
export function canOpenTravellerApp(access: JobCardAccess, wholeTrip = true): boolean {
  return (
    wholeTrip &&
    !isExternalTourManager(access) &&
    Boolean(access?.permissions?.includes(P.MANAGE_OPERATIONS))
  );
}

function travelDates({ travelEndDate, travelStartDate }: JobCardRecord) {
  if (!travelStartDate) {
    return "Dates pending";
  }
  const start = formatDisplayDate(travelStartDate);
  return !travelEndDate || travelEndDate === travelStartDate
    ? start
    : `${start} – ${formatDisplayDate(travelEndDate)}`;
}

function paxAndRooms({ confirmedPax, roomCount }: JobCardRecord, unit = "") {
  return `${confirmedPax}${unit}${roomCount ? ` · ${roomCount} rooms` : ""}`;
}

export function jobCardClient({ jobCard, proposal, query }: JobCardPayload): string {
  return jobCard.clientName || query?.clientName || proposal?.clientName || "Client not set";
}

function jobCardDestination({ jobCard, query }: JobCardPayload): string {
  return jobCard.destination || query?.destination || "Destination pending";
}

export function jobCardChips(payload: JobCardPayload, today: string): RecordChip[] {
  const { jobCard } = payload;
  const toGo = daysToGo(jobCard.travelStartDate, jobCard.travelEndDate, today);
  return [
    { id: "destination", label: jobCardDestination(payload) },
    { id: "dates", label: travelDates(jobCard) },
    ...(toGo && jobCard.status !== "Closed" ? [{ id: "to-go", label: toGo }] : []),
    { id: "pax", label: paxAndRooms(jobCard, " pax") },
  ];
}

interface JobCardFormLinks {
  _linkedProposalCode?: string;
  _linkedRecordId?: string;
  _linkedRecordLabel?: string;
}

/** The codes this page knows, for the Job Card's own form when its lists do not hold them. */
export function jobCardFormLinks({ proposal, query }: JobCardPayload): JobCardFormLinks {
  const links: JobCardFormLinks = {};
  if (proposal) {
    links._linkedProposalCode = proposal.proposalCode;
  }
  if (query) {
    links._linkedRecordId = query.id;
    links._linkedRecordLabel = `${query.queryCode} - ${query.clientName}`;
  }
  return links;
}

function queryContext(query: JobCardPayload["query"]) {
  if (!query) {
    return "Not linked";
  }
  const contracting =
    query.contractingStatus && query.contractingStatus !== query.salesStatus
      ? ` · Contracting ${query.contractingStatus}`
      : "";
  return `${query.queryCode} · Sales ${displayPortalTerm(query.salesStatus)}${contracting}`;
}

export function tripFacts(payload: JobCardPayload): RecordFact[] {
  const { jobCard, proposal, query } = payload;
  return [
    { id: "client", label: "Client", value: jobCardClient(payload) },
    { id: "destination", label: "Destination", value: jobCardDestination(payload) },
    { id: "dates", label: "Travel dates", value: travelDates(jobCard) },
    { id: "pax", label: "Pax", value: paxAndRooms(jobCard) },
    { id: "query", label: "Query", value: queryContext(query) },
    {
      id: "proposal",
      label: "Proposal",
      value: proposal ? `${proposal.proposalCode} · ${proposal.status}` : "Not linked",
    },
    ...(proposal?.itinerarySummary
      ? [
          {
            id: "itinerary",
            label: "Itinerary summary",
            value: proposal.itinerarySummary,
            wide: true,
          },
        ]
      : []),
  ];
}

const UNASSIGNED = "Unassigned";

export function teamFacts(job: JobCardRecord, access: JobCardAccess): RecordFact[] {
  const contracting = {
    id: "contracting",
    label: "Contracting",
    value: job.contractingOwnerName || UNASSIGNED,
  };
  if (readsAsTourManager(access)) {
    return [contracting];
  }
  const ticketing = job.ticketingRequired === false ? "Not needed" : UNASSIGNED;
  return [
    contracting,
    { id: "operations", label: "Operations", value: job.operationsOwnerName || UNASSIGNED },
    { id: "ticketing", label: "Ticketing", value: job.ticketingOwnerName || ticketing },
    { id: "tour-manager", label: "Tour Manager", value: job.tourManagerName || UNASSIGNED },
  ];
}

const narrowedTo = (path: string) => (jobCardId: string) => `${path}?jc=${jobCardId}`;
/** The trip's own page in Operations, with the panel for this count open. */
const onTrip = (panel: string) => (jobCardId: string) =>
  `/portal/operations/trip/${jobCardId}${panel && `?thing=${panel}.${jobCardId}`}`;

interface CountTarget {
  list: string;
  /** Beside the page itself: the right to see what is in the panel. */
  needs?: string;
  page: string;
  to: (jobCardId: string) => string;
}

/** The list behind each count, and the page that must be open to this person to link to it. */
const COUNT_LISTS = {
  finance: { list: "invoices", page: "finance", to: narrowedTo("/portal/finance") },
  hotels: { list: "rooming", page: "operations-hotels", to: onTrip("rooms") },
  passports: { list: "passports", needs: P.VIEW_VISA, page: "operations", to: onTrip("passports") },
  tickets: { list: "tickets", page: "tickets", to: narrowedTo("/portal/tickets") },
  tourManager: { list: "tour managers", page: "operations-managers", to: onTrip("tourManager") },
  travellers: { list: "travellers", page: "operations", to: onTrip("") },
  visas: { list: "visas", needs: P.VIEW_VISA, page: "operations", to: onTrip("visas") },
} satisfies Record<string, CountTarget>;

export interface CountList {
  href: string;
  list: string;
}

/** The lists this person may open, already narrowed to one Job Card, by the count they explain. */
export function jobCardCountLists(
  jobCardId: string,
  access: JobCardAccess
): Map<string, CountList> {
  return new Map(
    Object.entries<CountTarget>(COUNT_LISTS).flatMap(([key, { list, needs, page, to }]) =>
      canAccessPage(access, page) && (!needs || hasPermission(access, needs))
        ? [[key, { href: to(encodeURIComponent(jobCardId)), list }] as const]
        : []
    )
  );
}

const KILOBYTE = 1024;

export function formatFileSize(bytes: number | undefined): string {
  if (!bytes) {
    return "0 B";
  }
  if (bytes < KILOBYTE) {
    return `${bytes} B`;
  }
  return bytes < KILOBYTE * KILOBYTE
    ? `${(bytes / KILOBYTE).toFixed(1)} KB`
    : `${(bytes / (KILOBYTE * KILOBYTE)).toFixed(1)} MB`;
}
