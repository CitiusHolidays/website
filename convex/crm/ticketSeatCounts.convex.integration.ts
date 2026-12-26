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
    const asha = await traveller("Synthetic Asha");
    const ravi = await traveller("Synthetic Ravi");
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
  return { addPnr, addTicket, seats, settle, staff, t, travellerIds };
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
    const pnrId = await f.addPnr("MANY11");
    const otherPnrId = await f.addPnr("MANY22");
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
