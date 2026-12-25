import { buildDashboardListUrl } from "@/lib/portal/dashboardLinks";
import type { TicketDashboardViewProps } from "../portalViewTypes";

export type DateRange = TicketDashboardViewProps["dateRange"];

function urlDates({ from, to }: DateRange) {
  return { from: from ?? null, to: to ?? null };
}

/** The full ticket list for the same dates. */
export function ticketListUrl(dateRange: DateRange, listFilters: Record<string, string> = {}) {
  return buildDashboardListUrl({ dateRange: urlDates(dateRange), listFilters, view: "tickets" });
}

/** The PNR view of Flights for the same dates. */
export function pnrListUrl(dateRange: DateRange) {
  const url = buildDashboardListUrl({ dateRange: urlDates(dateRange), view: "flights" });
  return `${url}${url.includes("?") ? "&" : "?"}tab=pnrs`;
}

/** The three statuses the Attention total adds up. The list filters by one status at a time. */
export const ATTENTION_STATUSES = [
  { label: "Name change", status: "Name Change Required" },
  { label: "Reissue", status: "Reissue Required" },
  { label: "Refund pending", status: "Refund Pending" },
];

/** The totals that count records one by one, each with the list of those records. */
export const COUNTED_LISTS = [
  {
    label: "Pending",
    total: "pending",
    url: (dates: DateRange) => ticketListUrl(dates, { ticketStatus: "Pending Issue" }),
  },
  {
    label: "Issued",
    total: "issued",
    url: (dates: DateRange) => ticketListUrl(dates, { ticketStatus: "Issued" }),
  },
  {
    label: "Group tickets",
    total: "groupTickets",
    url: (dates: DateRange) => ticketListUrl(dates, { ticketType: "Group Ticket" }),
  },
  {
    label: "FIT tickets",
    total: "fitTickets",
    url: (dates: DateRange) => ticketListUrl(dates, { ticketType: "FIT Ticket" }),
  },
  { label: "PNRs", total: "pnrCount", url: pnrListUrl },
] as const;
