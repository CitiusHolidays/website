import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { encryptPassportFields } from "../lib/encryption";
import { answerDatabaseCallsTogether } from "../testSupport/databaseCallsTogether.fixture";
import { ROLE_PERMISSIONS } from "./lib/rolePolicy";
import {
  addPerson,
  batch,
  NOW,
  type Staff,
  setPassport,
  staff,
  type TestDb,
  TODAY,
  testDb,
  trip,
} from "./operations.fixture";
import { TRIP_RECOUNT_LIMIT } from "./tripCounts";

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const toDo = ({ as }: Staff) => as.query(api.crm.tripSteps.listToDo, { today: TODAY });
const brief = async (who: Staff) =>
  (await toDo(who)).items.map(
    ({ batchCode, daysLate, jobCode, needs, step }) =>
      `${jobCode}${batchCode} ${step} ${daysLate} ${needs.map(({ code, count }) => `${code}:${count}`).join(",")}`
  );
const matches = async (t: TestDb, jobCardId: Id<"jobCards">) =>
  (await t.query(internal.crm.tripCounts.checkTrip, { jobCardId })).matches;

const setTicket = (
  t: TestDb,
  travellerId: Id<"travellers">,
  ticketStatus: Doc<"travellers">["ticketStatus"]
) =>
  t.run(async (ctx) => {
    const { patchWithE2eOwnership } = await import("./lib/e2eOwnership");
    await patchWithE2eOwnership(ctx, "travellers", travellerId, { ticketStatus });
  });

/** One person, compared, with a ticket, in a hand-made room; only what the test leaves out is missing. */
async function readyTrip(t: TestDb, head: Staff, jobCode: string, fields = {}) {
  const jobCardId = await trip(t, jobCode, fields);
  const personId = await addPerson(head, jobCardId, `Guest ${jobCode}`, {
    hotelAllocation: "Room 101",
  });
  await setPassport(t, personId, "verified");
  await setTicket(t, personId, "Issued");
  return { jobCardId, personId };
}

describe("What the three views say beside the steps", () => {
  const groupOf = async ({ as }: Staff, jobCardId: Id<"jobCards">) =>
    (await as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }))?.[0];

  test("A child counts until it has a guardian on the trip and the parent's consent", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    const parentId = await addPerson(head, jobCardId, "Asha Rao");
    const childId = await addPerson(head, jobCardId, "Mira Rao");
    const record = (fields: {
      guardianTravellerIds?: string[];
      isMinor?: boolean;
      parentalConsentReceived?: boolean;
    }) => head.as.mutation(api.crm.travellers.update, { travellerId: childId, ...fields });
    await record({ isMinor: true });
    expect((await groupOf(head, jobCardId))?.childrenToSettle).toBe(1);
    await record({ guardianTravellerIds: [parentId] });
    expect((await groupOf(head, jobCardId))?.childrenToSettle).toBe(1);
    await record({ parentalConsentReceived: true });
    expect((await groupOf(head, jobCardId))?.childrenToSettle).toBe(0);
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("Only a passport that ends within six months of the trip is named, and not to Ticketing", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const ticketing = await staff(t, "Ticketing", ["Head of Ticketing"]);
    const jobCardId = await trip(t, "JC-1");
    const shortId = await addPerson(head, jobCardId, "Naveen Short");
    const longId = await addPerson(head, jobCardId, "Lata Long");
    await t.run(async (ctx) => {
      await ctx.db.patch("travellers", shortId, { passportExpiryDate: "2027-04-01" });
      await ctx.db.patch("travellers", longId, { passportExpiryDate: "2034-04-01" });
    });
    expect((await groupOf(head, jobCardId))?.passportsRunningOut).toEqual([
      { fullName: "Naveen Short", id: shortId, state: "endingSoon" },
    ]);
    expect((await groupOf(ticketing, jobCardId))?.passportsRunningOut).toEqual([]);
    expect((await groupOf(ticketing, jobCardId))?.passportsRunningOutTotal).toBe(0);
  });

  test("A passport that ends before its issue date looks wrong, one that simply ended has ended", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    const add = async (name: string, expiryDate: string, issueDate: string) => {
      const travellerId = await addPerson(head, jobCardId, name);
      await t.run(async (ctx) => {
        await ctx.db.patch("travellers", travellerId, { passportExpiryDate: expiryDate });
        await ctx.db.insert("passportDetails", {
          createdAt: 1,
          createdBy: "sheet",
          encryptedPayload: encryptPassportFields({ expiryDate, issueDate, number: "Z1234567" }),
          expiryDate,
          travellerId,
          updatedAt: 1,
        });
      });
    };
    await add("Asha Century", "1936-04-18", "2026-04-19");
    await add("Dev Ended", "2026-11-30", "2016-12-01");
    await add("Kabir Turned", "2027-03-01", "2027-06-01");
    // Long enough for the trip, so its details stay closed here. The import and the check say it.
    await add("Lata Far", "2028-05-01", "2029-05-02");
    await add("Gita Short", "2027-01-08", "2017-01-09");
    await add("Mira Fine", "2028-05-01", "2018-05-02");
    const group = await groupOf(head, jobCardId);
    expect(group?.passportsRunningOut.map(({ fullName, state }) => [fullName, state])).toEqual([
      ["Asha Century", "looksWrong"],
      ["Dev Ended", "ended"],
      ["Gita Short", "endsBeforeTripOver"],
      ["Kabir Turned", "looksWrong"],
    ]);
    expect(group?.passportsRunningOutTotal).toBe(4);
    // The dates themselves stay with the passport.
    expect(JSON.stringify(group)).not.toContain("2026-04-19");
  });

  test("One or two people without a passport or a room are named, more are only counted", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const ticketing = await staff(t, "Ticketing", ["Head of Ticketing"]);
    const jobCardId = await trip(t, "JC-1");
    const ashaId = await addPerson(head, jobCardId, "ASHA RAO");
    await addPerson(head, jobCardId, "Dev Nair");
    const missing = async (who: Staff) => {
      const group = await groupOf(who, jobCardId);
      return [group?.withoutPassport.sort(), group?.withoutRoom.sort()];
    };
    const both = ["ASHA RAO", "Dev Nair"];
    expect(await missing(head)).toEqual([both, both]);
    expect(await missing(ticketing)).toEqual([[], both]);
    await setPassport(t, ashaId, "pending");
    await head.as.mutation(api.crm.travellers.update, {
      hotelAllocation: "Room 7",
      travellerId: ashaId,
    });
    expect(await missing(head)).toEqual([["Dev Nair"], ["Dev Nair"]]);
    await addPerson(head, jobCardId, "Kabir Sen");
    await addPerson(head, jobCardId, "Lata Iyer");
    expect(await missing(head)).toEqual([[], []]);
  });

  test("A trip whose Job Card dates were cleared waits for the new ones, whatever its batch says", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    await batch(t, jobCardId, "B1", { travelStartDate: "2027-01-08" });
    expect((await groupOf(head, jobCardId))?.isPostponed).toBe(false);
    await t.run((ctx) =>
      ctx.db.patch("jobCards", jobCardId, { travelEndDate: "", travelStartDate: "" })
    );
    expect(await groupOf(head, jobCardId)).toMatchObject({
      endDate: null,
      isPostponed: true,
      startDate: null,
      steps: [{ step: "dates" }],
    });
    expect(await brief(head)).toEqual(["JC-1B1 dates null dates_to_add:1"]);
  });

  test("A trip is mine when I am its Operations owner, and says who leads it", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const other = await staff(t, "Other", ["Operations Head"]);
    const headId = await t.run(
      async (ctx) =>
        (await ctx.db.query("staffUsers").collect()).find(({ name }) => name === "Head")?._id
    );
    const jobCardId = await trip(t, "JC-1", { operationsOwnerId: headId });
    await head.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Synthetic Guide" });
    expect(await groupOf(head, jobCardId)).toMatchObject({
      isMine: true,
      tourManagerName: "Synthetic Guide",
    });
    expect((await groupOf(other, jobCardId))?.isMine).toBe(false);
  });

  test("Everybody who leads a trip or a group is named, and one stays when the other is taken off", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const ticketing = await staff(t, "Ticketing", ["Ticketing"]);
    const [whole, inGroups] = [await trip(t, "JC-1"), await trip(t, "JC-2")];
    const [first, second] = [await batch(t, inGroups, "B01"), await batch(t, inGroups, "B02")];
    const lead = (jobCardId: Id<"jobCards">, name: string, travelBatchId?: Id<"travelBatches">) =>
      head.as.mutation(api.crm.ops.createTourManager, { jobCardId, name, travelBatchId });
    const { id: ashaId } = await lead(whole, "Asha Guide");
    await lead(whole, "Omar Guide");
    await lead(inGroups, "Lata Guide", first);
    await lead(inGroups, "Omar Guide", first);
    await lead(inGroups, "Ravi Guide");
    const leaders = async (who: Staff, jobCardId: Id<"jobCards">) =>
      new Map(
        ((await who.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })) ?? []).map(
          ({ tourManagerName, travelBatchId }) => [travelBatchId, tourManagerName]
        )
      );
    expect((await leaders(head, whole)).get(null)).toBe("Asha Guide and Omar Guide");
    const groups = await leaders(head, inGroups);
    expect(groups.get(first)).toBe("Lata Guide, Omar Guide and Ravi Guide");
    expect(groups.get(second)).toBe("Ravi Guide");
    // Who may not see the tour managers reads no name.
    expect([...(await leaders(ticketing, whole)).values()].join("")).toBe("");
    await head.as.mutation(api.crm.ops.removeTourManager, { tourManagerId: ashaId });
    expect((await leaders(head, whole)).get(null)).toBe("Omar Guide");
  });
});

describe("The to-do list", () => {
  test("A trip that leaves in five days without a tour manager is two days late and first", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    await readyTrip(t, head, "JC-2", { travelStartDate: "2027-01-08" });
    const { jobCardId } = await readyTrip(t, head, "JC-1");
    await head.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    expect(await brief(head)).toEqual([
      "JC-1 tourManager 2 tour_manager_to_choose:1",
      "JC-2 tourManager -1 tour_manager_to_choose:1",
    ]);
    // Choosing one on the Tour Managers page takes it off the list.
    await head.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Synthetic Guide" });
    expect(await brief(head)).toEqual(["JC-2 tourManager -1 tour_manager_to_choose:1"]);
  });

  test("A passport one person settles is gone from the list the other has open", async () => {
    const t = testDb();
    const [first, second] = [
      await staff(t, "First", ["Operations Head"]),
      await staff(t, "Second", ["Operations Head"]),
    ];
    const { jobCardId, personId } = await readyTrip(t, first, "JC-1");
    await first.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Synthetic Guide" });
    await setPassport(t, personId, "pending");
    const waiting = ["JC-1 compare 23 passports_to_compare:1"];
    expect(await brief(first)).toEqual(waiting);
    expect(await brief(second)).toEqual(waiting);
    await setPassport(t, personId, "verified");
    expect(await brief(first)).toEqual([]);
    expect(await brief(second)).toEqual([]);
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("Visas move from asking, to waiting by themselves, to done", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const { jobCardId, personId } = await readyTrip(t, head, "JC-1");
    await head.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Synthetic Guide" });
    await head.as.mutation(api.crm.travellers.update, {
      travellerId: personId,
      visaRequired: true,
    });
    expect(await brief(head)).toEqual(["JC-1 visas 9 visas_to_ask:1"]);
    const visa = await t.run((ctx) =>
      ctx.db
        .query("visaRecords")
        .withIndex("by_travellerId", (q) => q.eq("travellerId", personId))
        .unique()
    );
    const setVisa = (status: "Approved" | "Rejected" | "Submitted") =>
      head.as.mutation(api.crm.visa.updateStatus, { status, visaRecordId: String(visa?._id) });
    await setVisa("Submitted");
    // Nine days past the day it had to be there: somebody has to ask, nobody reminds them.
    expect(await brief(head)).toEqual(["JC-1 visas 9 visas_not_back:1"]);
    await t.run((ctx) => ctx.db.patch("jobCards", jobCardId, { travelStartDate: "2027-01-14" }));
    expect(await brief(head)).toEqual([]);
    expect((await toDo(head)).underWay).toMatchObject([
      { step: "visas", underWay: [{ code: "visas_asked", count: 1 }] },
    ]);
    await t.run((ctx) => ctx.db.patch("jobCards", jobCardId, { travelStartDate: "2027-01-05" }));
    await setVisa("Rejected");
    expect(await brief(head)).toEqual(["JC-1 visas 9 visas_refused:1"]);
    await setVisa("Approved");
    expect(await toDo(head)).toEqual({ counting: [], items: [], more: false, underWay: [] });
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("A trip in series has its steps per travel batch, by the dates of the batch", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    // The first group is on tour already; the trip itself says so.
    const jobCardId = await trip(t, "JC-1", {
      status: "On Tour",
      travelStartDate: "2026-12-29",
    });
    await batch(t, jobCardId, "B01", { status: "On Tour", travelStartDate: "2026-12-29" });
    const second = await batch(t, jobCardId, "B02", { travelStartDate: "2027-01-06" });
    const personId = await addPerson(head, jobCardId, "Asha Rao", {
      hotelAllocation: "Room 1",
      travelBatchId: second,
    });
    await setPassport(t, personId, "verified");
    expect(await brief(head)).toEqual(["JC-1B02 tourManager 1 tour_manager_to_choose:1"]);
    // Somebody without a batch is a group of their own, on the trip's dates.
    const trips = await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY });
    expect(trips?.map(({ batchCode, daysToGo }) => [batchCode, daysToGo])).toEqual([
      ["B01", -2],
      ["B02", 6],
    ]);
  });
});

describe("Whose work a missing ticket is", () => {
  test("Ticketing's, and for Operations the same number under way; the trip is not ready for either", async () => {
    const t = testDb();
    const [head, ticketing] = await Promise.all([
      staff(t, "Head", ["Operations Head"]),
      staff(t, "Tickets", ["Head of Ticketing"]),
    ]);
    const both = await staff(t, "Both", ["Operations Head", "Head of Ticketing"]);
    const { jobCardId } = await readyTrip(t, head, "JC-1");
    await head.as.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Synthetic Guide" });
    for (const name of ["Asha Rao", "Ravi Shah"]) {
      const id = await addPerson(head, jobCardId, name, { hotelAllocation: "Room 7" });
      await setPassport(t, id, "verified");
    }
    const mine = ["JC-1 tickets 9 people_without_ticket:2"];
    expect(await brief(ticketing)).toEqual(mine);
    expect(await brief(both)).toEqual(mine);
    expect(await brief(head)).toEqual([]);
    expect((await toDo(head)).underWay).toMatchObject([
      {
        daysLate: 9,
        done: 1,
        state: "under_way",
        step: "tickets",
        total: 3,
        underWay: [{ code: "waiting_for_ticketing", count: 2 }],
      },
    ]);
    for (const who of [head, ticketing]) {
      const trips = await who.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY });
      const tickets = trips?.[0]?.steps.find(({ step }) => step === "tickets");
      expect(tickets?.state).not.toBe("done");
    }
  });
});

describe("The trips of a range of days", () => {
  test("Finds a trip by its batch, leaves closed trips out, and adds undated ones when asked", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    await trip(t, "IN");
    await trip(t, "CLOSED", { status: "Closed" });
    await trip(t, "UNDATED", { travelEndDate: "", travelStartDate: "" });
    const series = await trip(t, "SERIES", { travelStartDate: "2026-06-01" });
    await batch(t, series, "B01", { travelStartDate: "2026-06-01" });
    await batch(t, series, "B02", { travelStartDate: "2027-01-20" });
    const list = async (withoutDates: boolean) =>
      (
        await head.as.query(api.crm.tripSteps.listTrips, {
          from: "2027-01-01",
          to: "2027-01-31",
          today: TODAY,
          withoutDates,
        })
      ).trips.map(({ batchCode, jobCode }) => jobCode + batchCode);
    expect(await list(false)).toEqual(["IN", "SERIESB02"]);
    expect(await list(true)).toEqual(["IN", "SERIESB02", "UNDATED"]);
    await expect(
      head.as.query(api.crm.tripSteps.listTrips, {
        from: "2027-01-01",
        to: "2029-01-01",
        today: TODAY,
      })
    ).rejects.toThrow("Choose a range");
  });
});

describe("Who may read the steps", () => {
  const everyRead = (who: Staff, jobCardId: Id<"jobCards">) => [
    who.as.query(api.crm.tripSteps.listToDo, { today: TODAY }),
    who.as.query(api.crm.tripSteps.listTrips, {
      from: "2027-01-01",
      to: "2027-01-31",
      today: TODAY,
    }),
    who.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }),
  ];

  test.each(["Sales", "HR", "Accounts", "Finance", "Contracting"] as const)(
    "%s is refused",
    async (role) => {
      const t = testDb();
      const who = await staff(t, "Somebody", [role]);
      const jobCardId = await trip(t, "JC-1");
      for (const read of everyRead(who, jobCardId)) {
        await expect(read).rejects.toThrow("FORBIDDEN");
      }
      await expect(t.query(api.crm.tripSteps.listToDo, { today: TODAY })).rejects.toThrow(
        "FORBIDDEN"
      );
    }
  );

  test("Operations sees its own trips, a head sees all of them", async () => {
    const t = testDb();
    const [head, owner] = [
      await staff(t, "Head", ["Operations Head"]),
      await staff(t, "Owner", ["Operations"]),
    ];
    await trip(t, "OWN", { operationsOwnerId: owner.id });
    const other = await trip(t, "OTHER");
    const codes = async (who: Staff) => [
      ...new Set((await toDo(who)).items.map(({ jobCode }) => jobCode)),
    ];
    expect((await codes(head)).sort()).toEqual(["OTHER", "OWN"]);
    expect(await codes(owner)).toEqual(["OWN"]);
    expect(
      await owner.as.query(api.crm.tripSteps.getTrip, { jobCardId: other, today: TODAY })
    ).toBeNull();
  });

  test("A tour manager sees the group they lead and no passport numbers", async () => {
    const t = testDb();
    const [head, guide] = [
      await staff(t, "Head", ["Operations Head"]),
      await staff(t, "Guide", ["Tour Manager"]),
    ];
    const jobCardId = await trip(t, "JC-1");
    await trip(t, "JC-2");
    const own = await batch(t, jobCardId, "B01", { travelStartDate: "2027-01-05" });
    await batch(t, jobCardId, "B02", { travelStartDate: "2027-01-05" });
    await addPerson(head, jobCardId, "Asha Rao", { travelBatchId: own });
    await head.as.mutation(api.crm.ops.createTourManager, {
      jobCardId,
      name: "Guide",
      staffId: guide.id,
      travelBatchId: own,
    });
    const { trips } = await guide.as.query(api.crm.tripSteps.listTrips, {
      from: "2027-01-01",
      to: "2027-01-31",
      today: TODAY,
    });
    expect(trips.map(({ batchCode, jobCode }) => jobCode + batchCode)).toEqual(["JC-1B01"]);
    expect(trips[0]?.steps.map(({ step }) => step)).toEqual(["tickets", "rooms", "tourManager"]);
    expect(await brief(guide)).toEqual(["JC-1B01 rooms 5 people_without_room:1"]);
  });
});

describe("Who may set the dates of a trip", () => {
  // SAFETY: ROLE_PERMISSIONS has one entry for each role a staff member can hold.
  const ROLES = Object.keys(ROLE_PERMISSIONS) as Doc<"staffUsers">["roles"];
  const HEADS = ["Admin", "Director Cement", "Directors", "Operations Head"];

  /** Every way somebody can stand on a Job Card, and one trip that is somebody else's. */
  async function trips(
    t: TestDb,
    me: Staff,
    other: Staff,
    queryType: Doc<"jobCards">["queryType"] = "MICE"
  ) {
    const elses = { operationsOwnerId: other.id, queryType };
    const inGroups = await trip(t, "GROUP", { ...elses, travelBatchCount: 1 });
    await batch(t, inGroups, "B01", { operationsOwnerId: me.id, travelStartDate: "2027-01-05" });
    return {
      contracting: await trip(t, "CONTRACTING", { ...elses, contractingOwnerId: me.id }),
      group: inGroups,
      helper: await trip(t, "HELPER", { ...elses, collaboratorStaffIds: [me.id] }),
      named: await trip(t, "NAMED", { operationsOwnerName: "Me", queryType }),
      other: await trip(t, "OTHER", elses),
      own: await trip(t, "OWN", { operationsOwnerId: me.id, queryType }),
    };
  }

  /** What the page offers, and what the server does when the dates are sent all the same. */
  async function offeredAndTaken(who: Staff, jobCardId: Id<"jobCards">) {
    const groups = await who.as
      .query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })
      .catch((error: Error) => {
        expect(error.message).toContain("FORBIDDEN");
        return null;
      });
    const offers = new Set((groups ?? []).map(({ canSetDates }) => canSetDates));
    const taken = await who.as
      .mutation(api.crm.jobCards.update, {
        jobCardId,
        seen: { travelEndDate: "2027-01-12", travelStartDate: "2027-01-05" },
        travelEndDate: "2027-01-13",
        travelStartDate: "2027-01-06",
      })
      .then(
        () => true,
        () => false
      );
    return { offered: offers.has(true), taken };
  }

  test.each(ROLES)("%s: the button is theirs only where the rule says so", async (role) => {
    const t = testDb();
    const [me, other] = [await staff(t, "Me", [role]), await staff(t, "Other", ["Operations"])];
    const queryType = role === "Operations Cement" ? "Cement" : "MICE";
    const offered: string[] = [];
    for (const [place, jobCardId] of Object.entries(await trips(t, me, other, queryType))) {
      const answer = await offeredAndTaken(me, jobCardId);
      if (answer.offered) {
        offered.push(place);
        // Nobody is shown a button the server refuses.
        expect([place, answer.taken]).toEqual([place, true]);
      }
      const job = await t.run((ctx) => ctx.db.get("jobCards", jobCardId));
      expect(job?.travelStartDate).toBe(answer.taken ? "2027-01-06" : "2027-01-05");
    }
    if (HEADS.includes(role)) {
      expect(offered).toEqual(["contracting", "group", "helper", "named", "other", "own"]);
    } else {
      expect(offered).toEqual(role.startsWith("Operations") ? ["named", "own"] : []);
    }
  });

  test("Operations is refused on somebody else's trip, and on one where only a group is theirs", async () => {
    const t = testDb();
    const [me, other] = [
      await staff(t, "Me", ["Operations"]),
      await staff(t, "Other", ["Operations"]),
    ];
    const all = await trips(t, me, other);
    expect(await offeredAndTaken(me, all.other)).toEqual({ offered: false, taken: false });
    expect(await offeredAndTaken(me, all.group)).toEqual({ offered: false, taken: false });
    // They change these on the Job Card's own page, as before. Operations does not offer it.
    expect(await offeredAndTaken(me, all.helper)).toEqual({ offered: false, taken: true });
    expect(await offeredAndTaken(me, all.contracting)).toEqual({ offered: false, taken: true });
  });

  test("New dates move the days of the steps, and a colleague's change in between is not lost", async () => {
    const t = testDb();
    const owner = await staff(t, "Owner", ["Operations"]);
    const jobCardId = await trip(t, "OWN", { operationsOwnerId: owner.id });
    const seen = { travelEndDate: "2027-01-12", travelStartDate: "2027-01-05" };
    const dates = { travelEndDate: "2027-02-12", travelStartDate: "2027-02-05" };
    await owner.as.mutation(api.crm.jobCards.update, { ...dates, jobCardId, seen });
    const [group] =
      (await owner.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY })) ?? [];
    expect(group).toMatchObject({ endDate: "2027-02-12", startDate: "2027-02-05" });
    await expect(
      owner.as.mutation(api.crm.jobCards.update, { ...seen, jobCardId, seen })
    ).rejects.toThrow();
  });
});

describe("The saved numbers", () => {
  test("Travellers written side by side in one transaction are all counted", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    const ids = [
      await addPerson(head, jobCardId, "Asha Rao"),
      await addPerson(head, jobCardId, "Ravi Shah"),
      await addPerson(head, jobCardId, "Meera Iyer"),
    ];
    const answerOneByOne = answerDatabaseCallsTogether();
    try {
      await t.run(async (ctx) => {
        const { patchWithE2eOwnership } = await import("./lib/e2eOwnership");
        await Promise.all(
          ids.map((id) =>
            patchWithE2eOwnership(ctx, "travellers", id, { passportCheckStatus: "pending" })
          )
        );
      });
    } finally {
      answerOneByOne();
    }
    const [row] = await t.run((ctx) => ctx.db.query("tripCounts").collect());
    expect(row).toMatchObject({ active: 3, everAdded: 3, passportsAdded: 3 });
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("Follow a person who changes batch, cancels and is deleted", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    const batches: (Id<"travelBatches"> | undefined)[] = [
      await batch(t, jobCardId, "B01"),
      await batch(t, jobCardId, "B02"),
    ];
    const personId = await addPerson(head, jobCardId, "Asha Rao", { travelBatchId: batches[0] });
    const saved = async () =>
      (await t.run((ctx) => ctx.db.query("tripCounts").collect())).map(
        ({ active, everAdded, travelBatchId }) => [
          batches.indexOf(travelBatchId),
          active,
          everAdded,
        ]
      );
    expect(await saved()).toEqual([[0, 1, 1]]);
    await head.as.mutation(api.crm.travellers.update, {
      travelBatchId: batches[1],
      travellerId: personId,
    });
    expect(await saved()).toEqual([[1, 1, 1]]);
    await t.run(async (ctx) => {
      const { patchWithE2eOwnership } = await import("./lib/e2eOwnership");
      await patchWithE2eOwnership(ctx, "travellers", personId, { cancellation: true });
    });
    expect(await saved()).toEqual([[1, 0, 1]]);
    await head.as.mutation(api.crm.travellers.remove, { travellerId: personId });
    expect(await saved()).toEqual([]);
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("The rebuild repairs wrong and missing numbers, and finds nothing the second time", async () => {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-1");
    const untouched = await trip(t, "JC-2");
    await addPerson(head, jobCardId, "Asha Rao");
    await addPerson(head, untouched, "Ravi Shah");
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("tripCounts").collect()) {
        if (row.jobCardId === jobCardId) {
          await ctx.db.patch("tripCounts", row._id, { active: 7 });
        }
      }
    });
    expect(await matches(t, jobCardId)).toBe(false);
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const rebuild = async () => {
      await t.mutation(internal.crm.tripCounts.rebuildAll, {});
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      return log.mock.lastCall?.[1];
    };
    expect(await rebuild()).toEqual({ checked: 2, isDone: true, repaired: 1 });
    expect(await matches(t, jobCardId)).toBe(true);
    expect(await rebuild()).toEqual({ checked: 2, isDone: true, repaired: 0 });
    log.mockRestore();
  });
});

describe("A trip larger than one count reads, from before the numbers existed", () => {
  /** Large enough to stay over the limit when a few people leave. */
  const SIZE = TRIP_RECOUNT_LIMIT + 10;

  async function hugeTrip() {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-HUGE", { confirmedPax: SIZE });
    const person = { callingStatus: "Pending", createdAt: NOW, createdBy: "accounts" } as const;
    for (let from = 0; from < SIZE; from += 500) {
      await t.run(async (ctx) => {
        for (let index = from; index < Math.min(SIZE, from + 500); index += 1) {
          await ctx.db.insert("travellers", {
            ...person,
            foodPreference: "Veg",
            fullName: `Guest ${index}`,
            guestType: "Client",
            jobCardId,
            paymentType: "Company Paid",
            roomType: "Twin",
            ticketStatus: "Pending Issue",
            updatedAt: NOW,
            visaRequired: false,
            visaStatus: "Not Required",
          });
        }
      });
    }
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    return {
      count: () => head.as.mutation(api.crm.tripSteps.countTrips, { jobCardIds: [jobCardId] }),
      group: async () =>
        (await head.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }))?.[0],
      head,
      jobCardId,
      /** Runs what is due now, and nothing it asks for. */
      nextPage: async () => {
        vi.advanceTimersByTime(1);
        await t.finishInProgressScheduledFunctions();
      },
      /** How many jobs of this name were ever asked for. */
      pages: () =>
        t.run(
          async (ctx) =>
            (await ctx.db.system.query("_scheduled_functions").collect()).filter(({ name }) =>
              name.includes("countPage")
            ).length
        ),
      rebuild: async () => {
        await t.mutation(internal.crm.tripCounts.rebuildAll, {});
        await t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
        log.mockClear();
      },
      settled: () => t.finishAllScheduledFunctions(vi.runAllTimers, 5000),
      t,
    };
  }

  test("is counted in pages, with a change in between, and shown when it is whole", async () => {
    const { count, group, head, jobCardId, nextPage, settled, t } = await hugeTrip();
    expect(await group()).toMatchObject({ counting: true, steps: [] });
    await count();
    await nextPage();
    await nextPage();
    // Half way: somebody who was counted cancels, and somebody new comes.
    expect(await group()).toMatchObject({ counting: true });
    const first = await t.run((ctx) => ctx.db.query("travellers").first());
    await head.as.mutation(api.crm.rooms.setTravelling, {
      travellerId: String(first?._id),
      travelling: false,
    });
    await addPerson(head, jobCardId, "Late One");
    await settled();
    expect(await group()).toMatchObject({ counting: false, travellers: SIZE });
    const [row] = await t.run((ctx) => ctx.db.query("tripCounts").collect());
    expect(row).toMatchObject({ active: SIZE, everAdded: SIZE + 1, withoutTicket: SIZE });
  }, 60_000);

  test("ten calls with staff at work are one count, and one that stopped can be started again", async () => {
    const { count, group, head, jobCardId, nextPage, pages, settled, t } = await hugeTrip();
    for (let call = 0; call < 10; call += 1) {
      await count();
      await nextPage();
      await addPerson(head, jobCardId, `Late ${call}`);
    }
    await settled();
    expect(await group()).toMatchObject({ counting: false, travellers: SIZE + 10 });
    // Five pages of people and five of marks, and not one more.
    expect(await pages()).toBe(10);

    await t.run(async (ctx) => {
      const [row] = await ctx.db.query("tripCounts").collect();
      await ctx.db.patch("tripCounts", row._id, { isComplete: false, updatedAt: Date.now() });
    });
    await count();
    await settled();
    expect(await group()).toMatchObject({ counting: true });
    vi.setSystemTime(Date.now() + 61_000);
    await count();
    await settled();
    expect(await group()).toMatchObject({ counting: false, travellers: SIZE + 10 });
  }, 60_000);

  test("the rebuild puts right what changed without the numbers, and touches nobody's last change", async () => {
    const { group, jobCardId, rebuild, t } = await hugeTrip();
    await rebuild();
    expect(await group()).toMatchObject({ counting: false, travellers: SIZE });
    const other = await trip(t, "JC-OTHER");
    // The code of before, back for a day: five cancel, one is deleted, one goes to another trip.
    await t.run(async (ctx) => {
      const seven = await ctx.db.query("travellers").take(7);
      for (const { _id } of seven.slice(0, 5)) {
        await ctx.db.patch("travellers", _id, { cancellation: true });
      }
      await ctx.db.delete("travellers", seven[5]._id);
      await ctx.db.patch("travellers", seven[6]._id, { jobCardId: other });
      // And a number that is wrong for no reason anybody knows.
      const [row] = await ctx.db.query("tripCounts").collect();
      await ctx.db.patch("tripCounts", row._id, { withoutTicket: 7 });
    });
    const rows = () =>
      t.run(async (ctx) =>
        (await ctx.db.query("tripCounts").collect()).map((row) => [
          row.jobCardId === jobCardId ? "huge" : "other",
          row.active,
          row.everAdded,
          row.withoutTicket,
          row.isComplete,
        ])
      );
    const right = [
      ["huge", SIZE - 7, SIZE - 2, SIZE - 7, true],
      ["other", 1, 1, 1, true],
    ];
    await rebuild();
    expect((await rows()).sort()).toEqual(right);
    await rebuild();
    expect((await rows()).sort()).toEqual(right);
    const after = await t.run(async (ctx) => ({
      changed: (await ctx.db.query("travellers").collect()).filter(
        ({ updatedAt }) => updatedAt !== NOW
      ).length,
      emails: (await ctx.db.query("notificationEmailOutbox").collect()).length,
      marks: (await ctx.db.query("travellerCountMarks").collect()).length,
      notifications: (await ctx.db.query("notifications").collect()).length,
    }));
    expect(after).toEqual({ changed: 0, emails: 0, marks: SIZE - 1, notifications: 0 });
  }, 60_000);
});

describe("A trip from before the numbers existed", () => {
  /** Three people as the code before saved them: no numbers and no marks beside them. */
  async function oldTrip() {
    const t = testDb();
    const head = await staff(t, "Head", ["Operations Head"]);
    const jobCardId = await trip(t, "JC-OLD", { confirmedPax: 100 });
    for (const name of ["Anna", "Bela", "Carl"]) {
      await addPerson(head, jobCardId, name);
    }
    await t.run(async (ctx) => {
      for (const table of ["tripCounts", "travellerCountMarks"] as const) {
        const rows = await ctx.db.query(table).collect();
        await Promise.all(rows.map(({ _id }) => ctx.db.delete(table, _id)));
      }
    });
    const settled = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    return { head, jobCardId, settled, t };
  }
  const seen = async (who: Staff, jobCardId: Id<"jobCards">) => {
    const [[group] = [], list] = await Promise.all([
      who.as.query(api.crm.tripSteps.getTrip, { jobCardId, today: TODAY }).then((all) => all ?? []),
      toDo(who),
    ]);
    return {
      counting: group?.counting,
      inList: list.counting.map(({ jobCode }) => jobCode),
      items: list.items.length,
      steps: group?.steps.length,
      travellers: group?.travellers,
    };
  };
  const COUNTING = { counting: true, inList: ["JC-OLD"], items: 0, steps: 0, travellers: 0 };

  test("says that it is counting, and the screen that shows it starts the count", async () => {
    const { head, jobCardId, settled, t } = await oldTrip();
    expect(await seen(head, jobCardId)).toEqual(COUNTING);
    await head.as.mutation(api.crm.tripSteps.countTrips, { jobCardIds: [jobCardId, "nonsense"] });
    await settled();
    expect(await seen(head, jobCardId)).toMatchObject({
      counting: false,
      inList: [],
      travellers: 3,
    });
    expect((await seen(head, jobCardId)).items).toBeGreaterThan(0);
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("the first change does not show one person as the whole trip, and starts the count too", async () => {
    const { head, jobCardId, settled, t } = await oldTrip();
    await addPerson(head, jobCardId, "Dora");
    expect(await seen(head, jobCardId)).toEqual(COUNTING);
    await settled();
    expect(await seen(head, jobCardId)).toMatchObject({ counting: false, travellers: 4 });
    expect(await matches(t, jobCardId)).toBe(true);
  });

  test("the release's recount ends it; a new trip never counts, with nobody or somebody on it", async () => {
    const { head, jobCardId, settled, t } = await oldTrip();
    await t.mutation(internal.crm.tripCounts.rebuildAll, {});
    await settled();
    expect(await seen(head, jobCardId)).toMatchObject({ counting: false, travellers: 3 });
    const fresh = await trip(t, "JC-NEW");
    expect(await seen(head, fresh)).toMatchObject({ counting: false, travellers: 0 });
    await addPerson(head, fresh, "Erik");
    expect(await seen(head, fresh)).toMatchObject({ counting: false, travellers: 1 });
  });

  test("only somebody who sees the trip starts its count", async () => {
    const { head, jobCardId, settled, t } = await oldTrip();
    const guide = await staff(t, "Guide", ["Tour Manager"]);
    await guide.as
      .mutation(api.crm.tripSteps.countTrips, { jobCardIds: [jobCardId] })
      .catch(() => undefined);
    await settled();
    expect((await seen(head, jobCardId)).counting).toBe(true);
  });
});
