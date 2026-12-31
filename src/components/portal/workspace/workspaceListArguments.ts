import type { PortalAccessSnapshot } from "@/components/portal/PortalAccessContext";
import { PASSPORT_CHECK_STATUSES } from "@/lib/portal/passportCheck";
import { endOfDateOnly, parseDateOnly } from "@/lib/portal/periodFilter";
import { canViewPassportScansInWorkspace } from "@/lib/portal/permissions";
import { queryHistoryScopeForView } from "@/lib/portal/queryHistory";
import { propertiesWhen } from "../../../lib/runtimeValues";
import type { ListFiltersState } from "./workspaceStateTypes";

const TICKET_FILTER_STATUSES = [
  "Cancelled",
  "Issued",
  "Name Change Required",
  "Pending Issue",
  "Refund Pending",
  "Refunded",
  "Reissue Required",
] as const;
const PASSPORT_EXPIRY_URGENCIES = ["critical", "expired", "ok", "unknown", "warning"] as const;
const ROOM_TYPES = ["Twin", "Single", "Double", "Triple", "Child with Bed", "Family Room"] as const;
const TICKET_TYPES = ["FIT Ticket", "Group Ticket"] as const;
const LEAVE_STATUSES = ["Rejected", "Pending", "Approved"] as const;
const VISA_STATUSES = [
  "Rejected",
  "Checklist Shared",
  "Approved",
  "Not Required",
  "Not Started",
  "Documents Pending",
  "Documents Verified",
  "Appointment Scheduled",
  "Submitted",
  "Awaiting",
  "Re-applied",
] as const;

export function matchingOption<const Options extends readonly string[]>(
  value: string | undefined,
  options: Options
): Options[number] | undefined {
  return options.find((option) => option === value);
}

export interface DateBounds {
  createdAtFrom?: number;
  createdAtTo?: number;
}

/** What a page asks its list for: everything of the address that decides which records it shows. */
export interface ListRequest {
  access: PortalAccessSnapshot | null | undefined;
  dateBounds: DateBounds;
  jobCardFilter: string;
  listFilters: ListFiltersState;
  normalizedSearch: string;
  /**
   * The India calendar day, YYYY-MM-DD, for the passport expiry filter.
   * Falls back to referenceDate when omitted.
   */
  passportReferenceDate?: string;
  pnrListOpen?: boolean;
  /** The viewer's own day, YYYY-MM-DD. */
  referenceDate: string;
  view: string;
}

/** The dates of the page, for its own list. A form on another page reads the whole list. */
function pageDates({ dateBounds, view }: ListRequest, listView: string): DateBounds {
  return view === listView ? dateBounds : {};
}

/** The `show` filter, where the page has one and the server knows the value. */
function shownSet<const Sets extends readonly string[]>(
  { listFilters, view }: ListRequest,
  views: readonly string[],
  sets: Sets
) {
  return views.includes(view) ? matchingOption(listFilters.show, sets) : undefined;
}

export function buildDateBounds(
  dateRangeArg: { from?: string; to?: string } | undefined
): DateBounds {
  return {
    createdAtFrom: dateRangeArg?.from ? (parseDateOnly(dateRangeArg.from) ?? undefined) : undefined,
    createdAtTo: dateRangeArg?.to ? (endOfDateOnly(dateRangeArg.to) ?? undefined) : undefined,
  };
}

/** The filters both the list and the calendar send. */
export function queryListFilters(context: ListRequest) {
  return {
    ...context.dateBounds,
    contractingStatus: context.listFilters.contractingStatus || undefined,
    historyScope: queryHistoryScopeForView(context.view, context.listFilters),
    leadStage: context.listFilters.leadStage || undefined,
    needsJobCard: context.view === "accounts-job-cards" || undefined,
    queryType: context.listFilters.queryType || undefined,
    salesStatus: context.listFilters.salesStatus || undefined,
    search: context.normalizedSearch || undefined,
    show: shownSet(
      context,
      ["queries", "pipeline", "contracting"],
      ["active", "costing", "needsYou", "toCost", "yours"]
    ),
  };
}

export function proposalListArguments(context: ListRequest) {
  return context.view === "proposals"
    ? {
        ...context.dateBounds,
        search: context.normalizedSearch || undefined,
        status: context.listFilters.status || undefined,
      }
    : {};
}

export function jobCardListArguments(context: ListRequest) {
  return context.view === "job-cards"
    ? {
        ...context.dateBounds,
        queryType: context.listFilters.queryType || undefined,
        referenceDate: context.listFilters.show === "departing" ? context.referenceDate : undefined,
        search: context.normalizedSearch || undefined,
        show: shownSet(context, ["job-cards"], ["departing", "open"]),
        status: context.listFilters.status || undefined,
      }
    : {};
}

export function travellerListArguments(context: ListRequest) {
  const isTravellerView = ["hotels", "passport", "travellers"].includes(context.view);
  // The server refuses these two filters without Staff Workspace passport access.
  const passportFiltersAllowed =
    context.view === "passport" && canViewPassportScansInWorkspace(context.access);
  return {
    ...propertiesWhen(isTravellerView, () => context.dateBounds),
    callingStatus:
      context.view === "travellers" ? context.listFilters.callingStatus || undefined : undefined,
    jobCardId: context.jobCardFilter || undefined,
    passportCheckStatus: passportFiltersAllowed
      ? matchingOption(context.listFilters.passportCheckStatus, PASSPORT_CHECK_STATUSES)
      : undefined,
    passportExpiryUrgency: passportFiltersAllowed
      ? matchingOption(context.listFilters.passportExpiryUrgency, PASSPORT_EXPIRY_URGENCIES)
      : undefined,
    passportReferenceDate:
      passportFiltersAllowed && context.listFilters.passportExpiryUrgency
        ? (context.passportReferenceDate ?? context.referenceDate)
        : undefined,
    passportStatus:
      context.view === "passport" ? context.listFilters.passportStatus || undefined : undefined,
    roomType:
      context.view === "hotels"
        ? matchingOption(context.listFilters.roomType, ROOM_TYPES)
        : undefined,
    search: isTravellerView ? context.normalizedSearch || undefined : undefined,
    show: shownSet(
      context,
      ["travellers"],
      ["detailsMissing", "visaNotReady", "withoutHotel", "withoutPassport", "withoutTourManager"]
    ),
    ticketStatus:
      context.view === "travellers" ? context.listFilters.ticketStatus || undefined : undefined,
    visaStatus:
      context.view === "travellers" ? context.listFilters.visaStatus || undefined : undefined,
  };
}

export function visaListArguments(context: ListRequest) {
  return {
    ...pageDates(context, "visa"),
    jobCardId: context.jobCardFilter || undefined,
    show: shownSet(context, ["visa"], ["pending"]),
    status:
      context.view === "visa"
        ? matchingOption(context.listFilters.status, VISA_STATUSES)
        : undefined,
  };
}

export function pnrListArguments(context: ListRequest) {
  return {
    ...pageDates(context, context.pnrListOpen ? "flights" : ""),
    jobCardId: context.jobCardFilter || undefined,
    status: context.view === "flights" ? context.listFilters.status || undefined : undefined,
  };
}

export function ticketListArguments(context: ListRequest) {
  return {
    ...pageDates(context, "tickets"),
    jobCardId: context.jobCardFilter || undefined,
    show: shownSet(context, ["tickets"], ["attention", "refundOrCancelled"]),
    ticketStatus:
      context.view === "tickets"
        ? matchingOption(context.listFilters.ticketStatus, TICKET_FILTER_STATUSES)
        : undefined,
    ticketType:
      context.view === "tickets"
        ? matchingOption(context.listFilters.ticketType, TICKET_TYPES)
        : undefined,
  };
}

export function invoiceListArguments(context: ListRequest) {
  return {
    ...pageDates(context, "finance"),
    jobCardId: context.jobCardFilter || undefined,
    referenceDate: context.listFilters.show === "overdue" ? context.referenceDate : undefined,
    show: shownSet(context, ["finance"], ["overdue", "unpaid"]),
    status: context.view === "finance" ? context.listFilters.status || undefined : undefined,
  };
}

export function leaveListArguments(context: ListRequest) {
  const { listFilters, referenceDate } = context;
  return {
    referenceDate: listFilters.show === "awayThisWeek" ? referenceDate : undefined,
    show: shownSet(context, ["employees-on-leave"], ["awayThisWeek"]),
    staffId: listFilters.staffId || undefined,
    status: matchingOption(listFilters.status, LEAVE_STATUSES),
  };
}

export function approvalListArguments(context: ListRequest) {
  return {
    ...pageDates(context, "approvals"),
    status: context.listFilters.status || undefined,
    type: context.listFilters.type || undefined,
  };
}
