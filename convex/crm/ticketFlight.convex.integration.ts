import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://ticket-flight.test";
const PAGE = { cursor: null, numItems: 10 };
const STAFF = {
  // Runs the first trip only.
  operations: ["Operations"],
  sales: ["Sales"],
  ticketing: ["Head of Ticketing"],
} as const;
type StaffKey = keyof typeof STAFF;

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const tickets = await t.run(async (ctx) => {
    const staff = new Map<StaffKey, Id<"staffUsers">>();
    for (const key of ["operations", "sales", "ticketing"] as const) {
      const email = `${key}@ticket-flight.test`;
      staff.set(
        key,
        await ctx.db.insert("staffUsers", {
          active: true,
          authUserId: key,
          createdAt: NOW,
          email,
          emailNormalized: email,
          name: `Synthetic ${key}`,
          roles: [...STAFF[key]],
          updatedAt: NOW,
        })
      );
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${key}`,
        createdAt: NOW,
        legacyAuthUserId: key,
        status: "linked",
        updatedAt: NOW,
      });
    }
    const jobCard = (jobCode: string, operationsOwnerId?: string) =>
      ctx.db.insert("jobCards", {
        clientName: `Synthetic ${jobCode}`,
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "accounts",
        jobCode,
        operationsOwnerId,
        queryType: "MICE",
        status: "Open",
        updatedAt: NOW,
      });
    const pnr = (jobCardId: Id<"jobCards">, pnrCode: string, airline: string, route: string) =>
      ctx.db.insert("pnrs", {
        airline,
        createdAt: NOW,
        createdBy: "ticketing",
        issuedSeats: 0,
        jobCardId,
        pnrCode,
        route,
        totalSeats: 2,
        updatedAt: NOW,
      });
    const ticket = (jobCardId: Id<"jobCards">, pnrId?: Id<"pnrs">) =>
      ctx.db.insert("tickets", {
        createdAt: NOW,
        createdBy: "ticketing",
        jobCardId,
        paymentType: "Company Paid",
        pnrId,
        ticketStatus: "Pending Issue",
        updatedAt: NOW,
      });
    const [own, other] = await Promise.all([
      jobCard("JC-OWN", staff.get("operations")),
      jobCard("JC-OTHER"),
    ]);
    const [ownPnr, otherPnr] = await Promise.all([
      pnr(own, "OWNPNR", "Synthetic Air", "BOM-DPS"),
      pnr(other, "OTHPNR", "Other Air", "DEL-DXB"),
    ]);
    const [noPnrTicket, otherTicket, ownTicket, strayPnrTicket] = await Promise.all([
      ticket(own),
      ticket(other, otherPnr),
      ticket(own, ownPnr),
      // The writes refuse this pair; an old row could still hold it.
      ticket(own, otherPnr),
    ]);
    return {
      noPnr: noPnrTicket,
      other: otherTicket,
      own: ownTicket,
      strayPnr: strayPnrTicket,
    };
  });
  const actor = (key: StaffKey) =>
    t.withIdentity({
      email: `${key}@ticket-flight.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { actor, tickets };
}

describe("a ticket row carries the flight of its PNR", () => {
  test("Ticketing gets the airline and route in the list, the single row and the dashboard", async () => {
    const { actor, tickets } = await setup();
    const ticketing = actor("ticketing");
    const [list, row, dashboard] = await Promise.all([
      ticketing.query(api.crm.ticketing.listTickets, { paginationOpts: PAGE }),
      ticketing.query(api.crm.ticketing.getTicketListRow, { ticketId: tickets.other }),
      ticketing.query(api.crm.ticketing.dashboard, { referenceNow: NOW }),
    ]);
    const flights = new Map(list.page.map((item) => [item.id, [item.airline, item.route]]));
    expect(flights.get(tickets.own)).toEqual(["Synthetic Air", "BOM-DPS"]);
    expect(flights.get(tickets.other)).toEqual(["Other Air", "DEL-DXB"]);
    expect(flights.get(tickets.noPnr)).toEqual(["", ""]);
    expect(row).toMatchObject({ airline: "Other Air", route: "DEL-DXB" });
    expect(dashboard.preview.find((item) => item.id === tickets.own)?.route).toBe("BOM-DPS");
  });

  test("the owner of one trip gets that trip's flight, and nothing of a PNR they cannot list", async () => {
    const { actor, tickets } = await setup();
    const operations = actor("operations");
    const [list, pnrs, otherRow] = await Promise.all([
      operations.query(api.crm.ticketing.listTickets, { paginationOpts: PAGE }),
      operations.query(api.crm.ticketing.listPnrs, { paginationOpts: PAGE }),
      operations.query(api.crm.ticketing.getTicketListRow, { ticketId: tickets.other }),
    ]);
    expect(pnrs.page.map((pnr) => pnr.pnrCode)).toEqual(["OWNPNR"]);
    expect(otherRow).toBeNull();
    const flights = new Map(list.page.map((item) => [item.id, [item.airline, item.route]]));
    expect([...flights.keys()].sort()).toEqual(
      [tickets.noPnr, tickets.own, tickets.strayPnr].sort()
    );
    expect(flights.get(tickets.own)).toEqual(["Synthetic Air", "BOM-DPS"]);
    expect(flights.get(tickets.strayPnr)).toEqual(["", ""]);
  });

  test("staff without the ticketing right are refused", async () => {
    const { actor } = await setup();
    await expect(
      actor("sales").query(api.crm.ticketing.listTickets, { paginationOpts: PAGE })
    ).rejects.toThrow("FORBIDDEN");
  });
});
