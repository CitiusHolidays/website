// @vitest-environment node
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { NOW, outcome, type Who, type World, world } from "./groupWrites.fixture";
import type { PublicPassengerImportRow } from "./importRows";
import { commitPassengerImportAction } from "./passengerImportCommit";

// Synthetic data only. Whole journeys through the import and through PNRs, where the other files
// look at one write at a time.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const NO = "FORBIDDEN";
const HOURS = 60 * 60 * 1000;
const ISSUER = "https://group-writes.test";
const m = api.crm.ticketing;

type Extra =
  | "importKey"
  | "specialRequests"
  | "ticketing"
  | "travelBatchId"
  | "travelBatchReference";
const passenger = (
  fullName: string,
  more: Partial<Pick<PublicPassengerImportRow, Extra>> = {}
) => ({
  foodPreference: "Veg" as const,
  fullName,
  guestType: "Client" as const,
  id: `id-${fullName}`,
  importKey: `key-${fullName}`,
  passport: {},
  paymentType: "Company Paid" as const,
  roomType: "Twin" as const,
  sourceRowNumber: 2,
  sourceSheet: "Sheet1",
  visaRequired: false,
  ...more,
});
type Row = ReturnType<typeof passenger>;

/** Sends a sheet as this world's person. The machine stops after `stopAfterSaves` saves. */
async function send(w: World, rows: Row[], stopAfterSaves = Number.POSITIVE_INFINITY) {
  const access = await w.actor.query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("no access");
  }
  let saves = 0;
  const save = fromAny<(reference: never, args: never) => Promise<object | null>, unknown>(
    w.t.mutation
  );
  const ctx = fromPartial<ActionCtx>({
    runMutation: fromAny<ActionCtx["runMutation"], unknown>(
      async (reference: never, args: never) => {
        saves += 1;
        if (saves > stopAfterSaves) {
          throw new Error("machine stopped");
        }
        return await save(reference, args);
      }
    ),
    runQuery: w.t.query,
  });
  return await commitPassengerImportAction(ctx, access, {
    jobCardId: w.jobCardId,
    rows: rows.map((row, index) => ({ ...row, sourceRowNumber: index + 2 })),
  });
}

/** The last two saves of an import only warn, so a stop there still answers. */
const stopped = (sent: ReturnType<typeof send>) =>
  sent.then(
    () => undefined,
    (cause: Error) => expect(cause.message).toBe("machine stopped")
  );

const giveWholeTrip = (w: World) =>
  w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, { collaboratorStaffIds: [w.staffId] }));

const onPnr = (code: string) => ({ ticketing: { domesticPnr: code, domesticTicket: `T-${code}` } });

/** The sheet's two PNRs with the seats its tickets need: NEW1 takes two, NEW2 one. */
const worldWithSeats = async (who: Who) => {
  const w = await world(who);
  await w.t.run(async (ctx) => {
    for (const [pnrCode, totalSeats] of [
      ["NEW1", 2],
      ["NEW2", 1],
    ] as const) {
      await ctx.db.insert("pnrs", {
        airline: "",
        createdAt: NOW,
        createdBy: "someone",
        fareType: "Domestic",
        issuedSeats: 0,
        jobCardId: w.jobCardId,
        pnrCode,
        route: "Domestic",
        status: "Active",
        totalSeats,
        updatedAt: NOW,
      });
    }
  });
  return w;
};

const sheetFor = (w: World) => [
  passenger("Traveller A", onPnr("NEW1")),
  passenger("New One", { ...onPnr("NEW1"), travelBatchId: w.mine.travelBatchId }),
  passenger("Traveller B", onPnr("NEW2")),
  passenger("Lost", { travelBatchReference: "Nowhere" }),
  passenger("New Two", { travelBatchId: w.mine.travelBatchId }),
];

/** What the sheet left behind: how often each person is there, their tickets, and each new PNR. */
const saved = (w: World) =>
  w.t.run(async (ctx) => {
    const [travellers, tickets, pnrs] = await Promise.all([
      ctx.db.query("travellers").collect(),
      ctx.db.query("tickets").collect(),
      ctx.db.query("pnrs").collect(),
    ]);
    const people = ["Traveller A", "New One", "Traveller B", "Lost", "New Two"].map((name) => {
      const found = travellers.filter(({ fullName }) => fullName === name);
      const issued = tickets.filter(
        ({ ticketNumber, travellerId }) =>
          ticketNumber?.startsWith("T-") && found.some(({ _id }) => _id === travellerId)
      );
      return [name, found.length, issued.length];
    });
    const made = pnrs.filter(({ pnrCode }) => pnrCode.startsWith("NEW"));
    return { people, seats: made.map(({ issuedSeats, pnrCode }) => [pnrCode, issuedSeats]).sort() };
  });

const ledger = (w: World) =>
  w.t.run(async (ctx) => {
    const operation = await ctx.db.query("passengerImportOperations").unique();
    return [operation?.processed, operation?.failed, operation?.remaining, operation?.status];
  });

describe("an import that stops on the way and is sent again", () => {
  // Open, claim, five rows, two receipts, close, guardians, activity.
  const STEPS = Array.from({ length: 12 }, (_, step) => step);

  test.each(STEPS)("after %i saves: every row once, and only the lost one failed", async (step) => {
    const w = await worldWithSeats("head");
    await stopped(send(w, sheetFor(w), step));
    vi.setSystemTime(NOW + 3 * HOURS);
    const result = await send(w, sheetFor(w));
    expect(result).toMatchObject({ accepted: 5, completed: true, failed: 1, processed: 5 });
    expect(result.created + result.updated).toBe(4);
    const failed = result.rowResults.filter(({ disposition }) => disposition === "failed");
    expect(failed.map(({ id }) => id)).toEqual(["id-Lost"]);
    expect(await saved(w)).toEqual({
      people: [
        ["Traveller A", 1, 1],
        ["New One", 1, 1],
        ["Traveller B", 1, 1],
        ["Lost", 0, 0],
        ["New Two", 1, 0],
      ],
      seats: [
        ["NEW1", 2],
        ["NEW2", 1],
      ],
    });
    expect(await ledger(w)).toEqual([5, 1, 0, "partial"]);
  });

  test.each(STEPS)("one group, then the whole trip after %i saves", async (step) => {
    const w = await worldWithSeats("oneGroup");
    await stopped(send(w, sheetFor(w), step));
    vi.setSystemTime(NOW + 3 * HOURS);
    const first = await send(w, sheetFor(w));
    // Traveller B is another group's. The row of no known group fails for everybody.
    expect(first).toMatchObject({ completed: false, failed: 2, remaining: 1 });
    expect((await saved(w)).people[2]).toEqual(["Traveller B", 1, 0]);

    await giveWholeTrip(w);
    await stopped(send(w, sheetFor(w), step));
    vi.setSystemTime(NOW + 6 * HOURS);
    const second = await send(w, sheetFor(w));
    expect(second).toMatchObject({ completed: true, failed: 1, processed: 5, remaining: 0 });
    expect(second.created + second.updated).toBe(4);
    const { people, seats } = await saved(w);
    expect(people.map(([, rows]) => rows)).toEqual([1, 1, 1, 0, 1]);
    expect(people.map(([, , tickets]) => tickets)).toEqual([1, 1, 1, 0, 0]);
    expect(seats).toEqual([
      ["NEW1", 2],
      ["NEW2", 1],
    ]);
  });

  test("the same person twice at once: one saves, the other waits and says the same", async () => {
    const w = await worldWithSeats("head");
    const both = Promise.all([send(w, sheetFor(w)), send(w, sheetFor(w))]);
    await vi.advanceTimersByTimeAsync(10_000);
    const [one, other] = await both;
    const told = ({ created, failed, updated }: typeof one) => ({ created, failed, updated });
    expect(told(one)).toEqual({ created: 2, failed: 1, updated: 2 });
    expect(told(other)).toEqual(told(one));
    expect((await saved(w)).seats).toEqual([
      ["NEW1", 2],
      ["NEW2", 1],
    ]);
    expect(await ledger(w)).toEqual([5, 1, 0, "partial"]);
  });
});

/** A colleague with the whole Job Card, beside this world's own person. */
async function colleague(w: World) {
  const tokenIdentifier = `${ISSUER}|colleague`;
  await w.t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: "colleague",
      status: "linked",
      updatedAt: NOW,
    });
    await ctx.db.patch("staffUsers", w.colleagueId, {
      authUserId: tokenIdentifier,
      roles: ["Operations Head", "Head of Ticketing"],
    });
  });
  const actor = w.t.withIdentity({
    email: "colleague@example.invalid",
    issuer: ISSUER,
    subject: "colleague",
    tokenIdentifier,
  });
  return { ...w, actor };
}

describe("two people and the same sheet", () => {
  test("each is told about their own try, and nothing is there twice", async () => {
    const w = await worldWithSeats("oneGroup");
    const office = await colleague(w);
    expect(await send(w, sheetFor(w))).toMatchObject({ created: 2, failed: 2, updated: 1 });
    // The office has everything, so only the row of no known group fails.
    expect(await send(office, sheetFor(w))).toMatchObject({ created: 0, failed: 1, updated: 4 });
    // What the office saved does not count as saved by the one with a group.
    const again = await send(w, sheetFor(w));
    expect(again).toMatchObject({ completed: false, created: 2, failed: 2, updated: 1 });
    expect(again.rowResults.map(({ id }) => id).sort()).toEqual(["id-Lost", "id-Traveller B"]);
    expect((await saved(w)).people).toEqual([
      ["Traveller A", 1, 1],
      ["New One", 1, 1],
      ["Traveller B", 1, 1],
      ["Lost", 0, 0],
      ["New Two", 1, 0],
    ]);
  });
});

/** A small repeatable source of chance. */
function chance(seed: number) {
  let state = seed;
  return <Value>(values: readonly Value[]): Value => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return values[Math.floor((state / 2_147_483_648) * values.length)];
  };
}

/** What nobody with one group may change: other people's PNRs, and rows of no or another group. */
const notTheirs = (w: World, me: string) =>
  w.t.run(async (ctx) => {
    const [pnrs, travellers, tickets, seats] = await Promise.all([
      ctx.db.query("pnrs").collect(),
      ctx.db.query("travellers").collect(),
      ctx.db.query("tickets").collect(),
      ctx.db.query("seatAllocations").collect(),
    ]);
    const group = new Map(travellers.map((row) => [row._id, row.travelBatchId]));
    const isOther = (row: { travellerId?: Id<"travellers"> }) =>
      !row.travellerId || group.get(row.travellerId) !== w.mine.travelBatchId;
    const others = [...tickets, ...seats].filter(isOther);
    const taken = new Set(others.map(({ pnrId }) => pnrId));
    return {
      others,
      // An own traveller may go onto anybody's PNR, and that counts a seat there.
      pnrs: pnrs
        .filter(({ _id, createdBy }) => createdBy !== me || taken.has(_id))
        .map(({ issuedSeats: _issued, totalSeats: _total, updatedAt: _at, ...pnr }) => pnr),
      travellers: travellers.filter((row) => row.travelBatchId !== w.mine.travelBatchId),
    };
  });

const STATUSES = ["Pending Issue", "Issued", "Cancelled"] as const;

describe("PNRs, by any way and in any order", () => {
  test.each([1, 2, 3, 4, 5, 6])("walk %i: nothing of anybody else changes", async (seed) => {
    const w = await world("oneGroup");
    const { actor, jobCardId, mine, t, theirs } = w;
    const me = `${ISSUER}|oneGroup`;
    const pick = chance(seed);
    const answers = new Map<string, Set<string>>();
    for (let step = 0; step < 60; step += 1) {
      const rows = await t.run(async (ctx) => ({
        pnrs: await ctx.db.query("pnrs").collect(),
        seats: await ctx.db.query("seatAllocations").collect(),
        tickets: await ctx.db.query("tickets").collect(),
      }));
      const pnr: Doc<"pnrs"> = pick(rows.pnrs);
      const pnrId = pnr._id;
      const ticketId = pick(rows.tickets)._id;
      const seatAllocationId = pick(rows.seats)._id;
      const travellerId = pick([mine.travellerId, mine.withoutVisaId, theirs.travellerId, ""]);
      const ticketStatus = pick(STATUSES);
      const paymentType = "Company Paid" as const;
      const writes = {
        createPnr: () =>
          actor.mutation(m.createPnr, {
            airline: "",
            jobCardId,
            pnrCode: `MINE${step}`,
            route: "",
            totalSeats: 1,
          }),
        createTicket: () =>
          actor.mutation(m.createTicket, {
            jobCardId,
            paymentType,
            pnrId,
            ticketStatus,
            travellerId,
          }),
        import: () =>
          send(w, [
            passenger("Traveller A", {
              importKey: "key-Traveller A",
              specialRequests: `${step}`,
              ticketing: { domesticPnr: pnr.pnrCode, domesticVendor: "IndiGo" },
            }),
          ]),
        removeManyPnrs: () => actor.mutation(m.removeManyPnrs, { pnrIds: [pnrId] }),
        removePnr: () => actor.mutation(m.removePnr, { pnrId }),
        removeTicket: () => actor.mutation(m.removeTicket, { ticketId }),
        saveSeat: () =>
          actor.mutation(m.saveSeatAllocation, {
            jobCardId,
            pnrId,
            seatNumber: "1A",
            status: "Held",
            travellerId,
          }),
        updatePnr: () =>
          actor.mutation(m.updatePnr, { pnrCode: pick(rows.pnrs).pnrCode, pnrId, route: "X" }),
        updateSeat: () => actor.mutation(m.updateSeatAllocation, { pnrId, seatAllocationId }),
        updateTicket: () =>
          actor.mutation(m.updateTicket, { pnrId, ticketId, ticketStatus, travellerId }),
      };
      // SAFETY: the keys of a closed literal object are exactly its writes.
      const name = pick(Object.keys(writes) as (keyof typeof writes)[]);
      const before = await notTheirs(w, me);
      const said = await outcome(writes[name]());
      expect(await notTheirs(w, me), `${step} ${name}: ${said}`).toEqual(before);
      answers.set(name, (answers.get(name) ?? new Set()).add(said));
      if (said === "saved" && name.startsWith("remove") && name !== "removeTicket") {
        for (const stage of ["tickets", "seatAllocations"] as const) {
          await t.mutation(internal.crm.ticketing.continuePnrCleanup, { pnrId, stage });
        }
        expect(await notTheirs(w, me), `${step} clean-up after ${name}`).toEqual(before);
      }
      if (step % 9 === 8) {
        // Meanwhile the office puts another group's traveller on any PNR, also one of theirs.
        await t.run(async (ctx) => {
          const live = await ctx.db.query("pnrs").collect();
          await ctx.db.patch("tickets", theirs.ticketId, { pnrId: pick(live)._id });
        });
      }
    }
    expect([...answers.values()].some((said) => said.has(NO))).toBe(true);
    expect([...answers.values()].some((said) => said.has("saved"))).toBe(true);
  });

  test("an own PNR is still refused when it has more rows than are checked", async () => {
    const w = await world("oneGroup");
    const write = () => outcome(w.actor.mutation(m.updatePnr, { pnrId: w.mine.pnrId, route: "X" }));
    const addSeats = (count: number) =>
      w.t.run(async (ctx) => {
        await ctx.db.patch("pnrs", w.mine.pnrId, { createdBy: `${ISSUER}|oneGroup` });
        await Promise.all(
          Array.from({ length: count }, (_, index) =>
            ctx.db.insert("seatAllocations", {
              createdAt: NOW,
              createdBy: "x",
              jobCardId: w.jobCardId,
              pnrId: w.mine.pnrId,
              seatNumber: `${index}`,
              status: "Held",
              travellerId: w.mine.travellerId,
              updatedAt: NOW,
            })
          )
        );
      });
    await addSeats(500);
    expect(await write()).toBe("saved");
    await addSeats(1);
    expect(await write()).toBe(NO);
  });

  test.each(["theirs", "nobodys"] as const)(
    "an own PNR with only a seat of %s on it",
    async (whose) => {
      const w = await world("oneGroup");
      const pnrId = w.emptyPnrId;
      await w.t.run(async (ctx) => {
        await ctx.db.patch("pnrs", pnrId, { createdBy: `${ISSUER}|oneGroup` });
        await ctx.db.patch("seatAllocations", w[whose].seatAllocationId, { pnrId });
      });
      expect(await outcome(w.actor.mutation(m.updatePnr, { pnrId, route: "X" }))).toBe(NO);
      expect(await outcome(w.actor.mutation(m.removePnr, { pnrId }))).toBe(NO);
    }
  );

  test("a PNR without a known maker: the office changes it, one group does not", async () => {
    const people: [Who, string][] = [
      ["admin", "saved"],
      ["head", "saved"],
      ["owner", "saved"],
      ["wholeTrip", "saved"],
      ["oneGroup", NO],
    ];
    for (const [who, answer] of people) {
      const w = await world(who);
      await w.t.run((ctx) => ctx.db.patch("pnrs", w.mine.pnrId, { createdBy: "unknown" }));
      const write = w.actor.mutation(m.updatePnr, { pnrId: w.mine.pnrId, route: "X" });
      expect([who, await outcome(write)]).toEqual([who, answer]);
    }
  });
});

const TODAY = "2026-12-22";
const home = api.crm.dashboard;
const day = { referenceDate: TODAY };

/** Everything the home, its menus and Due soon ask for, by one person. */
async function homeReads({ actor }: World) {
  return {
    dueSoon: await actor.query(api.crm.navShortcuts.dueSoon, day),
    getHomeDecisions: await actor.query(home.getHomeDecisions, {}),
    getHomeDepartures: await actor.query(home.getHomeDepartures, day),
    getHomeLeave: await actor.query(home.getHomeLeave, day),
    getHomeOverdue: await actor.query(home.getHomeOverdue, day),
    getHomeQueries: await actor.query(home.getHomeQueries, { lane: "sales" }),
    getHomeTrend: await actor.query(home.getHomeTrend, { ...day, measure: "confirmed" }),
    getPortalDashboardActivity: await actor.query(home.getPortalDashboardActivity, {}),
    list: await actor.query(api.crm.navShortcuts.list, {}),
    ticketDashboard: await actor.query(m.dashboard, { referenceNow: NOW }),
    workState: await actor.query(api.crm.navShortcuts.workState, {}),
  };
}
const summaryOf = ({ actor }: World) =>
  actor.query(home.getPortalSummary, { ...day, referenceNow: NOW });

/** One group's work moves on: a ticket to reissue, a visa, a room, and a new day of departure. */
const moveOn = (w: World, { ticketId, travelBatchId, travellerId, visaRecordId }: World["mine"]) =>
  w.t.run(async (ctx) => {
    const batchId = ctx.db.normalizeId("travelBatches", travelBatchId);
    if (batchId) {
      await ctx.db.patch("travelBatches", batchId, {
        batchReference: "MOVED",
        confirmedPax: 77,
        travelStartDate: "2026-12-26",
      });
    }
    await ctx.db.patch("tickets", ticketId, {
      ticketNumber: "MOVED",
      ticketStatus: "Reissue Required",
    });
    await ctx.db.patch("travellers", travellerId, {
      fullName: "MOVED",
      hotelAllocation: "Room 1",
      passportStatus: "Received",
      ticketStatus: "Issued",
      visaStatus: "Approved",
    });
    await ctx.db.patch("visaRecords", visaRecordId, { status: "Approved" });
  });
const departing = async (who: Who) => {
  const w = await world(who);
  await w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, { travelStartDate: "2026-12-28" }));
  return w;
};

describe.each(["tourManager", "oneGroup", "oneGroupHead"] as const)("The home of %s", (who) => {
  test("the rows beside the totals are the own group's", async () => {
    const w = await departing(who);
    const before = await homeReads(w);
    await moveOn(w, w.theirs);
    expect(await homeReads(w)).toEqual(before);
    // The same in the own group is seen, so these reads do look at the rows.
    await moveOn(w, w.mine);
    const after = await homeReads(w);
    expect(after.getHomeDepartures).not.toEqual(before.getHomeDepartures);
    expect(after.dueSoon).not.toEqual(before.dueSoon);
    expect(after.list).not.toEqual(before.list);
  });

  test("the totals stay the same while another group's work moves on", async () => {
    const w = await departing(who);
    const before = await summaryOf(w);
    await moveOn(w, w.theirs);
    expect(await summaryOf(w)).toEqual(before);
  });

  test("the totals follow the own group's work", async () => {
    const w = await departing(who);
    const before = await summaryOf(w);
    await moveOn(w, w.mine);
    expect((await summaryOf(w)).ticketAttentionQueue).not.toEqual(before.ticketAttentionQueue);
  });
});

describe("The bell for another group's ticket", () => {
  const bell = async (who: Who) => {
    const w = await world(who);
    const office = await colleague(w);
    await office.actor.mutation(m.updateTicketStatus, {
      ticketId: w.theirs.ticketId,
      ticketStatus: "Reissue Required",
    });
    const rows = await w.actor.query(api.crm.activity.listNotifications, {});
    return rows.map(({ title }) => title);
  };

  test("rings for a Head with the whole trip, not for one group's tour manager", async () => {
    expect(await bell("head")).toEqual(["Ticketing action needed"]);
    expect(await bell("tourManager")).toEqual([]);
    expect(await bell("oneGroup")).toEqual([]);
  });

  test("does not ring for a Head who has one group", async () => {
    expect(await bell("oneGroupHead")).toEqual([]);
  });
});
