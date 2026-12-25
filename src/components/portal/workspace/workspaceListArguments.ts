import type { PortalAccessSnapshot } from "@/components/portal/PortalAccessContext";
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
  /** The viewer's own day, YYYY-MM-DD. */
  referenceDate: string;
  view: string;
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
        search: context.normalizedSearch || undefined,
        status: context.listFilters.status || undefined,
      }
    : {};
}

export function travellerListArguments(context: ListRequest) {
  const isTravellerView = ["hotels", "passport", "travellers"].includes(context.view);
  // The server refuses the expiry-urgency filter without Staff Workspace passport access.
  const urgencyFilterAllowed =
    context.view === "passport" && canViewPassportScansInWorkspace(context.access);
  return {
    ...propertiesWhen(isTravellerView, () => context.dateBounds),
    callingStatus:
      context.view === "travellers" ? context.listFilters.callingStatus || undefined : undefined,
    jobCardId: context.jobCardFilter || undefined,
    passportExpiryUrgency: urgencyFilterAllowed
      ? matchingOption(context.listFilters.passportExpiryUrgency, PASSPORT_EXPIRY_URGENCIES)
      : undefined,
    passportReferenceDate:
      urgencyFilterAllowed && context.listFilters.passportExpiryUrgency
        ? context.referenceDate
        : undefined,
    passportStatus:
      context.view === "passport" ? context.listFilters.passportStatus || undefined : undefined,
    roomType:
      context.view === "hotels"
        ? matchingOption(context.listFilters.roomType, ROOM_TYPES)
        : undefined,
    search: isTravellerView ? context.normalizedSearch || undefined : undefined,
    ticketStatus:
      context.view === "travellers" ? context.listFilters.ticketStatus || undefined : undefined,
    visaStatus:
      context.view === "travellers" ? context.listFilters.visaStatus || undefined : undefined,
  };
}

export function visaListArguments(context: ListRequest) {
  return {
    jobCardId: context.jobCardFilter || undefined,
    status:
      context.view === "visa"
        ? matchingOption(context.listFilters.status, VISA_STATUSES)
        : undefined,
  };
}

export function pnrListArguments(context: ListRequest) {
  return {
    jobCardId: context.jobCardFilter || undefined,
    status: context.view === "flights" ? context.listFilters.status || undefined : undefined,
  };
}

export function ticketListArguments(context: ListRequest) {
  return {
    jobCardId: context.jobCardFilter || undefined,
    ticketStatus:
      context.view === "tickets"
        ? matchingOption(context.listFilters.ticketStatus, TICKET_FILTER_STATUSES)
        : undefined,
  };
}

export function invoiceListArguments(context: ListRequest) {
  return {
    jobCardId: context.jobCardFilter || undefined,
    status: context.view === "finance" ? context.listFilters.status || undefined : undefined,
  };
}

export function approvalListArguments(context: ListRequest) {
  return {
    status: context.listFilters.status || undefined,
    type: context.listFilters.type || undefined,
  };
}
