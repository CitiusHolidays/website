import type { FunctionArgs } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addTraveller, NOW, outcome, type World, world } from "./groupWrites.fixture";

// Synthetic data only. A sheet read again may change a flight that a PNR has: staff are asked, and
// the server refuses an upload whose changes nobody has been shown.

const { commitFlightImport, listBookedFlightChanges } = api.crm.imports;
const ASK = "Bookings use flights that this file changes";
const BY = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };

type Group = FunctionArgs<typeof commitFlightImport>["groups"][number];
type Segment = Group["segments"][number];

const leg = (segmentIndex: number, fields: Partial<Segment> = {}): Segment => ({
  airline: "Synthetic Air",
  arriveTime: "11:25",
  dateLabel: segmentIndex === 0 ? "11/02/2027" : "16/02/2027",
  departTime: "02:40",
  destination: segmentIndex === 0 ? "DPS" : "Mumbai (BOM)",
  flightNumber: "SY 1",
  id: `s${segmentIndex}`,
  importKey: `sheet|0|${segmentIndex}`,
  origin: segmentIndex === 0 ? "Mumbai (BOM)" : "DPS",
  segmentIndex,
  sourceGroupIndex: 0,
  sourceSheet: "Sheet",
  ...fields,
});
const sheet = (out: Partial<Segment> = {}, group: Partial<Group> = {}): Group[] => [
  {
    groupIndex: 0,
    id: "g",
    name: "Out and back",
    segments: [leg(0, out), leg(1)],
    sourceSheet: "Sheet",
    ...group,
  },
];

async function setup(who: Parameters<typeof world>[0] = "head", travelBatchId?: string) {
  const w = await world(who);
  await w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, { travelStartDate: "2027-02-11" }));
  const own = travelBatchId ?? (who === "oneGroup" ? w.mine.travelBatchId : undefined);
  const first = (out?: Partial<Segment>, group: Partial<Group> = {}) =>
    sheet(out, { travelBatchId: own, ...group });
  await w.actor.mutation(commitFlightImport, { groups: first(), jobCardId: w.jobCardId });
  const saved = await w.t.run((ctx) =>
    ctx.db
      .query("flightGroups")
      .withIndex("by_jobCardId_importKey", (q) =>
        q.eq("jobCardId", w.jobCardId).eq("importKey", "sheet|0")
      )
      .first()
  );
  if (!saved) {
    throw new Error("The first import saved no flight");
  }
  const ask = (groups: Group[]) =>
    w.actor.query(listBookedFlightChanges, { groups, jobCardId: w.jobCardId });
  const upload = (groups: Group[], acceptedChanges?: string[]) =>
    outcome(
      w.actor.mutation(commitFlightImport, { acceptedChanges, groups, jobCardId: w.jobCardId })
    );
  const book = (pnrId: Id<"pnrs">) =>
    w.t.run((ctx) => ctx.db.patch("pnrs", pnrId, { flightGroupId: saved._id }));
  return { ...w, ask, book, flightGroupId: saved._id, sheet: first, upload };
}
const storedLegs = (w: World, flightGroupId: Id<"flightGroups">) =>
  w.t.run((ctx) =>
    ctx.db
      .query("flightSegments")
      .withIndex("by_flightGroupId", (q) => q.eq("flightGroupId", flightGroupId))
      .collect()
  );

describe("a sheet that changes a booked flight", () => {
  test("is listed with what it is now, what it becomes and how many travel on it", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    const [change, ...more] = await f.ask(f.sheet({ departTime: "05:10" }));
    expect(more).toEqual([]);
    expect(change).toMatchObject({
      becomes: { group: null, legs: [{ day: "2027-02-11", departTime: "05:10" }, {}] },
      flightGroupId: f.flightGroupId,
      name: "Out and back",
      now: {
        group: null,
        legs: [
          { day: "2027-02-11", departTime: "02:40", flightNumber: "SY 1", origin: "Mumbai (BOM)" },
          { day: "2027-02-16" },
        ],
      },
      travellers: 2,
    });
  });

  test("is refused without the answer, and nothing is written; with it, it is saved", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    const next = f.sheet({ departTime: "05:10" });
    const before = await storedLegs(f, f.flightGroupId);
    expect(await f.upload(next)).toContain(ASK);
    expect(await f.upload(next, [])).toContain(ASK);
    expect(await f.upload(next, ["something else"])).toContain(ASK);
    expect(await storedLegs(f, f.flightGroupId)).toEqual(before);
    const keys = (await f.ask(next)).map(({ key }) => key);
    expect(await f.upload(next, keys)).toBe("saved");
    expect((await storedLegs(f, f.flightGroupId))[0].departTime).toBe("05:10");
    expect(await f.ask(next)).toEqual([]);
  });

  test.each<[string, Partial<Segment>]>([
    ["a stop", { destination: "SIN" }],
    ["the day", { dateLabel: "12/02/2027" }],
    ["the take-off", { departTime: "" }],
    ["the landing", { arriveTime: "11:30" }],
    ["the flight number", { flightNumber: "SY 2" }],
  ])("is one that changes %s", async (_what, fields) => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    expect(await f.ask(f.sheet(fields))).toHaveLength(1);
    expect(await f.upload(f.sheet(fields))).toContain(ASK);
  });

  test("is one that takes a leg off or gives the flight to another group", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    expect(await f.ask(f.sheet({}, { segments: [leg(0)] }))).toHaveLength(1);
    const [moved] = await f.ask(f.sheet({}, { travelBatchReference: "JC / B" }));
    expect(moved).toMatchObject({ becomes: { group: "B" }, now: { group: null } });
    expect(await f.upload(f.sheet({}, { travelBatchReference: "JC / B" }))).toContain(ASK);
  });

  test("is asked about again when it changed, or was booked, after the answer", async () => {
    const f = await setup();
    const next = f.sheet({ departTime: "05:10" });
    // Nobody had booked it when the preview was opened.
    expect(await f.ask(next)).toEqual([]);
    await f.book(f.sharedPnrId);
    expect(await f.upload(next, [])).toContain(ASK);
    const seen = (await f.ask(next)).map(({ key }) => key);
    // One more traveller than the person was told of.
    await f.t.run(async (ctx) => {
      await ctx.db.patch("tickets", f.nobodys.ticketId, {
        pnrId: f.sharedPnrId,
        travellerId: f.nobodys.travellerId,
      });
    });
    expect(await f.upload(next, seen)).toContain(ASK);
    // The answer was to 05:10, not to another time.
    const now = (await f.ask(next)).map(({ key }) => key);
    expect(await f.upload(f.sheet({ departTime: "06:00" }), now)).toContain(ASK);
    expect(await f.upload(next, now)).toBe("saved");
  });
});

describe("a sheet that asks nothing", () => {
  test("changes nothing, however it writes the same flight", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    const same = f.sheet({
      airline: "Synthetic Airways",
      arriveTime: "1125",
      dateLabel: "Thu 11 Feb",
      departTime: "2.40 am",
      flightNumber: "sy1",
      origin: "BOM",
      transit: "2h",
    });
    expect(await f.ask(same)).toEqual([]);
    expect(await f.upload(same)).toBe("saved");
  });

  test("changes a flight no booking uses, or adds one", async () => {
    const f = await setup();
    expect(await f.upload(f.sheet({ departTime: "05:10" }))).toBe("saved");
    await f.book(f.sharedPnrId);
    expect(await f.upload(sheet({}, { groupIndex: 1 }))).toBe("saved");
  });

  test("keeps the words a refused group had before", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    const unknown = f.sheet({ departTime: "05:10" }, { travelBatchReference: "nowhere" });
    expect(await f.ask(unknown)).toEqual([]);
    expect(await f.upload(unknown)).toContain("Travel Batch not found for nowhere");
  });
});

describe("who is asked", () => {
  test("a person with one group, about their own group's flights only", async () => {
    const f = await setup("oneGroup");
    await f.book(f.mine.pnrId);
    const [own] = await f.ask(f.sheet({ departTime: "05:10" }));
    expect(own).toMatchObject({ now: { group: "A" }, travellers: 1 });
    // The flight of the group they do not have: refused as before, and not described to them.
    await f.t.run(async (ctx) => {
      const batch = ctx.db.normalizeId("travelBatches", f.theirs.travelBatchId);
      await ctx.db.patch("flightGroups", f.flightGroupId, { travelBatchId: batch ?? undefined });
    });
    expect(await f.ask(f.sheet({ departTime: "05:10" }))).toEqual([]);
    expect(await f.upload(f.sheet({ departTime: "05:10" }))).toBe("FORBIDDEN");
  });

  test("is told no number when a traveller of another group is on the flight", async () => {
    const f = await setup("oneGroup");
    await f.book(f.sharedPnrId);
    const [own] = await f.ask(f.sheet({ departTime: "05:10" }));
    expect(own.travellers).toBeNull();
  });

  test("nobody without the ticketing right, and nothing of a Job Card that is not theirs", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    const tm = await world("tourManager");
    await expect(
      tm.actor.query(listBookedFlightChanges, { groups: [], jobCardId: tm.jobCardId })
    ).rejects.toThrow("FORBIDDEN");
    const one = await world("oneGroup");
    expect(
      await one.actor.query(listBookedFlightChanges, {
        groups: sheet(),
        jobCardId: one.otherJobCardId,
      })
    ).toEqual([]);
  });
});

describe("size", () => {
  test("1,000 travellers on the flight: counted, and saved, in one transaction's limits", async () => {
    const f = await setup();
    await f.book(f.sharedPnrId);
    const people: Id<"travellers">[] = [];
    for (let index = 0; index < 1000; index += 1) {
      people.push(await addTraveller(f.t, f.jobCardId, `Guest ${index}`));
    }
    await f.t.run(async (ctx) => {
      await Promise.all(
        people.map((travellerId) =>
          ctx.db.insert("tickets", {
            ...BY,
            jobCardId: f.jobCardId,
            paymentType: "Company Paid",
            pnrId: f.sharedPnrId,
            ticketStatus: "Issued",
            travellerId,
          })
        )
      );
    });
    const next = f.sheet({ departTime: "05:10" });
    const changes = await f.ask(next);
    expect(changes[0].travellers).toBe(1002);
    expect(await f.upload(next, [changes[0].key])).toBe("saved");
  });
});
