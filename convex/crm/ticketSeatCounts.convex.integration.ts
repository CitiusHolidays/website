import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { answerDatabaseCallsTogether } from "../testSupport/databaseCallsTogether.fixture";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://ticket-seats.test";

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  onTestFinished(answerDatabaseCallsTogether());
  const { jobCardId, travellerIds } = await t.run(async (ctx) => {
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "admin",
      createdAt: NOW,
      email: "admin@ticket-seats.test",
      emailNormalized: "admin@ticket-seats.test",
      name: "Synthetic admin",
      roles: ["Admin"],
      updatedAt: NOW,
    });
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: `${ISSUER}|admin`,
      createdAt: NOW,
      legacyAuthUserId: "admin",
      status: "linked",
      updatedAt: NOW,
    });
    const jobId = await ctx.db.insert("jobCards", {
      clientName: "Synthetic seats",
      confirmedPax: 3,
      createdAt: NOW,
      createdBy: "accounts",
      jobCode: "JC-SEATS",
      queryType: "MICE",
      status: "Open",
      updatedAt: NOW,
    });
    const traveller = (fullName: string) =>
      ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "ops",
        foodPreference: "Veg",
        fullName,
        guestType: "Client",
        jobCardId: jobId,
        passportStatus: "Pending",
        paymentType: "Company Paid",
        roomType: "Twin",
        ticketStatus: "Pending Issue",
        updatedAt: NOW,
        visaRequired: false,
        visaStatus: "Not Required",
      });
    const [asha, ravi] = await Promise.all([
      traveller("Synthetic Asha"),
      traveller("Synthetic Ravi"),
    ]);
    return { jobCardId: jobId, travellerIds: { asha, ravi } };
  });
  const staff = t.withIdentity({
    email: "admin@ticket-seats.test",
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  const addPnr = async (pnrCode: string) => {
    const { id } = await staff.mutation(api.crm.ticketing.createPnr, {
      airline: "Synthetic Air",
      jobCardId,
      pnrCode,
      route: "BOM-DPS",
      totalSeats: 8,
    });
    return id;
  };
  const addTicket = async (
    pnrId: Id<"pnrs">,
    travellerId?: Id<"travellers">,
    ticketStatus: Doc<"tickets">["ticketStatus"] = "Issued"
  ) => {
    const { id } = await staff.mutation(api.crm.ticketing.createTicket, {
      jobCardId,
      paymentType: "Company Paid",
      pnrId,
      ticketStatus,
      travellerId,
    });
    return id;
  };
  const seats = async (pnrId: Id<"pnrs">) =>
    (await staff.query(api.crm.ticketing.getPnrListRow, { pnrId }))?.issuedSeats;
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  /** The stored ticket status of Asha, then of Ravi. */
  const statuses = () =>
    t.run(async (ctx) => [
      (await ctx.db.get("travellers", travellerIds.asha))?.ticketStatus ?? null,
      (await ctx.db.get("travellers", travellerIds.ravi))?.ticketStatus ?? null,
    ]);
  return { addPnr, addTicket, seats, settle, staff, statuses, t, travellerIds };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a deleted ticket frees its seat once", () => {
  test("one issued ticket", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("ONE111");
    const [first] = [await f.addTicket(pnrId), await f.addTicket(pnrId)];
    expect(await f.seats(pnrId)).toBe(2);
    await f.staff.mutation(api.crm.ticketing.removeTicket, { ticketId: first });
    expect(await f.seats(pnrId)).toBe(1);
  });

  test("many issued tickets of two PNRs, and none for one that was not issued", async () => {
    const f = await setup();
    const [pnrId, otherPnrId] = await Promise.all([f.addPnr("MANY11"), f.addPnr("MANY22")]);
    const ticketIds: Id<"tickets">[] = [];
    for (let index = 0; index < 5; index += 1) {
      ticketIds.push(await f.addTicket(pnrId));
    }
    ticketIds.push(await f.addTicket(otherPnrId));
    ticketIds.push(await f.addTicket(pnrId, undefined, "Pending Issue"));
    await f.addTicket(pnrId);
    await f.addTicket(otherPnrId);
    expect([await f.seats(pnrId), await f.seats(otherPnrId)]).toEqual([6, 2]);
    await f.staff.mutation(api.crm.ticketing.removeManyTickets, { ticketIds });
    expect([await f.seats(pnrId), await f.seats(otherPnrId)]).toEqual([1, 1]);
  });

  test("a deleted traveller's issued tickets", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("GONE11");
    await f.addTicket(pnrId, f.travellerIds.asha);
    await f.addTicket(pnrId, f.travellerIds.asha);
    await f.addTicket(pnrId, f.travellerIds.asha, "Pending Issue");
    await f.addTicket(pnrId, f.travellerIds.ravi);
    expect(await f.seats(pnrId)).toBe(3);
    await f.staff.mutation(api.crm.travellers.remove, { travellerId: f.travellerIds.asha });
    await f.settle();
    expect(await f.t.run((ctx) => ctx.db.query("tickets").collect())).toHaveLength(1);
    expect(await f.seats(pnrId)).toBe(1);
  });
});

describe("a traveller's ticket status follows the tickets they hold", () => {
  test("a ticket moved to someone else, then cleared of its traveller", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("MOVE11");
    const ticketId = await f.addTicket(pnrId, f.travellerIds.asha);
    expect(await f.statuses()).toEqual(["Issued", "Pending Issue"]);
    await f.staff.mutation(api.crm.ticketing.updateTicket, {
      ticketId,
      travellerId: f.travellerIds.ravi,
    });
    expect(await f.statuses()).toEqual(["Pending Issue", "Issued"]);
    await f.staff.mutation(api.crm.ticketing.updateTicket, { ticketId, travellerId: "" });
    expect(await f.statuses()).toEqual(["Pending Issue", "Pending Issue"]);
    expect(await f.seats(pnrId)).toBe(1);
  });

  test("a moved ticket leaves both with what else they hold", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("MOVE22");
    const ticketId = await f.addTicket(pnrId, f.travellerIds.asha, "Cancelled");
    await f.addTicket(pnrId, f.travellerIds.asha);
    await f.addTicket(pnrId, f.travellerIds.ravi);
    await f.staff.mutation(api.crm.ticketing.updateTicket, {
      ticketId,
      travellerId: f.travellerIds.ravi,
    });
    expect(await f.statuses()).toEqual(["Issued", "Issued"]);
  });

  test("one of two deleted, then the last", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("SPARE1");
    const [spare, issued] = await Promise.all([
      f.addTicket(pnrId, f.travellerIds.asha, "Pending Issue"),
      f.addTicket(pnrId, f.travellerIds.asha),
    ]);
    await f.staff.mutation(api.crm.ticketing.removeTicket, { ticketId: spare });
    expect((await f.statuses())[0]).toBe("Issued");
    await f.staff.mutation(api.crm.ticketing.removeTicket, { ticketId: issued });
    expect((await f.statuses())[0]).toBe("Pending Issue");
  });

  test("two of three deleted together", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("SPARE2");
    const ticketIds = [
      await f.addTicket(pnrId, f.travellerIds.asha, "Pending Issue"),
      await f.addTicket(pnrId, f.travellerIds.asha, "Reissue Required"),
    ];
    await f.addTicket(pnrId, f.travellerIds.asha);
    await f.staff.mutation(api.crm.ticketing.removeManyTickets, { ticketIds });
    expect((await f.statuses())[0]).toBe("Issued");
  });

  test("a deleted PNR takes only its own tickets, also those of someone already deleted", async () => {
    const f = await setup();
    const [pnrId, keptPnrId] = await Promise.all([f.addPnr("GOES11"), f.addPnr("STAYS1")]);
    await f.addTicket(pnrId, f.travellerIds.asha);
    await f.addTicket(keptPnrId, f.travellerIds.asha);
    await f.addTicket(pnrId, f.travellerIds.ravi);
    await f.staff.mutation(api.crm.ticketing.removePnr, { pnrId });
    await f.t.run((ctx) => ctx.db.delete("travellers", f.travellerIds.ravi));
    await f.settle();
    expect(await f.t.run((ctx) => ctx.db.query("tickets").collect())).toHaveLength(1);
    expect((await f.statuses())[0]).toBe("Issued");
    expect(await f.seats(keptPnrId)).toBe(1);
  });

  test("a ticket still to be issued outweighs an issued one, which outweighs a cancelled one", async () => {
    const f = await setup();
    const pnrId = await f.addPnr("BOTH11");
    const ticketId = await f.addTicket(pnrId, f.travellerIds.asha, "Pending Issue");
    await f.addTicket(pnrId, f.travellerIds.asha);
    expect((await f.statuses())[0]).toBe("Pending Issue");
    await f.staff.mutation(api.crm.ticketing.updateTicketStatus, {
      ticketId,
      ticketStatus: "Cancelled",
    });
    expect((await f.statuses())[0]).toBe("Issued");
  });
});
