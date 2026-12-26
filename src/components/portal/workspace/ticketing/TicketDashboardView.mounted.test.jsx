import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { getListFilterConfig, VIEWS_WITH_JOB_CARD_FILTER } from "@/lib/portal/listFilterConfig";
import { createTicketingDom, mountTicketing } from "./ticketingTestDom";

const dom = createTicketingDom("/portal/ticketing");
let TicketDashboardView;
beforeAll(async () => {
  await dom.install();
  ({ TicketDashboardView } = await import("./TicketDashboardView"));
});
afterAll(dom.close);
afterEach(dom.reset);

const DIGIT = /\d/;
const SUMMARY = {
  aggregateCoverage: { bucketCount: 1, complete: true, scope: "all", updatedAt: null },
  attention: 142,
  fitTickets: 112,
  groupTickets: 2816,
  issued: 1967,
  issuedSeats: 2063,
  pending: 738,
  pnrCount: 177,
  preview: [{ id: "ticket-1", jobCode: "JC/1", ticketStatus: "Issued", travellerName: "Asha" }],
  totalSeats: 3435,
};
const mountDashboard = (props = {}) =>
  mountTicketing(
    <TicketDashboardView
      dateRange={{ from: "2026-12-01", to: "2026-12-31" }}
      deleteItem={async () => undefined}
      deleteSelected={async () => true}
      has={(permission) => permission === P.MANAGE_TICKETING}
      openModal={() => undefined}
      removeManyTickets={async () => undefined}
      removeTicket={async () => undefined}
      summary={SUMMARY}
      {...props}
    />
  );
const DATES = "from=2026-12-01&to=2026-12-31";

describe("Ticket Dashboard", () => {
  test("Every total leads to the list it counts, for the same dates", async () => {
    const view = await mountDashboard();
    const links = Object.fromEntries(
      [...view.container.querySelectorAll("a")].map((link) => [
        link.textContent,
        link.getAttribute("href"),
      ])
    );
    expect(links).toEqual({
      "All tickets": `/portal/tickets?${DATES}`,
      "FIT tickets112": `/portal/tickets?${DATES}&f_ticketType=FIT+Ticket`,
      "Group tickets2,816": `/portal/tickets?${DATES}&f_ticketType=Group+Ticket`,
      "Issued1,967": `/portal/tickets?${DATES}&f_ticketStatus=Issued`,
      "Name change": `/portal/tickets?${DATES}&f_ticketStatus=Name+Change+Required`,
      Pending738: `/portal/tickets?${DATES}&f_ticketStatus=Pending+Issue`,
      PNRs177: `/portal/flights?${DATES}&tab=pnrs`,
      "Refund pending": `/portal/tickets?${DATES}&f_ticketStatus=Refund+Pending`,
      Reissue: `/portal/tickets?${DATES}&f_ticketStatus=Reissue+Required`,
      "Seats issued2,063 of 3,435": `/portal/flights?${DATES}&tab=pnrs`,
    });
    expect(view.container.textContent).toContain("Attention142");
    await view.unmount();
  });

  test("Totals that are not ready show the notice of the home and no figure", async () => {
    const view = await mountDashboard({
      summary: { ...SUMMARY, aggregateCoverage: { ...SUMMARY.aggregateCoverage, complete: false } },
    });
    expect(view.container.querySelector('[role="status"]').textContent).toContain(
      "Some totals are still updating"
    );
    const strip = view.container.querySelector('[aria-label="Ticket totals"]').textContent;
    expect(strip).toContain("Pending–");
    expect(strip).toContain("Attention–");
    expect(strip).not.toMatch(DIGIT);
    await view.unmount();
  });

  test("The page offers no filter that would change nothing", () => {
    expect(getListFilterConfig("ticketing")).toEqual([]);
    expect(VIEWS_WITH_JOB_CARD_FILTER).not.toContain("ticketing");
  });
});
