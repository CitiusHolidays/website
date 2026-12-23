import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://ticketing-list-rows.test";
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
  const ids = await t.run(async (ctx) => {
    const staff = new Map<StaffKey, Id<"staffUsers">>();
    for (const key of ["operations", "sales", "ticketing"] as const) {
      const email = `${key}@ticketing-list-rows.test`;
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
    const trip = async (jobCode: string, operationsOwnerId?: string) => {
      const jobCardId = await ctx.db.insert("jobCards", {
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
      const pnr = await ctx.db.insert("pnrs", {
        airline: "Synthetic Air",
        createdAt: NOW,
        createdBy: "ticketing",
        issuedSeats: 0,
        jobCardId,
        pnrCode: `PNR-${jobCode}`,
        route: "BOM-DPS",
        totalSeats: 2,
        updatedAt: NOW,
      });
      const seat = await ctx.db.insert("seatAllocations", {
        createdAt: NOW,
        createdBy: "ticketing",
        jobCardId,
        notes: "Aisle, near the group",
        pnrId: pnr,
        seatNumber: "12C",
        status: "Held",
        updatedAt: NOW,
      });
      return { pnr, seat };
    };
    const [own, other] = await Promise.all([
      trip("JC-OWN", staff.get("operations")),
      trip("JC-OTHER"),
    ]);
    return { other, own };
  });
  const actor = (key: StaffKey) =>
    t.withIdentity({
      email: `${key}@ticketing-list-rows.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { actor, ids, t };
}

describe("a seat or a PNR read by itself", () => {
  test("is the row its list gives", async () => {
    const { actor, ids } = await setup();
    const ticketing = actor("ticketing");
    const [seats, pnrs, seat, pnr] = await Promise.all([
      ticketing.query(api.crm.ticketing.listSeatAllocations, { paginationOpts: PAGE }),
      ticketing.query(api.crm.ticketing.listPnrs, { paginationOpts: PAGE }),
      ticketing.query(api.crm.ticketing.getSeatListRow, { seatAllocationId: ids.other.seat }),
      ticketing.query(api.crm.ticketing.getPnrListRow, { pnrId: ids.other.pnr }),
    ]);
    expect(seat).toMatchObject({ jobCode: "JC-OTHER", seatNumber: "12C" });
    expect(pnr).toMatchObject({ jobCode: "JC-OTHER", pnrCode: "PNR-JC-OTHER" });
    expect(seat).toEqual(seats.page.find((row) => row.id === ids.other.seat));
    expect(pnr).toEqual(pnrs.page.find((row) => row.id === ids.other.pnr));
  });

  test("gives the owner of one trip nothing of another trip", async () => {
    const { actor, ids } = await setup();
    const operations = actor("operations");
    const [ownSeat, ownPnr, otherSeat, otherPnr] = await Promise.all([
      operations.query(api.crm.ticketing.getSeatListRow, { seatAllocationId: ids.own.seat }),
      operations.query(api.crm.ticketing.getPnrListRow, { pnrId: ids.own.pnr }),
      operations.query(api.crm.ticketing.getSeatListRow, { seatAllocationId: ids.other.seat }),
      operations.query(api.crm.ticketing.getPnrListRow, { pnrId: ids.other.pnr }),
    ]);
    expect([ownSeat?.id, ownPnr?.id]).toEqual([ids.own.seat, ids.own.pnr]);
    expect([otherSeat, otherPnr]).toEqual([null, null]);
  });

  test("is nothing when it is gone or the address names something else", async () => {
    const { actor, ids, t } = await setup();
    await t.run(async (ctx) => {
      await ctx.db.delete("seatAllocations", ids.own.seat);
      await ctx.db.delete("pnrs", ids.own.pnr);
    });
    const ticketing = actor("ticketing");
    const rows = await Promise.all([
      ticketing.query(api.crm.ticketing.getSeatListRow, { seatAllocationId: ids.own.seat }),
      ticketing.query(api.crm.ticketing.getPnrListRow, { pnrId: ids.own.pnr }),
      ticketing.query(api.crm.ticketing.getSeatListRow, { seatAllocationId: ids.other.pnr }),
      ticketing.query(api.crm.ticketing.getPnrListRow, { pnrId: "not-an-id" }),
    ]);
    expect(rows).toEqual([null, null, null, null]);
  });

  test("is refused to staff without the ticketing right", async () => {
    const { actor, ids } = await setup();
    const sales = actor("sales");
    await Promise.all([
      expect(
        sales.query(api.crm.ticketing.getSeatListRow, { seatAllocationId: ids.own.seat })
      ).rejects.toThrow("FORBIDDEN"),
      expect(sales.query(api.crm.ticketing.getPnrListRow, { pnrId: ids.own.pnr })).rejects.toThrow(
        "FORBIDDEN"
      ),
    ]);
  });
});
