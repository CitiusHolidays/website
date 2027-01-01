import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { roomPart } from "./lib/roomPart";
import { noCounts } from "./lib/travellerCounting";
import {
  addPerson,
  NOW,
  staff,
  switchAutomaticRooms,
  TODAY,
  testDb,
  trip,
} from "./operations.fixture";
import { shiftCalendarDate } from "./referenceTimePolicy";
import { ROOM_TRIP_LIMIT } from "./roomPlaces";

/**
 * The owner's size: 300 open trips, one of them with 300 people. The measured use of the to-do query
 * is printed, and must stay far below what Convex allows one query to read.
 */
const TRIPS = 300;
/** Convex allows 32,000 documents, 16 MiB and 4,096 index ranges in one query. */
const LIMITS = { bytesRead: 4 * 1024 * 1024, databaseQueries: 2000, documentsRead: 4000 };

test("The to-do list of 300 open trips stays far below Convex's limits", async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  const t = testDb();
  // Without a Head's roles every trip's query is read as well: the dearest reader there is.
  const owner = await staff(t, "Owner", ["Operations"]);
  const stamps = { createdAt: NOW, createdBy: "accounts", updatedAt: NOW };
  const addTrip = (index: number) =>
    t.run(async (ctx) => {
      const queryId = await ctx.db.insert("queries", {
        ...stamps,
        clientName: `Client ${index}`,
        contractingStatus: "Order Confirmed",
        listSearchText: "Synthetic search text ".repeat(60),
        paxCount: 40,
        queryCode: `Q-${index}`,
        queryType: "MICE",
        salesStatus: "Order Confirmed",
        travelType: "International Travel",
      });
      const people = index === 0 ? 300 : 40;
      const jobCardId = await ctx.db.insert("jobCards", {
        ...stamps,
        clientName: `Client ${index}`,
        confirmedPax: people,
        jobCode: `JC-${index}`,
        legacyTourManagerNames: [],
        listSearchText: "Synthetic search text ".repeat(20),
        operationsOwnerId: owner.id,
        preDepartureChecklist: Array.from({ length: 12 }, () => "Synthetic checklist task"),
        queryId,
        queryType: "MICE",
        status: "Open",
        travelBatchCount: index % 5 === 0 ? 3 : 0,
        travelStartDate: shiftCalendarDate(TODAY, index % 90),
      });
      const batchIds: (Id<"travelBatches"> | undefined)[] = [undefined];
      if (index % 5 === 0) {
        batchIds.length = 0;
        for (const code of ["B01", "B02", "B03"]) {
          batchIds.push(
            await ctx.db.insert("travelBatches", {
              ...stamps,
              batchCode: code,
              batchReference: `JC-${index} / ${code}`,
              confirmedPax: Math.round(people / 3),
              jobCardId,
              status: "Open",
            })
          );
        }
      }
      for (const travelBatchId of batchIds) {
        await ctx.db.insert("tripCounts", {
          ...noCounts(),
          active: 12,
          everAdded: 12,
          isComplete: true,
          jobCardId,
          travelBatchId,
          updatedAt: NOW,
        });
      }
      for (const name of ["Synthetic Palace", "Synthetic Lodge"]) {
        await ctx.db.insert("hotels", { ...stamps, jobCardId, name });
      }
      return jobCardId;
    });
  const jobCardIds = await Promise.all(Array.from({ length: TRIPS }, (_, index) => addTrip(index)));
  const [bigTrip] = jobCardIds;
  if (!bigTrip) {
    throw new Error("No trip was added");
  }
  // The 300 people are really there, so a query that read them would show it.
  await t.run(async (ctx) => {
    for (let index = 0; index < 300; index += 1) {
      await ctx.db.insert("travellers", {
        ...stamps,
        callingStatus: "Pending",
        foodPreference: "Veg",
        fullName: `Guest ${index}`,
        guestType: "Client",
        jobCardId: bigTrip,
        paymentType: "Company Paid",
        roomType: "Twin",
        ticketStatus: "Pending Issue",
        visaRequired: true,
        visaStatus: "Not Started",
      });
    }
  });
  const used = await owner.as.run(async (ctx) => {
    const answer = await ctx.runQuery(api.crm.tripSteps.listToDo, { today: TODAY });
    const metrics = await ctx.meta.getTransactionMetrics();
    return {
      bytesRead: metrics.bytesRead.used,
      databaseQueries: metrics.databaseQueries.used,
      documentsRead: metrics.documentsRead.used,
      items: answer.items.length,
      more: answer.more,
    };
  });
  console.info("[to-do, 300 open trips]", used);
  expect(used.items).toBeGreaterThan(TRIPS);
  expect(used.more).toBe(false);
  expect(used.bytesRead).toBeLessThan(LIMITS.bytesRead);
  expect(used.databaseQueries).toBeLessThan(LIMITS.databaseQueries);
  expect(used.documentsRead).toBeLessThan(LIMITS.documentsRead);
  vi.useRealTimers();
});

/** A trip with a hotel and this many grown-ups, two of three men, each with a Twin. */
async function crowdedTrip(size: number) {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  const t = testDb();
  const head = await staff(t, "Head", ["Operations Head"]);
  const jobCardId = await trip(t, "JC-BIG", { confirmedPax: size });
  const stamps = { createdBy: "accounts", updatedAt: NOW };
  await t.run((ctx) =>
    ctx.db.insert("hotels", { ...stamps, createdAt: NOW, jobCardId, name: "Synthetic Palace" })
  );
  for (let from = 0; from < size; from += 100) {
    await t.run(async (ctx) => {
      for (let index = from; index < Math.min(size, from + 100); index += 1) {
        await ctx.db.insert("travellers", {
          ...stamps,
          callingStatus: "Pending",
          // From before the switch, so that the first filling waits for its button.
          createdAt: NOW - size + index,
          foodPreference: "Veg",
          fullName: `Guest ${index}`,
          gender: index % 3 ? "Male" : "Female",
          guestType: "Client",
          isMinor: false,
          jobCardId,
          paymentType: "Company Paid",
          roomType: "Twin",
          specialRequests: "Synthetic request ".repeat(20),
          ticketStatus: "Pending Issue",
          visaRequired: true,
          visaStatus: "Not Started",
        });
      }
    });
  }
  const settled = () => t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
  const rooms = async () => {
    const found = await head.as.query(api.crm.rooms.getTripRooms, { jobCardId });
    const [group] = found?.groups ?? [];
    return {
      found,
      people: group?.rooms.flatMap(({ people }) => people).length ?? 0,
      rooms: group?.rooms.length ?? 0,
      waiting: group?.waiting ?? [],
    };
  };
  /** Runs one call as a browser does, and says what it used. */
  const used = async <Answer>(
    call: (ctx: Parameters<Parameters<typeof head.as.run>[0]>[0]) => Promise<Answer>
  ) =>
    await head.as.run(async (ctx) => {
      const answer = await call(ctx);
      const { bytesRead, bytesWritten, databaseQueries, documentsRead, documentsWritten } =
        await ctx.meta.getTransactionMetrics();
      return {
        answer,
        cost: {
          bytesRead: bytesRead.used,
          bytesWritten: bytesWritten.used,
          databaseQueries: databaseQueries.used,
          documentsRead: documentsRead.used,
          documentsWritten: documentsWritten.used,
        },
      };
    });
  return { head, jobCardId, rooms, settled, t, used };
}

describe("Rooms of a very large trip", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([300, 608, ROOM_TRIP_LIMIT])(
    "%i people: filled part by part, as one change that one press takes back",
    async (size) => {
      const { head, jobCardId, rooms, settled, t, used } = await crowdedTrip(size);
      await switchAutomaticRooms(t, "enabled");
      const first = await used((ctx) => ctx.runMutation(api.crm.rooms.fillNow, { jobCardId }));
      console.info(`[first part, ${size} people]`, first.cost);
      expect(first.answer.more).toBe(size > roomPart.people);
      // Between two parts, only whole rooms.
      const between = await rooms();
      expect(between.people).toBe(between.rooms * 2);
      await settled();
      const full = await rooms();
      expect(full.people).toBeGreaterThan(size - 4);
      expect(full.people).toBe(full.rooms * 2);
      expect(full.found?.runs).toMatchObject([
        { canUndo: true, people: full.people, undoneByName: null },
      ]);
      const logged = await t.run((ctx) => ctx.db.query("activityLogs").collect());
      expect(logged.filter(({ action }) => action === "rooms_set_automatically")).toHaveLength(1);
      // The figures of the home and the room count follow for everybody, not for the first fifty.
      const messages = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      const told = messages
        .filter(({ name }) => name.includes("enqueueDirtySources"))
        .map(({ args }) => args[0].sourceIds.length);
      expect(told.reduce((sum, count) => sum + count, 0)).toBe(full.people);
      expect(Math.max(...told)).toBeLessThanOrEqual(50);

      const undone = await used((ctx) =>
        ctx.runMutation(api.crm.rooms.undoRun, { runId: String(full.found?.runs[0]?.id) })
      );
      console.info(`[first part of the undo, ${size} people]`, undone.cost);
      const isInParts = size > roomPart.people;
      expect(undone.answer).toMatchObject({ kept: 0, more: isInParts, stayed: [] });
      expect(undone.answer.undone).toBe(isInParts ? roomPart.people : full.people);
      if (size > roomPart.people) {
        await expect(head.as.mutation(api.crm.rooms.fillNow, { jobCardId })).rejects.toThrow(
          "still being undone"
        );
      }
      await settled();
      expect(await rooms()).toMatchObject({ people: 0, rooms: 0 });
      await head.as.mutation(api.crm.rooms.fillNow, { jobCardId });
      await settled();
      // Undone, it is as before the press, so another press fills the same rooms.
      expect((await rooms()).people).toBe(full.people);
    },
    120_000
  );

  test("a run that stops half way leaves whole rooms, and the next change finishes it", async () => {
    const { head, jobCardId, rooms, settled, t } = await crowdedTrip(700);
    await switchAutomaticRooms(t, "enabled");
    await head.as.mutation(api.crm.rooms.fillNow, { jobCardId });
    // The next part never runs.
    await t.run(async (ctx) => {
      const planned = await ctx.db.system.query("_scheduled_functions").collect();
      const next = planned.filter(
        ({ name, state }) => name.includes("roomFill") && state.kind === "pending"
      );
      expect(next).toHaveLength(1);
      await Promise.all(next.map(({ _id }) => ctx.scheduler.cancel(_id)));
    });
    await settled();
    const half = await rooms();
    expect(half.people).toBeGreaterThan(200);
    expect(half.people).toBeLessThan(400);
    expect(half.people).toBe(half.rooms * 2);
    await addPerson(head, jobCardId, "Late One");
    await settled();
    expect((await rooms()).people).toBeGreaterThan(696);
  }, 60_000);

  test("above the limit nothing is filled, and says so; people are still moved by hand", async () => {
    const { head, jobCardId, rooms, settled, t, used } = await crowdedTrip(ROOM_TRIP_LIMIT + 500);
    await switchAutomaticRooms(t, "enabled");
    expect(await head.as.mutation(api.crm.rooms.fillNow, { jobCardId })).toEqual({
      changed: 0,
      more: false,
      movesWithoutUndo: null,
    });
    const before = await rooms();
    expect(before.found).toMatchObject({ tooManyPeople: true });
    expect(before.found?.notice).toContain("moved by hand");
    expect(before.waiting[0]?.reason).toBe("too_many_people");
    const [one, two] = before.waiting;
    const moved = await used((ctx) =>
      ctx.runMutation(api.crm.rooms.moveToRoom, {
        to: { kind: "newRoom" },
        travellerId: String(one?.id),
      })
    );
    console.info(`[one move, ${ROOM_TRIP_LIMIT + 500} people]`, moved.cost);
    const room = moved.answer.room ?? "";
    const { press } = await head.as.mutation(api.crm.rooms.moveToRoom, {
      to: { kind: "room", room, seenPeople: [String(one?.id)] },
      travellerId: String(two?.id),
    });
    await head.as.mutation(api.crm.rooms.undoMove, {
      before: null,
      press,
      seenRoom: room,
      travellerId: String(two?.id),
    });
    await settled();
    expect(await rooms()).toMatchObject({ people: 1, rooms: 1 });
  }, 60_000);
});
