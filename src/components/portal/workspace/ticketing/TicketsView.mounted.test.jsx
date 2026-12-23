import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { createTicketingDom, mountTicketing } from "./ticketingTestDom";

const dom = createTicketingDom("/portal/tickets");
let TicketsView;
beforeAll(async () => {
  await dom.install();
  ({ TicketsView } = await import("./TicketsView"));
});
afterAll(dom.close);
afterEach(dom.reset);

const TICKET = {
  airline: "IndiGo",
  cabinClass: "Business",
  id: "ticket-1",
  jobCardId: "jc-1",
  jobCode: "JC/1",
  pnrCode: "8QYGHS",
  pnrId: "pnr-1",
  route: "BOM-DPS",
  seatNumber: "12A",
  ticketNumber: "883-1",
  ticketStatus: "Issued",
  ticketType: "Group Ticket",
  travellerId: "t-1",
  travellerName: "Asha Patel",
};
const JOB_CARDS = [{ id: "jc-1", jobCode: "JC/1", travelStartDate: "2027-02-04" }];

function mountTickets(props = {}) {
  const calls = {
    deleteItem: mock(async () => undefined),
    openModal: mock(() => undefined),
    removeTicket: mock(async () => undefined),
  };
  return mountTicketing(
    <TicketsView
      deleteSelected={async () => true}
      has={(permission) => permission === P.MANAGE_TICKETING}
      jobCards={JOB_CARDS}
      removeManyTickets={async () => undefined}
      rows={[TICKET]}
      {...calls}
      {...props}
    />
  ).then((view) => ({ ...view, ...calls }));
}

describe("All Tickets", () => {
  test("The row holds the traveller, Job Card, number, PNR, date and status", async () => {
    const view = await mountTickets();
    expect(view.headers()).toEqual([
      "",
      "Traveller",
      "Job Card",
      "Ticket number",
      "PNR",
      "Travel date",
      "Status",
      "Action",
    ]);
    expect(view.row(0)).toContain("04/02/2027");
    expect(view.row(0)).not.toContain("Business");
    await view.unmount();
  });

  test("A phone card leaves out what the table keeps behind Columns", async () => {
    dom.phone();
    const view = await mountTickets();
    expect(view.cards()).not.toContain("Business");
    expect(view.cards()).not.toContain("12A");
    await view.unmount();
  });

  test("The airline and route sit under the PNR, in the table and on a phone card", async () => {
    const view = await mountTickets();
    expect(view.row(0)).toContain("IndiGo, BOM-DPS");
    await view.unmount();
    dom.phone();
    const phone = await mountTickets();
    expect(phone.cards()).toContain("IndiGo, BOM-DPS");
    await phone.unmount();
  });

  test("A ticket without a flight, or without a PNR, adds no line", async () => {
    const view = await mountTickets({
      rows: [
        { ...TICKET, airline: "", route: "" },
        { ...TICKET, airline: "", id: "ticket-2" },
        { ...TICKET, airline: "", id: "ticket-3", pnrCode: "", route: "" },
      ],
    });
    expect(view.container.querySelectorAll('tbody [title*="BOM-DPS"]')).toHaveLength(1);
    expect(view.row(0)).not.toContain(",");
    expect(view.row(1)).toContain("CopyBOM-DPS");
    expect(view.row(2)).not.toContain("8QYGHS");
    await view.unmount();
  });

  test("A travel date is never guessed", async () => {
    const view = await mountTickets({
      rows: [
        { ...TICKET, travelBatchCode: "B02" },
        { ...TICKET, id: "ticket-2", jobCardId: "jc-9" },
      ],
    });
    expect(view.row(0)).toContain("Set by series");
    expect(view.row(0)).not.toContain("04/02/2027");
    expect(view.row(1)).toContain("Not loaded");
    await view.unmount();
  });

  test("Only open work is marked, with its reason", async () => {
    const view = await mountTickets({
      rows: [TICKET, { ...TICKET, id: "ticket-2", ticketStatus: "Reissue Required" }],
    });
    const marks = [...view.container.querySelectorAll("tbody tr")].map((row) =>
      row.getAttribute("data-attention")
    );
    expect(marks).toEqual([null, "danger"]);
    await view.unmount();
  });

  test("Edit opens the ticket's form, and Delete asks for that ticket", async () => {
    const view = await mountTickets();
    await view.click("Edit 883-1");
    expect(view.openModal.mock.calls[0][0]).toBe("ticket");
    expect(view.openModal.mock.calls[0][1]).toMatchObject({
      cabinClass: "Business",
      entityId: "ticket-1",
      pnrId: "pnr-1",
      travellerId: "t-1",
    });
    await view.openMenu("More actions for 883-1");
    await view.click("Delete 883-1");
    expect(view.deleteItem).toHaveBeenCalledWith("883-1", view.removeTicket, {
      ticketId: "ticket-1",
    });
    await view.unmount();
  });

  test("Staff who can only view get no action, no selection and no date they may not read", async () => {
    const view = await mountTickets({ has: () => false, jobCards: undefined });
    expect(view.headers()).toEqual(["Traveller", "Job Card", "Ticket number", "PNR", "Status"]);
    expect(view.container.querySelector('input[type="checkbox"]')).toBeNull();
    await view.unmount();
  });
});
