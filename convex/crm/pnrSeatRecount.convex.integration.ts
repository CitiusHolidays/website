import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const recount = internal.crm.pnrSeatRecount;
const confirm = "recount the issued seats";

/** 24 PNRs with two Issued tickets and a cancelled one: every third is right, one more, one fewer. */
async function seed() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  await t.run(async (ctx) => {
    const stamps = { createdAt: NOW, createdBy: "synthetic", updatedAt: NOW };
    const jobCardId = await ctx.db.insert("jobCards", {
      ...stamps,
      clientName: "Synthetic recount",
      confirmedPax: 2,
      jobCode: "JC-RECOUNT",
      queryType: "MICE",
      status: "Open",
    });
    for (let index = 0; index < 24; index += 1) {
      const pnrId = await ctx.db.insert("pnrs", {
        ...stamps,
        airline: "Synthetic Air",
        issuedSeats: [2, 5, 1][index % 3],
        jobCardId,
        pnrCode: `PNR${index}`,
        route: "BOM-DPS",
        totalSeats: 9,
      });
      for (const ticketStatus of ["Issued", "Issued", "Cancelled"] as const) {
        await ctx.db.insert("tickets", {
          ...stamps,
          jobCardId,
          paymentType: "Company Paid",
          pnrId,
          ticketStatus,
        });
      }
    }
  });
  const pnrs = () => t.run((ctx) => ctx.db.query("pnrs").collect());
  return { pnrs, t };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

test("counts first and changes nothing without the exact words", async () => {
  const { pnrs, t } = await seed();
  const stored = await pnrs();
  expect(await t.action(recount.countWrongSeats, {})).toEqual({
    pnrs: 24,
    seatsTooFew: 8,
    seatsTooMany: 24,
    wrongPnrs: 16,
  });
  await expect(t.action(recount.repairWrongSeats, {})).rejects.toThrow("Nothing was changed");
  await expect(t.action(recount.repairWrongSeats, { confirm: "yes" })).rejects.toThrow(
    "Nothing was changed"
  );
  expect(await pnrs()).toEqual(stored);
});

test("sets every PNR to its Issued tickets, keeps the rest, and is safe to run twice", async () => {
  const { pnrs, t } = await seed();
  const stored = await pnrs();
  const after = { pnrs: 24, seatsTooFew: 0, seatsTooMany: 0, wrongPnrs: 0 };
  expect(await t.action(recount.repairWrongSeats, { confirm })).toEqual({
    after,
    before: { pnrs: 24, seatsTooFew: 8, seatsTooMany: 24, wrongPnrs: 16 },
  });
  expect(await pnrs()).toEqual(stored.map((pnr) => ({ ...pnr, issuedSeats: 2 })));
  expect(await t.action(recount.repairWrongSeats, { confirm })).toEqual({ after, before: after });
});
