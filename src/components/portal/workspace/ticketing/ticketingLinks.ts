import { buildDashboardListUrl, buildFigureHref } from "@/lib/portal/dashboardLinks";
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
  { figure: "ticketsPending", label: "Pending", total: "pending" },
  { figure: "ticketsIssued", label: "Issued", total: "issued" },
  { figure: "groupTickets", label: "Group tickets", total: "groupTickets" },
  { figure: "fitTickets", label: "FIT tickets", total: "fitTickets" },
  { figure: null, label: "PNRs", total: "pnrCount" },
] as const;

/** The list of what a total counts, for the same dates. */
export function countedListUrl({ figure }: (typeof COUNTED_LISTS)[number], dateRange: DateRange) {
  return figure ? buildFigureHref(figure, urlDates(dateRange)) : pnrListUrl(dateRange);
}
