/** The ticketing cells of one sheet row that decide how many tickets it makes on its PNRs. */
export interface TicketingSheetCells {
  ticketing?: {
    domesticPnr?: string;
    domesticTicket?: string;
    internationalPnr?: string;
  };
}

/**
 * The PNR codes of one cell: the export joins a guest's PNRs with " / ", and a doubled separator
 * leaves empty tokens that name no PNR. The same code twice, in any case, is one PNR.
 */
function pnrCodesInCell(value: string | undefined) {
  const codes = new Set<string>();
  for (const raw of (value ?? "").split("/")) {
    const code = raw.trim();
    if (code) {
      codes.add(code.toUpperCase());
    }
  }
  return [...codes];
}

/** One PNR code for each ticket the journey makes: two numbers on one PNR are two tickets. */
function entryPnrCodes(
  kind: "International" | "Domestic",
  pnrCell: string | undefined,
  ticketCell?: string
) {
  const pnrCodes = pnrCodesInCell(pnrCell);
  const [onlyPnr] = pnrCodes;
  if (kind === "Domestic" && pnrCodes.length === 1 && onlyPnr) {
    const ticketCount = Math.max(1, pnrCodesInCell(ticketCell).length);
    return Array.from({ length: ticketCount }, () => onlyPnr);
  }
  return pnrCodes;
}

/** How many tickets a sheet's rows will make on each PNR code that has no PNR yet. */
export function newPnrSeatsForRows(rows: readonly TicketingSheetCells[]) {
  const seats = new Map<string, number>();
  for (const { ticketing } of rows) {
    const pnrCodes = [
      ...entryPnrCodes("International", ticketing?.internationalPnr),
      ...entryPnrCodes("Domestic", ticketing?.domesticPnr, ticketing?.domesticTicket),
    ];
    for (const pnrCode of pnrCodes) {
      seats.set(pnrCode, (seats.get(pnrCode) ?? 0) + 1);
    }
  }
  return [...seats.entries()].map(([pnrCode, seatCount]) => ({ pnrCode, seatCount }));
}
