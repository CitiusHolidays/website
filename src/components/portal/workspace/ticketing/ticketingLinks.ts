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
