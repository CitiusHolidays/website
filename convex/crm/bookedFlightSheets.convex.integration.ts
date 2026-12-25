import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { groupDates } from "../customerApp";
import { tripFlights } from "../lib/customerTripDetails";
import { addTraveller, NOW, outcome, world } from "./groupWrites.fixture";

// Synthetic data only. Made-up sheets, uploaded one after another onto one trip whose bookings
// change in between. Nobody with a booked flight may read something else in their app after an
// upload that asked nothing; and an upload that asks must have a reason.

const { commitFlightImport, listBookedFlightChanges } = api.crm.imports;
const BY = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };
type Group = FunctionArgs<typeof commitFlightImport>["groups"][number];
type Segment = Group["segments"][number];

const PLACES = [
  "Mumbai (BOM)",
  "mumbai (BOM)",
  "BOM",
  "Mumbai",
  "DEL",
  "Delhi (DEL)",
  "DPS",
  "TBA",
  "",
];
const DATES = ["11/02/2027", "Thu 11 Feb", "12/02/2027", "16/02/2027", "11 Feb", "soon", ""];
const TIMES = ["06:00", "0600", "6 am", "08:00", "10:00", "10.00", "19:00", "TBC", ""];
const AIRLINES = ["Syn Air", "SYN  AIR", "Other"];
const NUMBERS = ["SY 1", "sy1", "SY 2"];

/** What a person reads in it, worked out apart from the code under test. */
const ALIKE = new Map([
  ["0600", "06:00"],
  ["6 am", "06:00"],
  ["10.00", "10:00"],
]);
const read = (text: string | null) =>
  (ALIKE.get(text ?? "") ?? text ?? "").replaceAll(/\s/g, "").toLowerCase();

/** One side of a listed flight, as staff read it. */
const asRead = (side: { group: string | null; legs: Record<string, string | null>[] } | null) =>
  side && [side.group, ...side.legs.flatMap((leg) => Object.values(leg).map(read))].join("|");

/**
 * What staff could not make out from a question: a listed flight without a difference, a flight that
 * leaves an app without a reason, or nothing said at all.
 */
function unclearIn(question: FunctionReturnType<typeof listBookedFlightChanges>) {
  if (!question) {
    return [];
  }
  const { apps, flights } = question;
  const changed = new Set(flights.map(({ id }) => id));
  const unsaid = apps?.filter(
    ({ change, id, sameDayAs }) => change === "leaves" && !(changed.has(id) || sameDayAs.length > 0)
  );
  return [
    ...flights.filter(({ becomes, now }) => asRead(now) === asRead(becomes)),
    ...(unsaid ?? []),
    ...(flights.length > 0 || apps?.length ? [] : ["nothing said"]),
  ];
}

function numbers(seed: number) {
  let state = seed;
  const below = (limit: number) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) % 2_147_483_648;
    return Math.floor((Math.abs(state) / 2_147_483_648) * limit);
  };
  return { below, one: <T>(items: readonly T[]): T => items[below(items.length)] };
}

type Random = ReturnType<typeof numbers>;

const emptied = async (
  ctx: MutationCtx,
  tables: readonly ("flightGroups" | "seatAllocations" | "tickets")[]
) => {
  for (const table of tables) {
    const rows = await ctx.db.query(table).collect();
    await Promise.all(rows.map(({ _id }) => ctx.db.delete(_id)));
  }
};

/** Now and then a ticket, live or cancelled, or else a seat, of one person on one PNR. */
async function bookOne(
  ctx: MutationCtx,
  { below }: Random,
  of: { jobCardId: Id<"jobCards">; pnrId: Id<"pnrs">; travellerId: Id<"travellers"> }
) {
  if (below(3) === 0) {
    const ticketStatus = below(5) === 0 ? "Cancelled" : "Issued";
    await ctx.db.insert("tickets", { ...BY, ...of, paymentType: "Company Paid", ticketStatus });
  } else if (below(8) === 0) {
    await ctx.db.insert("seatAllocations", { ...BY, ...of, seatNumber: "1A", status: "Held" });
  }
}

/** Whether a live ticket or seat puts them on a PNR that has a flight. */
async function isBooked(ctx: MutationCtx, travellerId: Id<"travellers">) {
  const [tickets, seats] = await Promise.all([
    ctx.db
      .query("tickets")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .collect(),
    ctx.db
      .query("seatAllocations")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .collect(),
  ]);
  const live = [...tickets.filter(({ ticketStatus }) => ticketStatus === "Issued"), ...seats];
  const pnrs = await Promise.all(
    live.map(({ pnrId }) => (pnrId ? ctx.db.get("pnrs", pnrId) : null))
  );
  return pnrs.some((pnr) => pnr?.flightGroupId);
}

/** What the phone of a booked traveller shows, in the words a person reads; "" for any other. */
async function phoneOf(ctx: MutationCtx, job: Doc<"jobCards">, id: Id<"travellers">) {
  const traveller = await ctx.db.get("travellers", id);
  if (!(traveller && (await isBooked(ctx, id)))) {
    return "";
  }
  const batch = traveller.travelBatchId
    ? await ctx.db.get("travelBatches", traveller.travelBatchId)
    : null;
  const start = groupDates(job, batch).travelStartDate ?? undefined;
  const legs = await tripFlights(ctx, job, traveller, start);
  return legs.map(({ id: _id, ...leg }) => Object.values(leg).map(read).join("|")).join("; ");
}

async function trip() {
  const { actor, jobCardId, t, ...w } = await world("head");
  const batchIds = await t.run(async (ctx) => {
    await emptied(ctx, ["flightGroups", "seatAllocations", "tickets"]);
    await ctx.db.patch("jobCards", jobCardId, { travelStartDate: "2027-02-11" });
    const batches = await ctx.db
      .query("travelBatches")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect();
    // Group B travels a year later, so that "11 Feb" is another day for it.
    await ctx.db.patch("travelBatches", batches[1]._id, { travelStartDate: "2028-02-11" });
    return batches.map(({ _id }) => _id);
  });
  const people = await Promise.all(
    [batchIds[0], batchIds[0], batchIds[1], undefined].map((travelBatchId, index) =>
      addTraveller(t, jobCardId, `Guest ${index}`, { travelBatchId })
    )
  );
  const pnrIds = [w.sharedPnrId, w.emptyPnrId, w.mine.pnrId];

  /** Everybody's flights, tickets and seats anew. */
  const book = (random: Random) =>
    t.run(async (ctx) => {
      const flights = await ctx.db.query("flightGroups").collect();
      await emptied(ctx, ["seatAllocations", "tickets"]);
      for (const pnrId of pnrIds) {
        const flightGroupId = random.below(4) === 0 ? undefined : random.one(flights)?._id;
        await ctx.db.patch("pnrs", pnrId, { flightGroupId });
        for (const travellerId of people) {
          await bookOne(ctx, random, { jobCardId, pnrId, travellerId });
        }
      }
    });
  const phones = () =>
    t.run(async (ctx) => {
      const job = await ctx.db.get("jobCards", jobCardId);
      return job ? await Promise.all(people.map((id) => phoneOf(ctx, job, id))) : [];
    });
  /** The booked flights as they are saved, in the words a person reads. */
  const booked = () =>
    t.run(async (ctx) => {
      const pnrs = await Promise.all(pnrIds.map((id) => ctx.db.get("pnrs", id)));
      const ids = [...new Set(pnrs.flatMap((pnr) => pnr?.flightGroupId ?? []))];
      return await Promise.all(
        ids.map(async (id) => {
          const [flight, legs] = await Promise.all([
            ctx.db.get("flightGroups", id),
            ctx.db
              .query("flightSegments")
              .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", id))
              .collect(),
          ]);
          const words = legs
            .sort((left, right) => left.segmentIndex - right.segmentIndex)
            .flatMap((leg) => [
              leg.dateLabel,
              leg.airline,
              leg.flightNumber,
              leg.origin,
              leg.departTime ?? "",
              leg.destination,
              leg.arriveTime ?? "",
            ]);
          return [flight?.travelBatchId ?? "", ...words.map(read)].join("|");
        })
      );
    });
  const upload = (groups: Group[], acceptedChanges?: string) =>
    outcome(actor.mutation(commitFlightImport, { acceptedChanges, groups, jobCardId }));
  const question = (groups: Group[]) => actor.query(listBookedFlightChanges, { groups, jobCardId });
  return { batchIds, book, booked, phones, question, upload };
}

/** Made-up flights for a sheet, and a sheet with one thing corrected. */
function sheets({ below, one }: Random, batchIds: readonly Id<"travelBatches">[]) {
  const segment = (group: number, index: number): Segment => ({
    airline: one(AIRLINES),
    arriveTime: one(TIMES),
    dateLabel: one(DATES),
    departTime: one(TIMES),
    destination: one(PLACES),
    flightNumber: one(NUMBERS),
    id: `${group}|${index}`,
    importKey: `sheet|${group}|${index}`,
    origin: one(PLACES),
    segmentIndex: index,
    sourceGroupIndex: group,
    sourceSheet: "Sheet",
  });
  const flight = (group: number): Group => ({
    groupIndex: group,
    id: `${group}`,
    name: `Flight ${group}`,
    segments: Array.from({ length: 1 + below(2) }, (_, index) => segment(group, index)),
    sourceSheet: "Sheet",
    travelBatchId: one([undefined, undefined, ...batchIds]),
  });
  /** Another flight, its group, its way back, or most often one cell. */
  const corrected = (group: Group, at: number): Group => {
    const { segments, travelBatchId } = flight(at);
    const [first, ...rest] = group.segments;
    const { airline, arriveTime, dateLabel, departTime, destination, origin } = segment(at, 0);
    const cells = [{ airline }, { arriveTime }, { dateLabel }, { departTime }, { destination }];
    const oneCell = { ...group, segments: [{ ...first, ...one([...cells, { origin }]) }, ...rest] };
    return one([
      { ...group, segments, travelBatchId },
      { ...group, travelBatchId },
      { ...group, segments: [first, segment(at, 1)] },
      { ...group, segments: [first] },
      ...Array.from({ length: 4 }, () => oneCell),
    ]);
  };
  const next = (sheet: readonly Group[]) => {
    if (sheet.length < 6 && below(12) === 0) {
      return [...sheet, flight(sheet.length)];
    }
    const at = below(sheet.length);
    return sheet.map((group, index) => (index === at ? corrected(group, at) : group));
  };
  return { first: [flight(0), flight(1), flight(2)], next };
}

describe("made-up sheets", () => {
  // The last three met a day without a year, and flights that only change places.
  test.each([1, 2, 3, 4, 13, 32, 37])(
    "series %i: no app of a booked traveller changes unasked",
    async (seed) => {
      const f = await trip();
      const random = numbers(seed * 7919);
      const { first, next } = sheets(random, f.batchIds);
      await f.upload(first);
      const state = async () => {
        const [phones, booked] = await Promise.all([f.phones(), f.booked()]);
        return { booked: booked.join("\n"), phones: phones.join("\n") };
      };
      const tally = { asked: 0, losing: 0, notBooked: 0, silent: 0 };
      let sheet = first;
      for (let round = 0; round < 150; round += 1) {
        sheet = next(sheet);
        await f.book(random);
        const before = await state();
        const question = await f.question(sheet);
        const refused = (await f.upload(sheet)) !== "saved";
        expect({ refused, round }).toEqual({ refused: question !== null, round });
        if (question) {
          expect(await state()).toEqual(before);
          expect(await f.upload(sheet, question.key)).toBe("saved");
        }
        const after = await state();
        const isSeen = after.phones !== before.phones;
        const isBookedChanged = after.booked !== before.booked;
        // The one that matters: nobody's phone changed unasked. And no question comes without a reason.
        expect({ round, unasked: isSeen && !question }).toEqual({ round, unasked: false });
        expect({ needless: Boolean(question) && !(isSeen || isBookedChanged), round }).toEqual({
          needless: false,
          round,
        });
        expect({ round, unclear: unclearIn(question) }).toEqual({ round, unclear: [] });
        tally[question ? "asked" : "silent"] += 1;
        tally.losing += question?.apps?.some(({ change }) => change === "leaves") ? 1 : 0;
        tally.notBooked += question && !isBookedChanged ? 1 : 0;
      }
      // A series is worth something only if it meets every kind.
      expect(Math.min(...Object.values(tally))).toBeGreaterThan(2);
    }
  );
});
