import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { DayPlanDay } from "../lib/dayPlan";
import { actor, addTraveller, harness, NOW, type STAFF, seed, tripAs } from "./appTrip.fixture";

// Synthetic data only. Operations write a day plan on the Job Card; the customer app, Citius
// Connect and the website show the published one, the traveller's own Travel Batch first.

function oneStop(place: string, date = "2026-12-09"): DayPlanDay[] {
  return [
    {
      date,
      stops: [
        {
          endTime: null,
          id: "stop-1",
          mapPlace: null,
          meetingPoint: null,
          note: null,
          place,
          time: "08:30",
        },
      ],
      title: null,
    },
  ];
}

async function setup(options?: { pilot?: boolean }) {
  const t = harness();
  const ids = await seed(t, options);
  const { jobCardId } = ids;
  const ops = actor(t, "ops-head");
  const save = (days: DayPlanDay[], expectedRevision = 0, travelBatchId?: Id<"travelBatches">) =>
    ops.mutation(api.crm.dayPlans.saveDraft, {
      days,
      expectedRevision,
      jobCardId,
      title: "Kashmir",
      travelBatchId,
    });
  const publish = async (
    days: DayPlanDay[],
    { changeNote, travelBatchId }: { changeNote?: string; travelBatchId?: Id<"travelBatches"> } = {}
  ) => {
    const draft = await save(days, 0, travelBatchId);
    return await ops.mutation(api.crm.dayPlans.publish, {
      changeNote,
      draftId: draft.id,
      expectedRevision: draft.revision,
    });
  };
  const goBack = (
    travelBatchId: string,
    expectedVersion = 1,
    as: keyof typeof STAFF = "ops-head"
  ) =>
    actor(t, as).mutation(api.crm.dayPlans.returnToTripPlan, {
      expectedVersion,
      jobCardId,
      travelBatchId,
    });
  const planFor = async (key: "asha" | "ravi") => (await tripAs(t, key, ids.tripOf[key]))?.plan;
  const center = (key: keyof typeof STAFF, surface?: "connect") =>
    actor(t, key).query(api.crm.jobCards.getCommandCenter, { jobCardId, surface });
  return { ...ids, center, goBack, ops, planFor, publish, save, t };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the day plan a traveller sees", () => {
  test("A draft reaches nobody; publishing shows the days and the text installed apps read", async () => {
    const f = await setup();
    await f.save(oneStop("Coaches leave Srinagar"));
    expect(await f.planFor("asha")).toBeNull();
    expect((await f.center("tm", "connect")).plans).toEqual([]);
    expect((await f.center("tm", "connect")).proposal?.itinerarySummary).toBe("Day 1: As sold.");

    const { plans } = await f.ops.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId });
    const { draft } = plans[0];
    await f.ops.mutation(api.crm.dayPlans.publish, {
      draftId: draft?.id ?? "",
      expectedRevision: draft?.revision ?? 0,
    });
    const text = "Day 1 (2026-12-09): 08:30 Coaches leave Srinagar.";
    expect(await f.planFor("asha")).toEqual({
      changeNote: null,
      content: text,
      days: [{ ...oneStop("Coaches leave Srinagar")[0], day: 1 }],
      scope: "trip",
      title: "Kashmir",
      updatedAt: NOW,
      version: 1,
    });
    // Connect's installed app reads the same words; the office still sees what was sold.
    expect((await f.center("tm", "connect")).proposal?.itinerarySummary).toBe(text);
    expect((await f.center("ops-head")).proposal?.itinerarySummary).toBe("Day 1: As sold.");
  });

  test("Editing keeps the published plan up until the next version, which says what changed", async () => {
    const f = await setup();
    await f.publish(oneStop("Hotel Lalit"));
    const draft = await f.save(oneStop("Hotel Taj"));
    expect((await f.planFor("asha"))?.content).toContain("Hotel Lalit");
    const publishDraft = (changeNote?: string) =>
      f.ops.mutation(api.crm.dayPlans.publish, {
        changeNote,
        draftId: draft.id,
        expectedRevision: draft.revision,
      });
    await expect(publishDraft(" ")).rejects.toThrow("Say what changed");
    await publishDraft(" New hotel. ");
    expect(await f.planFor("asha")).toMatchObject({
      changeNote: "New hotel.",
      content: "Day 1 (2026-12-09): 08:30 Hotel Taj.",
      version: 2,
    });
    const rows = await f.t.run((ctx) => ctx.db.query("itineraries").collect());
    expect(rows.map((row) => [row.version, row.frozen])).toEqual([
      [1, true],
      [2, true],
    ]);
  });

  test("A Travel Batch's own plan goes to that group alone", async () => {
    const f = await setup();
    await f.publish(oneStop("Everyone together"));
    await f.publish(oneStop("Second flight", "2026-12-10"), { travelBatchId: f.batchB });
    expect(await f.planFor("asha")).toMatchObject({ scope: "trip", version: 1 });
    expect(await f.planFor("ravi")).toMatchObject({
      content: "Day 1 (2026-12-10): 08:30 Second flight.",
      scope: "group",
      version: 1,
    });
    // The tour manager holds B01 only, so B02's plan stays out of their Job Card.
    expect((await f.center("tm", "connect")).plans?.map((plan) => plan.groupCode)).toEqual([null]);
    expect((await f.center("ops-head")).plans?.map((plan) => plan.groupCode)).toEqual([
      null,
      "B02",
    ]);

    await f.publish(oneStop("First flight"), { travelBatchId: f.batchA });
    expect((await f.center("tm", "connect")).proposal?.itinerarySummary).toContain("First flight");
    expect((await f.center("ops-head", "connect")).proposal?.itinerarySummary).toContain(
      "Everyone together"
    );
  });

  test("A tour manager of two groups reads the trip's plan with both groups' own times named", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      const [assignment, batch] = await Promise.all([
        ctx.db.query("tourManagerAssignments").first(),
        ctx.db.get("travelBatches", f.batchB),
      ]);
      if (!(assignment && batch)) {
        throw new Error("The fixture has no assignment or no B02");
      }
      const { _creationTime: _made, _id, ...own } = assignment;
      const { _creationTime: _born, _id: _batch, ...b02 } = batch;
      await Promise.all([
        ctx.db.insert("tourManagerAssignments", { ...own, travelBatchId: f.batchB }),
        ctx.db.insert("travelBatches", { ...b02, batchCode: "B03" }),
      ]);
    });
    const batches = await f.t.run((ctx) => ctx.db.query("travelBatches").collect());
    const connectText = async (key: "ops-head" | "tm") =>
      (await f.center(key, "connect")).proposal?.itinerarySummary;

    await f.publish(oneStop("Second flight"), { travelBatchId: f.batchB });
    expect(await connectText("tm")).toBe(
      "Day 1 (2026-12-09): 08:30 B02: Second flight. Not B02: see the trip's text.\nDay 1: Not B02: As sold."
    );
    await f.publish(oneStop("Everyone together"));
    await f.publish(oneStop("Third flight", "2026-12-10"), { travelBatchId: batches[2]._id });
    // B03 is not theirs, so nothing says it has a plan of its own.
    expect(await connectText("tm")).toBe(
      "Day 1 (2026-12-09): 08:30 Not B02: Everyone together. 08:30 B02: Second flight."
    );
    expect(await connectText("ops-head")).toBe(
      "Day 1 (2026-12-09): 08:30 Not B02, B03: Everyone together. 08:30 B02: Second flight.\nDay 2 (2026-12-10): 08:30 B03: Third flight."
    );
    const { plans, proposal } = await f.center("ops-head");
    expect(proposal?.itinerarySummary).toBe("Day 1: As sold.");
    expect(plans?.map(({ content, groupCode }) => [groupCode, content])).toEqual([
      [null, "Day 1 (2026-12-09): 08:30 Everyone together."],
      ["B02", "Day 1 (2026-12-09): 08:30 Second flight."],
      ["B03", "Day 1 (2026-12-10): 08:30 Third flight."],
    ]);
  });

  test("A group that goes back to the trip's plan reads it in both apps, with every later version", async () => {
    const f = await setup();
    await f.publish(oneStop("Everyone together"));
    await f.publish(oneStop("Second flight"), { travelBatchId: f.batchB });
    await f.publish(oneStop("First flight"), { travelBatchId: f.batchA });
    expect(await f.goBack(f.batchA)).toEqual({ tripVersion: 1 });

    const trips = "Day 1 (2026-12-09): 08:30 Everyone together.";
    expect(await f.planFor("asha")).toMatchObject({ content: trips, scope: "trip", version: 1 });
    expect(await f.planFor("ravi")).toMatchObject({ scope: "group" });
    const connect = await f.center("tm", "connect");
    expect(connect.plans?.map((plan) => plan.groupCode)).toEqual([null]);
    expect(connect.proposal?.itinerarySummary).toBe(trips);
    await f.publish(oneStop("Everyone later"), { changeNote: "Later start" });
    expect(await f.planFor("asha")).toMatchObject({ scope: "trip", version: 2 });

    const { plans } = await f.ops.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId });
    expect(
      plans.map((plan) => [plan.groupCode, plan.lastVersion, plan.published?.version])
    ).toEqual([
      [null, 2, 2],
      ["B01", 1, undefined],
      ["B02", 1, 1],
    ]);
    const { activities, rows } = await f.t.run(async (ctx) => ({
      activities: await ctx.db.query("activityLogs").collect(),
      rows: await ctx.db.query("itineraries").collect(),
    }));
    expect(rows).toHaveLength(4);
    expect(rows.find((row) => row.travelBatchId === f.batchA)?.content).toContain("First flight");
    expect(activities.map(({ message }) => message)).toContain(
      "JC-DAY-01 day plan for B01 went back to the trip's plan, version 1"
    );
  });

  test("A group's next own plan after going back gets the next version and says what changed", async () => {
    const f = await setup();
    await f.publish(oneStop("Everyone together"));
    await f.publish(oneStop("First flight"), { travelBatchId: f.batchA });
    await f.goBack(f.batchA);
    const draft = await f.save(oneStop("Own again"), 0, f.batchA);
    expect(await f.planFor("asha")).toMatchObject({ scope: "trip" });
    const publishDraft = (changeNote?: string) =>
      f.ops.mutation(api.crm.dayPlans.publish, {
        changeNote,
        draftId: draft.id,
        expectedRevision: draft.revision,
      });
    await expect(publishDraft()).rejects.toThrow("Say what changed");
    expect(await publishDraft("Own coach")).toMatchObject({ version: 2 });
    expect(await f.planFor("asha")).toMatchObject({ scope: "group", version: 2 });
    expect(await f.goBack(f.batchA, 2)).toEqual({ tripVersion: 1 });
    expect(await f.planFor("asha")).toMatchObject({ scope: "trip", version: 1 });
  });

  test("Nothing shows while the trip is not open in the app", async () => {
    const f = await setup({ pilot: false });
    await f.publish(oneStop("Hidden for now"));
    expect(await f.planFor("asha")).toBeUndefined();
    await expect(f.center("tm", "connect")).rejects.toThrow();
  });

  test("A plan written as plain text before day plans still reads as it did", async () => {
    const f = await setup();
    await f.t.run((ctx) =>
      ctx.db.insert("itineraries", {
        content: "Day 1: Old text.",
        createdAt: NOW,
        createdBy: "synthetic",
        frozen: true,
        jobCardId: f.jobCardId,
        title: "Old",
        updatedAt: NOW,
        version: 3,
      })
    );
    expect(await f.planFor("asha")).toEqual({
      content: "Day 1: Old text.",
      title: "Old",
      updatedAt: NOW,
      version: 3,
    });
    await f.publish(oneStop("New days"), { changeNote: "Times added" });
    expect(await f.planFor("asha")).toMatchObject({ version: 4 });
  });
});

describe("how many people read each plan", () => {
  async function counts(f: Awaited<ReturnType<typeof setup>>) {
    const { plans } = await f.ops.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId });
    return Object.fromEntries(
      plans.map((plan) => [plan.groupCode ?? "trip", [plan.readerCount, plan.travellerCount]])
    );
  }

  test("Follows the plan the apps pick, without people who are not travelling", async () => {
    const f = await setup();
    const add = (fullName: string, details: Partial<Parameters<typeof addTraveller>[2]> = {}) =>
      addTraveller(f.t, f.jobCardId, { fullName, ...details });
    await add("In no group");
    await add("Child in B01", { isMinor: true, travelBatchId: f.batchA });
    await add("Cancelled in B01", { cancellation: true, travelBatchId: f.batchA });
    await add("Dropped out of B01", { lastMinuteDrop: true, travelBatchId: f.batchA });
    expect(await counts(f)).toEqual({ B01: [0, 2], B02: [0, 1], trip: [4, 4] });

    await f.save(oneStop("Only a draft"), 0, f.batchA);
    expect(await counts(f)).toEqual({ B01: [0, 2], B02: [0, 1], trip: [4, 4] });
    await f.publish(oneStop("Everyone together"));
    await f.publish(oneStop("Second flight"), { travelBatchId: f.batchB });
    expect(await counts(f)).toEqual({ B01: [0, 2], B02: [1, 1], trip: [3, 4] });
    expect(await f.planFor("asha")).toMatchObject({ scope: "trip" });
    expect(await f.planFor("ravi")).toMatchObject({ scope: "group" });

    await f.goBack(f.batchB);
    expect(await counts(f)).toEqual({ B01: [0, 2], B02: [0, 1], trip: [4, 4] });
  });

  test("Counts a trip of 2,000 and gives no number above that", async () => {
    const f = await setup();
    await f.publish(oneStop("First flight"), { travelBatchId: f.batchA });
    await f.t.run(async (ctx) => {
      const asha = await ctx.db.get("travellers", f.travellerOf.asha);
      if (!asha) {
        throw new Error("The fixture has no Asha");
      }
      const { _creationTime, _id, ...row } = asha;
      await Promise.all(
        Array.from({ length: 1998 }, (_, index) =>
          ctx.db.insert("travellers", { ...row, fullName: `Traveller ${index}` })
        )
      );
    });
    expect(await counts(f)).toEqual({ B01: [1999, 1999], B02: [0, 1], trip: [1, 2000] });
    await addTraveller(f.t, f.jobCardId, { fullName: "One too many" });
    expect(await counts(f)).toEqual({ B01: [null, null], B02: [null, null], trip: [null, null] });
  });
});

describe("writing the plan", () => {
  test("Only Operations may read the editor or write", async () => {
    const f = await setup();
    const draft = await f.save(oneStop("Fort"));
    for (const key of ["ops-other", "sales", "tm", "asha"] as const) {
      const person = actor(f.t, key);
      await expect(
        person.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId })
      ).rejects.toThrow();
      await expect(
        person.mutation(api.crm.dayPlans.saveDraft, {
          days: oneStop("Mine"),
          expectedRevision: draft.revision,
          jobCardId: f.jobCardId,
          title: "",
        })
      ).rejects.toThrow();
      await expect(
        person.mutation(api.crm.dayPlans.publish, {
          draftId: draft.id,
          expectedRevision: draft.revision,
        })
      ).rejects.toThrow();
      await expect(
        person.mutation(api.crm.dayPlans.discardDraft, {
          draftId: draft.id,
          expectedRevision: draft.revision,
        })
      ).rejects.toThrow();
    }
  });

  test("Going back to the trip's plan is refused when it would surprise someone", async () => {
    const f = await setup();
    await expect(f.goBack(f.batchA)).rejects.toThrow("B01 has no published plan of its own");
    await f.publish(oneStop("First flight"), { travelBatchId: f.batchA });
    await expect(f.goBack(f.batchA)).rejects.toThrow("The trip has no published plan");
    await f.publish(oneStop("Everyone together"));
    await expect(f.goBack(f.batchA, 2)).rejects.toThrow("B01 is now on version 1");
    for (const wrong of ["", "not-an-id", f.jobCardId]) {
      await expect(f.goBack(wrong)).rejects.toThrow("Travel Batch of this Job Card");
    }
    await expect(f.goBack(f.batchA, 1, "ops-other")).rejects.toThrow("not assigned to you");
    for (const as of ["sales", "tm"] as const) {
      await expect(f.goBack(f.batchA, 1, as)).rejects.toThrow("FORBIDDEN");
    }
    const draft = await f.save(oneStop("Being written"), 0, f.batchA);
    await expect(f.goBack(f.batchA)).rejects.toThrow("B01 has a draft");
    expect(await f.planFor("asha")).toMatchObject({ scope: "group", version: 1 });

    await f.ops.mutation(api.crm.dayPlans.discardDraft, {
      draftId: draft.id,
      expectedRevision: draft.revision,
    });
    await f.goBack(f.batchA);
    await expect(f.goBack(f.batchA)).rejects.toThrow("B01 has no published plan of its own");
  });

  test("A save or publish from an old copy is refused, and a published plan cannot be thrown away", async () => {
    const f = await setup();
    const first = await f.save(oneStop("First"));
    const second = await f.save(oneStop("Second"), first.revision);
    expect(second).toEqual({ id: first.id, revision: 2 });
    await expect(f.save(oneStop("Stale"), first.revision)).rejects.toThrow("Someone else changed");
    await expect(f.save(oneStop("Stale"), 0)).rejects.toThrow("Someone else changed");
    const send = (expectedRevision: number) =>
      f.ops.mutation(api.crm.dayPlans.publish, { draftId: first.id, expectedRevision });
    await expect(send(first.revision)).rejects.toThrow("Someone else changed");
    await send(second.revision);
    await expect(send(second.revision)).rejects.toThrow("Someone else changed");
    await expect(
      f.ops.mutation(api.crm.dayPlans.discardDraft, {
        draftId: first.id,
        expectedRevision: second.revision,
      })
    ).rejects.toThrow("Someone else changed");
    expect((await f.planFor("asha"))?.content).toContain("Second");
  });

  test("A save names its draft, so it never lands on a newer one with the same number", async () => {
    const f = await setup();
    const saveOn = (draftId: string | null, expectedRevision: number, place: string) =>
      f.ops.mutation(api.crm.dayPlans.saveDraft, {
        days: oneStop(place),
        draftId,
        expectedRevision,
        jobCardId: f.jobCardId,
        title: "Kashmir",
      });
    const draftNow = async () =>
      (await f.ops.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId })).plans[0].draft;

    const first = await saveOn(null, 0, "First");
    expect(await saveOn(first.id, first.revision, "Still first")).toEqual({
      id: first.id,
      revision: 2,
    });
    await f.ops.mutation(api.crm.dayPlans.discardDraft, { draftId: first.id, expectedRevision: 2 });
    const second = await saveOn(null, 0, "Colleague's");
    await saveOn(second.id, 1, "Colleague's");
    await expect(saveOn(first.id, 2, "Old page")).rejects.toThrow("Someone else changed this plan");
    await expect(saveOn(null, 2, "Old page")).rejects.toThrow("Someone else changed this plan");

    await f.ops.mutation(api.crm.dayPlans.publish, { draftId: second.id, expectedRevision: 2 });
    const third = await saveOn(null, 0, "Colleague's next");
    await saveOn(third.id, 1, "Colleague's next");
    await expect(saveOn(second.id, 2, "Old page")).rejects.toThrow(
      "Someone else changed this plan"
    );
    expect(await draftNow()).toMatchObject({ days: oneStop("Colleague's next"), id: third.id });

    // A page from before saves named their draft still saves, by the number alone.
    expect(await f.save(oneStop("Older page"), 2)).toEqual({ id: third.id, revision: 3 });
  });

  test("A draft's text from before day plans stays beside its days until they are published", async () => {
    const f = await setup();
    const draftId = await f.t.run((ctx) =>
      ctx.db.insert("itineraries", {
        content: "Day 1: Old text.",
        createdAt: NOW,
        createdBy: "synthetic",
        frozen: false,
        jobCardId: f.jobCardId,
        title: "Old",
        updatedAt: NOW,
        version: 0,
      })
    );
    const trip = async () =>
      (await f.ops.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId })).plans[0];
    const publish = (expectedRevision: number) =>
      f.ops.mutation(api.crm.dayPlans.publish, { draftId, expectedRevision });
    expect((await trip()).draft).toMatchObject({
      days: [],
      revision: 0,
      text: "Day 1: Old text.",
    });

    const saved = await f.save(oneStop("Fort"));
    const withDays = { days: oneStop("Fort"), id: draftId, text: "Day 1: Old text." };
    expect((await trip()).draft).toMatchObject(withDays);
    await expect(publish(saved.revision + 1)).rejects.toThrow("Someone else changed");
    expect((await trip()).draft).toMatchObject(withDays);
    expect(await f.planFor("asha")).toBeNull();

    await publish(saved.revision);
    expect(await trip()).toMatchObject({ draft: null, published: { id: draftId, text: null } });
    expect((await f.planFor("asha"))?.content).not.toContain("Old text");

    await f.save(oneStop("Palace"));
    expect((await trip()).draft).toMatchObject({ days: oneStop("Palace"), text: null });
  });

  test("Throwing a draft away leaves the published plan", async () => {
    const f = await setup();
    await f.publish(oneStop("Kept"));
    const draft = await f.save(oneStop("Not wanted"));
    await f.ops.mutation(api.crm.dayPlans.discardDraft, {
      draftId: draft.id,
      expectedRevision: draft.revision,
    });
    const { plans, proposalText } = await f.ops.query(api.crm.dayPlans.editor, {
      jobCardId: f.jobCardId,
    });
    expect(plans.map((plan) => [plan.groupCode, plan.travelStartDate, plan.draft])).toEqual([
      [null, "2026-12-09", null],
      ["B01", "2026-12-10", null],
      ["B02", "2026-12-10", null],
    ]);
    expect(plans[0].published?.days).toEqual(oneStop("Kept"));
    expect(proposalText).toBe("Day 1: As sold.");
  });

  test("A gap keeps the draft and refuses to publish it; another trip's group is refused", async () => {
    const f = await setup();
    await expect(f.publish([{ date: null, stops: [], title: "Rest" }])).rejects.toThrow(
      "Day 1 has no date"
    );
    const { plans } = await f.ops.query(api.crm.dayPlans.editor, { jobCardId: f.jobCardId });
    expect(plans[0].draft?.days).toHaveLength(1);
    const otherBatch = await f.t.run(async (ctx) => {
      const [job, batch] = await Promise.all([
        ctx.db.get("jobCards", f.jobCardId),
        ctx.db.get("travelBatches", f.batchA),
      ]);
      if (!(job && batch)) {
        throw new Error("Fixture is missing");
      }
      const { _creationTime: _jobTime, _id: _jobId, ...jobFields } = job;
      const { _creationTime: _batchTime, _id: _batchId, ...batchFields } = batch;
      const jobCardId = await ctx.db.insert("jobCards", { ...jobFields, jobCode: "JC-DAY-02" });
      return await ctx.db.insert("travelBatches", { ...batchFields, jobCardId });
    });
    await expect(f.save(oneStop("Wrong trip"), 0, otherBatch)).rejects.toThrow(
      "Travel Batch of this Job Card"
    );
  });
});
