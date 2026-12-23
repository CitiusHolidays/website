import type { PortalJobCardOption, PortalTicketListRow } from "../../portalViewTypes";

interface TicketTravelDate {
  date?: string;
  instead?: string;
}

/** The airline and route of the ticket's PNR, on one line. */
export function flightOf(row: PortalTicketListRow) {
  return [row.airline, row.route].filter(Boolean).join(", ");
}

/**
 * The Job Card holds one start date. A traveller in a series travels on another, so then the answer is
 * where to look instead of the wrong day.
 */
export function ticketTravelDate(
  row: PortalTicketListRow,
  jobCards: ReadonlyMap<string, PortalJobCardOption>
): TicketTravelDate {
  if (row.travelBatchReference || row.travelBatchCode) {
    return { instead: "Set by series" };
  }
  const job = jobCards.get(row.jobCardId ?? "");
  return job ? { date: job.travelStartDate || undefined } : { instead: "Not loaded" };
}

export function jobCardsById(jobCards: readonly PortalJobCardOption[]) {
  return new Map(jobCards.map((job) => [String(job.id), job]));
}
