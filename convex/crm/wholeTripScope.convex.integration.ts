import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { actor, harness, NOW, STAFF, seed } from "./appTrip.fixture";

// Synthetic data only. What a trip's travellers see is written for every group at once, so someone in
// Operations who is on the trip only as the tour manager of one group is refused by all of it.

const DAY = "2026-12-01";
const REFUSED = "Job Card not found or not assigned to you";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function addOperationsRole(t: ReturnType<typeof harness>) {
  return await t.run(async (ctx) => {
    const staff = (await ctx.db.query("staffUsers").collect()).find(
      ({ name }) => name === STAFF.tm.name
    );
    if (!staff) {
      throw new Error("The fixture has no tour manager");
    }
    await ctx.db.patch("staffUsers", staff._id, { roles: ["Operations", "Tour Manager"] });
    return staff._id;
  });
}

/** The tour manager of B01 alone, who also works in Operations. */
async function seedOperationsOfOneGroup() {
  const t = harness();
  const trip = await seed(t);
  return { ...trip, staffId: await addOperationsRole(t), t, tm: actor(t, "tm") };
}

type Trip = Awaited<ReturnType<typeof seedOperationsOfOneGroup>>;

const reads = ({ jobCardId, tm }: Trip) => ({
  checklist: () => tm.query(api.crm.travellerChecklists.editor, { jobCardId }),
  contacts: () => tm.query(api.crm.tripContacts.list, { jobCardId }),
  flights: () => tm.query(api.crm.travellerAppParts.flights, { jobCardId }),
  guide: () => tm.query(api.crm.destinationGuides.forTrip, { jobCardId }),
  photos: () => tm.query(api.crm.tripPhotos.listForJob, { jobCardId }),
  plans: () => tm.query(api.crm.dayPlans.editor, { jobCardId }),
  summary: () => tm.query(api.crm.travellerAppParts.summary, { jobCardId, today: DAY }),
  visa: () => tm.query(api.crm.destinationGuides.visaForTrip, { jobCardId }),
});

const plan = { days: [], expectedRevision: 0, title: "Theirs" };
const contact = { name: "Hospital", phone: "112", role: "Emergency", shownToTravellers: true };

const writes = ({ batchA, batchB, jobCardId, tm }: Trip) => ({
  contact: () => tm.mutation(api.crm.tripContacts.save, { ...contact, jobCardId }),
  guide: () =>
    tm.mutation(api.crm.destinationGuides.setForTrip, {
      guideId: null,
      jobCardId,
      note: "Bring cash",
    }),
  otherGroupsPlan: () =>
    tm.mutation(api.crm.dayPlans.saveDraft, {
      ...plan,
      jobCardId,
      travelBatchId: batchB,
    }),
  ownGroupsPlan: () =>
    tm.mutation(api.crm.dayPlans.saveDraft, {
      ...plan,
      jobCardId,
      travelBatchId: batchA,
    }),
  photoRemoval: () => tm.mutation(api.crm.tripPhotos.remove, { jobCardId }),
  photoUpload: () =>
    tm.query(internal.crm.tripPhotos.assertCanChange, {
      jobCardId,
      travelBatchId: batchA,
    }),
  tripPlan: () => tm.mutation(api.crm.dayPlans.saveDraft, { ...plan, jobCardId }),
});

type Calls = Record<string, () => Promise<object | null>>;

async function answers(calls: Calls) {
  const said: Record<string, string> = {};
  for (const [name, call] of Object.entries(calls)) {
    // One call at a time, as the fake backend runs them.
    said[name] = await call().then(
      () => "answered",
      (error: Error) => (error.message.includes(REFUSED) ? "refused" : error.message)
    );
  }
  return said;
}

const each = (calls: Calls, answer: string) =>
  Object.fromEntries(Object.keys(calls).map((name) => [name, answer]));

describe("Operations who are on the trip only as one group's tour manager", () => {
  test("are refused every part travellers see, to read and to write", async () => {
    const trip = await seedOperationsOfOneGroup();
    const asked = { ...reads(trip), ...writes(trip) };
    expect(await answers(asked)).toEqual(each(asked, "refused"));
    expect(await trip.t.run((ctx) => ctx.db.query("itineraries").collect())).toEqual([]);
  });

  test("cannot publish or throw away a draft that is already there", async () => {
    const trip = await seedOperationsOfOneGroup();
    const draft = await actor(trip.t, "ops-head").mutation(api.crm.dayPlans.saveDraft, {
      ...plan,
      jobCardId: trip.jobCardId,
    });
    const named = { draftId: draft.id, expectedRevision: draft.revision };
    const asked = {
      discard: () => trip.tm.mutation(api.crm.dayPlans.discardDraft, named),
      publish: () => trip.tm.mutation(api.crm.dayPlans.publish, named),
    };
    expect(await answers(asked)).toEqual(each(asked, "refused"));
  });

  test("still open the Job Card, which says that it is not the whole trip", async () => {
    const { jobCardId, t, tm } = await seedOperationsOfOneGroup();
    await actor(t, "ops-head").mutation(api.crm.tripContacts.save, { ...contact, jobCardId });
    const card = await tm.query(api.crm.jobCards.getCommandCenter, { jobCardId });
    expect(card.wholeTrip).toBe(false);
    expect(card.localContacts?.map(({ name }) => name)).toEqual(["Hospital"]);
    const connect = await tm.query(api.crm.jobCards.getCommandCenter, {
      jobCardId,
      surface: "connect",
    });
    expect(connect).not.toHaveProperty("wholeTrip");
  });
});

describe("the whole trip opens it", () => {
  test("for an assignment that names no group", async () => {
    const trip = await seedOperationsOfOneGroup();
    await trip.t.run(async (ctx) => {
      const assignment = await ctx.db.query("tourManagerAssignments").first();
      if (assignment) {
        await ctx.db.patch("tourManagerAssignments", assignment._id, { travelBatchId: undefined });
      }
    });
    const asked = reads(trip);
    expect(await answers(asked)).toEqual(each(asked, "answered"));
  });

  test("for the Job Card's own Operations owner, also when they lead one group", async () => {
    const trip = await seedOperationsOfOneGroup();
    const { jobCardId, staffId, t, tm } = trip;
    await t.run((ctx) => ctx.db.patch("jobCards", jobCardId, { operationsOwnerId: staffId }));
    const asked = { ...reads(trip), ...writes(trip) };
    expect(await answers(asked)).toEqual(each(asked, "answered"));
    expect((await tm.query(api.crm.jobCards.getCommandCenter, { jobCardId })).wholeTrip).toBe(true);
  });
});
