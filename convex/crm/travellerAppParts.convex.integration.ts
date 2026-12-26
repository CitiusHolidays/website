import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { tripFlights } from "../lib/customerTripDetails";
import type { DayPlanDay } from "../lib/dayPlan";
import { type Actor, actor, addTraveller, harness, NOW, seed } from "./appTrip.fixture";
import { PERMISSIONS, ROLE_PERMISSIONS } from "./lib/rolePolicy";

// The list of a trip's app parts reads once what the nine parts read; each line must agree with its part.

const FIRST_PAGE = { cursor: null, numItems: 100 };
const TODAY = "2026-12-01";
const BY = { createdAt: NOW, createdBy: "synthetic", updatedAt: NOW };

const plan = (...times: string[]): DayPlanDay[] =>
  times.map((time, index) => ({
    date: `2026-12-${String(9 + index).padStart(2, "0")}`,
    stops: [
      {
        endTime: null,
        id: `stop-${index}`,
        mapPlace: null,
        meetingPoint: null,
        note: null,
        place: `Place ${index}`,
        time,
      },
    ],
    title: null,
  }));

async function setup(options?: { pilot?: boolean }) {
  const t = harness();
  const ids = await seed(t, options);
  const { jobCardId } = ids;
  const ops = actor(t, "ops-head");
  const summary = (as: Actor = "ops-head") =>
    actor(t, as).query(api.crm.travellerAppParts.summary, { jobCardId, today: TODAY });
  const patchTraveller = (id: Id<"travellers">, fields: Partial<Doc<"travellers">>) =>
    t.run((ctx) => ctx.db.patch("travellers", id, fields));
  const saveDraft = async (
    days: DayPlanDay[],
    {
      expectedRevision = 0,
      travelBatchId,
    }: { expectedRevision?: number; travelBatchId?: string } = {}
  ) =>
    await ops.mutation(api.crm.dayPlans.saveDraft, {
      days,
      expectedRevision,
      jobCardId,
      title: "",
      travelBatchId,
    });
  const publishPlan = async (days: DayPlanDay[], travelBatchId?: string) => {
    const draft = await saveDraft(days, { travelBatchId });
    await ops.mutation(api.crm.dayPlans.publish, {
      changeNote: "Synthetic change",
      draftId: draft.id,
      expectedRevision: draft.revision,
    });
  };
  const publishChecklist = async () => {
    const list = await ops.query(api.crm.travellerChecklists.editor, { jobCardId });
    const { revision } = await ops.mutation(api.crm.travellerChecklists.saveDraft, {
      expectedRevision: list.revision,
      items: list.draft,
      jobCardId,
    });
    await ops.mutation(api.crm.travellerChecklists.publish, {
      expectedRevision: revision,
      jobCardId,
      shown: true,
    });
  };
  const setItem = (itemId: string, travellerIds: Id<"travellers">[]) =>
    ops.mutation(api.crm.travellerChecklists.setState, {
      itemId,
      jobCardId,
      state: "done",
      travellerIds,
    });
  const announce = async (
    clientAnnouncementId: string,
    choice: Partial<FunctionArgs<typeof api.crm.officeAnnouncements.preview>> = {}
  ) => {
    const audience = { ...choice, jobCardId };
    const { recipientCount } = await ops.query(api.crm.officeAnnouncements.preview, audience);
    await ops.mutation(api.crm.officeAnnouncements.send, {
      ...audience,
      body: "SECRET words of an announcement",
      clientAnnouncementId,
      expectedRecipientCount: recipientCount,
    });
  };
  /** A tour manager's own message, which the office reads under the Job Card's field updates. */
  const fromTourManager = (sharedAt: number) =>
    t.run(async (ctx) => {
      const author = await ctx.db.query("staffUsers").first();
      if (author) {
        await ctx.db.insert("fieldAnnouncements", {
          authorName: author.name,
          authorStaffId: author._id,
          body: "SECRET words of a tour manager",
          clientAnnouncementId: "from-the-road",
          createdAt: sharedAt,
          jobCardId,
          recipientTravellerIds: [],
          seenByTravellerIds: [],
          sharedAt,
          updatedAt: sharedAt,
        });
      }
    });
  const photo = (travelBatchId?: Id<"travelBatches">) =>
    t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(["photo"]));
      await ctx.db.insert("tripPhotos", {
        ...BY,
        focus: { x: 0.5, y: 0.5 },
        height: 2600,
        jobCardId,
        placeholder: "synthetic",
        publicId: (travelBatchId ?? "trip").padEnd(32, "0").slice(0, 32),
        storageId,
        travelBatchId,
        width: 1950,
      });
    });
  const flight = (
    flightNumber: string,
    seats: readonly [Id<"travellers">, Doc<"seatAllocations">["status"]][],
    travelBatchId?: Id<"travelBatches">,
    departureDate = "2026-12-09"
  ) =>
    t.run(async (ctx) => {
      const flightGroupId = await ctx.db.insert("flightGroups", {
        ...BY,
        airline: "IndiGo",
        departureDate,
        flightNumber,
        jobCardId,
        name: flightNumber,
        route: "DEL - SXR",
        totalSeats: 10,
        travelBatchId,
      });
      for (const [travellerId, status] of seats) {
        await ctx.db.insert("seatAllocations", {
          ...BY,
          flightGroupId,
          jobCardId,
          seatNumber: "1A",
          status,
          travellerId,
        });
      }
      return flightGroupId;
    });
  const flights = (as: Actor = "ops-head") =>
    actor(t, as).query(api.crm.travellerAppParts.flights, { jobCardId });
  return {
    ...ids,
    announce,
    flight,
    flights,
    fromTourManager,
    ops,
    patchTraveller,
    photo,
    publishChecklist,
    publishPlan,
    saveDraft,
    setItem,
    summary,
    t,
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

/** What each part's own read says, in the summary's words. */
async function fromTheParts({ jobCardId, ops, t }: Setup) {
  const args = { jobCardId };
  const [
    editor,
    photos,
    contacts,
    announcements,
    progress,
    destination,
    feedback,
    preview,
    invites,
  ] = await Promise.all([
    ops.query(api.crm.dayPlans.editor, args),
    ops.query(api.crm.tripPhotos.listForJob, args),
    ops.query(api.crm.tripContacts.list, args),
    ops.query(api.crm.fieldSync.listAnnouncements, { ...args, paginationOpts: FIRST_PAGE }),
    ops.query(api.crm.travellerChecklists.progress, { ...args, today: TODAY }),
    ops.query(api.crm.destinationGuides.forTrip, args),
    ops.query(api.crm.travelerFeedback.getAppFeedback, args),
    ops.query(api.crm.officeAnnouncements.preview, args),
    ops.query(api.customerTripInviteEmails.preview, args),
  ]);
  const fromOffice = announcements.page.filter((row) => row.fromOffice);
  const page = destination.choices.find(({ id }) => id === destination.chosenId);
  const without = await t.run(async (ctx) => {
    const [job, travellers] = await Promise.all([
      ctx.db.get("jobCards", jobCardId),
      ctx.db.query("travellers").collect(),
    ]);
    const flights = await Promise.all(
      travellers
        .filter((traveller) => !(traveller.cancellation || traveller.lastMinuteDrop))
        .map((traveller) => (job ? tripFlights(ctx, job, traveller, undefined) : []))
    );
    return flights.filter((own) => own.length === 0).length;
  });
  return {
    announcements: {
      lastSentAt: fromOffice[0]?.sharedAt ?? null,
      sent: fromOffice.length,
    },
    behind: progress?.behindCount ?? null,
    contacts: {
      hidden: contacts.filter(({ shownToTravellers }) => !shownToTravellers).length,
      shown: contacts.filter(({ shownToTravellers }) => shownToTravellers).length,
    },
    destination: page ? { published: page.published, title: page.title } : null,
    feedback: { closed: feedback.closedAt !== null, inApp: feedback.inApp },
    photo: {
      groupsWithOwnPhoto: photos.batches.filter(({ photo }) => photo).length,
      trip: photos.trip !== null,
    },
    plan: {
      drafts: editor.plans.filter(({ draft }) => draft).length,
      groupsWithOwnPlan: editor.plans.filter((row) => row.travelBatchId && row.published).length,
      version: editor.plans[0].published?.version ?? 0,
    },
    readyToInvite: invites.recipientCount,
    travelling: preview.recipientCount,
    usingApp: preview.withAppCount,
    without,
  };
}

async function expectAgreement(f: Setup) {
  const [said, parts] = await Promise.all([f.summary(), fromTheParts(f)]);
  expect({
    announcements: { lastSentAt: said.announcements.lastSentAt, sent: said.announcements.sent },
    behind: said.checklist.behind,
    contacts: said.contacts,
    destination: said.destination,
    feedback: { closed: said.feedback.closed, inApp: said.shownToTravellers },
    photo: said.photo,
    plan: {
      drafts: said.dayPlan.drafts,
      groupsWithOwnPlan: said.dayPlan.groupsWithOwnPlan,
      version: said.dayPlan.version,
    },
    readyToInvite: said.invites.ready,
    travelling: said.travelling,
    usingApp: said.usingApp,
    without: said.flights.without,
  }).toEqual(parts);
  return said;
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("each line agrees with its part", () => {
  test("A trip nobody has worked on", async () => {
    const f = await setup();
    expect(await expectAgreement(f)).toEqual({
      announcements: { lastSentAt: null, more: false, sent: 0 },
      checklist: { behind: null, published: false, started: false },
      contacts: { hidden: 0, shown: 0 },
      dayPlan: { draftChanges: 0, drafts: 0, firstDrafts: 0, groupsWithOwnPlan: 0, version: 0 },
      destination: null,
      feedback: { closed: false, opensOn: "2026-12-12" },
      flights: { clashing: 0, groups: 0, without: 2 },
      groups: 2,
      invites: { ready: 0 },
      photo: { groupsWithOwnPhoto: 0, trip: false },
      shownToTravellers: true,
      travelling: 2,
      usingApp: 2,
    });
  });

  test("A trip with every part filled in, a family, and people who are not going", async () => {
    const f = await setup();
    const { batchA, batchB, jobCardId, travellerOf } = f;
    const add = (fullName: string, details: Partial<Doc<"travellers">> = {}) =>
      addTraveller(f.t, jobCardId, { email: `${fullName}@guest.test`, fullName, ...details });
    const [ready, parentOutside] = await Promise.all([
      add("ready", { travelBatchId: batchB }),
      add("parent-who-dropped-out", { lastMinuteDrop: true }),
      add("child-with-parent", { firstGuardianTravellerId: travellerOf.asha, isMinor: true }),
      add("no-email", { email: undefined }),
      add("bad-email", { email: "not an address" }),
      add("age-unknown", { isMinor: undefined }),
    ]);
    await add("child-of-the-dropped", {
      isMinor: true,
      secondGuardianTravellerId: parentOutside,
    });
    await f.t.run((ctx) =>
      ctx.db.insert("customerJourneyEntitlements", {
        authUserId: "synthetic-parent",
        capabilities: ["view_confirmed_trip"],
        createdAt: NOW,
        jobCardId,
        role: "traveller",
        source: "trip_invite",
        travellerId: parentOutside,
        updatedAt: NOW,
      })
    );
    await f.patchTraveller(travellerOf.ravi, {
      passportStatus: "Received",
      ticketStatus: "Issued",
    });

    await f.publishPlan(plan("09:00", "10:00"));
    await f.publishPlan(plan("08:00"), batchB);
    await f.saveDraft([...plan("09:30", "10:00", "11:00")]);
    await f.photo();
    await f.photo(batchB);
    for (const shownToTravellers of [true, true, false]) {
      await f.ops.mutation(api.crm.tripContacts.save, {
        jobCardId,
        name: "SECRET contact",
        phone: "+91 98000 00000",
        role: "Local agent",
        shownToTravellers,
      });
    }
    await f.announce("one");
    vi.setSystemTime(NOW + 60_000);
    await f.announce("two", { travelBatchId: batchB });
    await f.fromTourManager(NOW + 120_000);
    await f.publishChecklist();
    const guide = await f.ops.mutation(api.crm.destinationGuides.saveDraft, {
      content: { intro: "", matches: ["srinagar"], sections: [], title: "Kashmir" },
      expectedRevision: 0,
    });
    await f.ops.mutation(api.crm.destinationGuides.setForTrip, {
      guideId: guide.id,
      jobCardId,
      note: "",
    });
    await f.ops.mutation(api.crm.travelerFeedback.setAppFeedbackOpen, { jobCardId, open: false });
    // Group A has its flight. In group B the trip's own flight seats Ravi, so it is not "ready"'s.
    await f.flight("6E1", [], batchA);
    await f.flight("6E2", [
      [travellerOf.ravi, "Assigned"],
      [ready, "Blocked"],
    ]);

    const said = await expectAgreement(f);
    expect(said).toMatchObject({
      announcements: { lastSentAt: NOW + 60_000, sent: 2 },
      checklist: { behind: 8, published: true, started: true },
      contacts: { hidden: 1, shown: 2 },
      dayPlan: { draftChanges: 2, drafts: 1, firstDrafts: 0, groupsWithOwnPlan: 1, version: 1 },
      destination: { published: false, title: "Kashmir" },
      feedback: { closed: true },
      flights: { groups: 2 },
      invites: { ready: 1 },
      photo: { groupsWithOwnPhoto: 1, trip: true },
      travelling: 8,
      usingApp: 4,
    });
    expect(JSON.stringify(said)).not.toMatch(/SECRET|@|98000|asha|ravi|child|ready-/i);
  });

  test("Behind follows documents and ticks, down to nobody", async () => {
    const f = await setup();
    const both = [f.travellerOf.asha, f.travellerOf.ravi];
    await f.publishChecklist();
    expect((await expectAgreement(f)).checklist.behind).toBe(2);
    for (const id of both) {
      await f.patchTraveller(id, { passportStatus: "Received", ticketStatus: "Issued" });
    }
    expect((await expectAgreement(f)).checklist.behind).toBe(2);
    for (const item of ["insurance", "briefing", "packing"]) {
      await f.setItem(item, both);
    }
    await f.setItem("airport-reporting", [f.travellerOf.asha]);
    expect((await expectAgreement(f)).checklist.behind).toBe(1);
    await f.setItem("airport-reporting", both);
    expect((await expectAgreement(f)).checklist.behind).toBe(0);
  });

  test("A released seat is no flight, and two flights on one day say nothing", async () => {
    const f = await setup();
    const { asha, ravi } = f.travellerOf;
    await f.flight("6E1", [
      [asha, "Held"],
      [ravi, "Available"],
    ]);
    expect((await expectAgreement(f)).flights).toEqual({
      clashing: 0,
      groups: 1,
      without: 1,
    });
    await f.flight("6E2", [], f.batchB);
    expect((await expectAgreement(f)).flights.without).toBe(0);
    await f.flight("6E3", [], f.batchB);
    expect((await expectAgreement(f)).flights.without).toBe(1);
  });

  test("While travellers do not see the trip, everything but the switch reads the same", async () => {
    const f = await setup({ pilot: false });
    await addTraveller(f.t, f.jobCardId, { email: "ready@guest.test", fullName: "ready" });
    expect(await f.summary()).toMatchObject({
      invites: { ready: 1 },
      shownToTravellers: false,
      travelling: 3,
      usingApp: 2,
    });
  });
});

describe("ready to invite", () => {
  const LATER = 40 * 24 * 60 * 60 * 1000;

  test("Counts whom the Invite button takes: no invite that works, and nothing stops the email", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const add = (fullName: string) =>
      addTraveller(f.t, jobCardId, { email: `${fullName}@guest.test`, fullName });
    const invite = async (travellerId: Id<"travellers">, tokenHash: string) => {
      const [made] = await f.ops.mutation(api.customerTripInvites.createInvites, {
        channel: "link",
        invites: [{ tokenHash: tokenHash.repeat(64), travellerId }],
        jobCardId,
      });
      return made;
    };
    const [, invited, ended, again] = await Promise.all(
      ["fresh", "invited", "ended", "again"].map(add)
    );
    await invite(invited, "a");
    const { inviteId } = await invite(ended, "b");
    await f.ops.mutation(api.customerTripInvites.revokeInvite, { inviteId });
    await invite(again, "c");
    await invite(again, "d");

    /** The button's own rule, from the two reads it is made of. */
    const button = async (referenceNow: number) => {
      const [{ rows }, { skipped }] = await Promise.all([
        f.ops.query(api.customerTripInvites.listForJobCard, { jobCardId, referenceNow }),
        f.ops.query(api.customerTripInviteEmails.preview, { jobCardId }),
      ]);
      const left = new Set(skipped.map(({ travellerId }) => travellerId));
      return rows.filter((row) => row.appAccess === "none" && !left.has(row.travellerId)).length;
    };
    const ready = async (referenceNow?: number, today = TODAY) =>
      (await f.ops.query(api.crm.travellerAppParts.summary, { jobCardId, referenceNow, today }))
        .invites.ready;
    expect([await ready(NOW), await ready(), await button(NOW)]).toEqual([2, 2, 2]);
    // Every link has run out by then, so all four may be invited again.
    expect([await ready(NOW + LATER), await button(NOW + LATER)]).toEqual([4, 4]);
    expect(await ready(undefined, "2027-01-10")).toBe(4);
  });
});

describe("drafts", () => {
  test("Count against the plan each would replace; a first draft has nothing to compare with", async () => {
    const f = await setup();
    const draft = await f.saveDraft(plan("09:00", "10:00"));
    expect((await f.summary()).dayPlan).toMatchObject({
      draftChanges: 0,
      drafts: 1,
      firstDrafts: 1,
      version: 0,
    });
    await f.ops.mutation(api.crm.dayPlans.publish, {
      draftId: draft.id,
      expectedRevision: draft.revision,
    });
    // The title left empty is the one it was published under, so it is no change.
    const same = await f.saveDraft(plan("09:00", "10:00"));
    expect((await f.summary()).dayPlan).toMatchObject({ draftChanges: 0, firstDrafts: 0 });
    await f.saveDraft(plan("09:30", "10:30"), { expectedRevision: same.revision });
    await f.saveDraft(plan("07:00"), { travelBatchId: f.batchA });
    expect((await f.summary()).dayPlan).toEqual({
      draftChanges: 2,
      drafts: 2,
      firstDrafts: 1,
      groupsWithOwnPlan: 0,
      version: 1,
    });
  });

  test("A group that went back to the trip's plan has none of its own", async () => {
    const f = await setup();
    await f.publishPlan(plan("09:00"));
    await f.publishPlan(plan("08:00"), f.batchA);
    expect((await expectAgreement(f)).dayPlan.groupsWithOwnPlan).toBe(1);
    await f.ops.mutation(api.crm.dayPlans.returnToTripPlan, {
      expectedVersion: 1,
      jobCardId: f.jobCardId,
      travelBatchId: f.batchA,
    });
    expect((await expectAgreement(f)).dayPlan.groupsWithOwnPlan).toBe(0);
  });

  test("A plan from before day plans has no days to compare with", async () => {
    const f = await setup();
    await f.t.run((ctx) =>
      ctx.db.insert("itineraries", {
        ...BY,
        content: "Day 1: Arrive.",
        frozen: true,
        jobCardId: f.jobCardId,
        title: "Kashmir",
        version: 3,
      })
    );
    await f.saveDraft(plan("09:00"));
    expect((await f.summary()).dayPlan).toMatchObject({
      draftChanges: 0,
      firstDrafts: 1,
      version: 3,
    });
  });
});

describe("when feedback opens", () => {
  test("Is the last day of the first group home, of groups that have travellers", async () => {
    const f = await setup();
    const opensOn = async () => (await f.summary()).feedback.opensOn;
    const setBatch = (id: Id<"travelBatches">, travelEndDate: string) =>
      f.t.run((ctx) => ctx.db.patch("travelBatches", id, { travelEndDate }));
    await setBatch(f.batchA, "2026-12-14");
    await setBatch(f.batchB, "2026-12-11");
    expect(await opensOn()).toBe("2026-12-11");
    await f.patchTraveller(f.travellerOf.ravi, { lastMinuteDrop: true });
    expect(await opensOn()).toBe("2026-12-14");
  });

  test("Is unknown for a trip without dates", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      await ctx.db.patch("jobCards", f.jobCardId, {
        travelEndDate: undefined,
        travelStartDate: undefined,
      });
      for (const id of [f.batchA, f.batchB]) {
        await ctx.db.patch("travelBatches", id, { travelStartDate: undefined });
      }
    });
    expect((await f.summary()).feedback.opensOn).toBeNull();
  });
});

describe("who may read it", () => {
  test("Only Operations who see the Job Card, with the parts' own answer", async () => {
    const f = await setup();
    const answers = await Promise.all(
      (["ops-other", "sales", "tm", "asha"] as const).map(async (key) => {
        const args = { jobCardId: f.jobCardId };
        const said = (call: Promise<unknown>) =>
          call.then(
            () => "answered",
            (error: Error) => error.message
          );
        return [
          await said(f.summary(key)),
          await said(
            actor(f.t, key).query(api.crm.travellerChecklists.progress, { ...args, today: TODAY })
          ),
        ];
      })
    );
    for (const [summary, part] of answers) {
      expect(summary).not.toBe("answered");
      expect(summary).toBe(part);
    }
    await expect(
      f.t.query(api.crm.travellerAppParts.summary, { jobCardId: f.jobCardId, today: TODAY })
    ).rejects.toThrow();
    await expect(
      f.ops.query(api.crm.travellerAppParts.summary, { jobCardId: "nonsense", today: TODAY })
    ).rejects.toThrow("Job Card not found or not assigned to you");
  });

  test("A day that is not on the calendar is refused", async () => {
    const f = await setup();
    await Promise.all(
      ["", "today", "2026-02-30", "2026-12-01T00:00"].map((today) =>
        expect(
          f.ops.query(api.crm.travellerAppParts.summary, { jobCardId: f.jobCardId, today })
        ).rejects.toThrow("A valid reference date is required")
      )
    );
  });

  test("Someone in Operations who has only one group of the trip is refused", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("tourManagerAssignments").first();
      if (row?.staffId) {
        await ctx.db.patch("staffUsers", row.staffId, { roles: ["Operations", "Tour Manager"] });
      }
    });
    await expect(f.summary("tm")).rejects.toThrow("not assigned to you");
  });
});

/** Every traveller's own flights, as the customer app reads them. */
async function travellersOwnFlights({ jobCardId, t }: Setup) {
  return await t.run(async (ctx) => {
    const [job, travellers] = await Promise.all([
      ctx.db.get("jobCards", jobCardId),
      ctx.db.query("travellers").collect(),
    ]);
    const going = travellers.filter(
      (traveller) => !(traveller.cancellation || traveller.lastMinuteDrop)
    );
    const own = await Promise.all(
      going.map((traveller) => (job ? tripFlights(ctx, job, traveller, "2026-12-09") : []))
    );
    return {
      going,
      own,
      without: going.filter((_, index) => own[index].length === 0).map(({ fullName }) => fullName),
    };
  });
}

/** The read's counts, legs and names beside what every traveller reads. */
async function expectFlightsAgree(f: Setup) {
  const [said, summary, apps] = await Promise.all([
    f.flights(),
    f.summary(),
    travellersOwnFlights(f),
  ]);
  for (const { legs, seenBy, seenIn } of said.flights) {
    const seen = apps.own.flat().filter(({ id }) => id === legs[0].id);
    const viewers = apps.going.filter((_, index) =>
      apps.own[index].some(({ id }) => id === legs[0].id)
    );
    expect(new Set(seenIn)).toEqual(
      new Set(viewers.map(({ travelBatchId }) => travelBatchId ?? null))
    );
    expect(seen).toHaveLength(seenBy ?? -1);
    expect(seen).toEqual(seen.map(() => legs[0]));
  }
  expect(said.without.count).toBe(summary.flights.without);
  expect(said.without.count).toBe(apps.own.filter((own) => own.length === 0).length);
  expect(said.without.travellers?.map(({ fullName }) => fullName)).toEqual(apps.without.sort());
  expect(said.travelling).toBe(apps.going.length);
  return said;
}

const seenOf = ({ flights }: Awaited<ReturnType<Setup["flights"]>>) =>
  Object.fromEntries(
    flights.map(({ hiddenBy, isFor, legs, seenBy }) => [
      legs[0].flightNumber,
      [seenBy, isFor, hiddenBy],
    ])
  );

describe("the flights", () => {
  test("A trip without flights names everyone who is going", async () => {
    const f = await setup();
    await addTraveller(f.t, f.jobCardId, {
      cancellation: true,
      fullName: "cancelled",
    });
    expect(await expectFlightsAgree(f)).toEqual({
      clashing: { count: 0, travellers: [] },
      flights: [],
      groups: [
        { code: "B01", id: f.batchA },
        { code: "B02", id: f.batchB },
      ],
      travelling: 2,
      without: {
        count: 2,
        travellers: [
          { fullName: "asha", groupCode: "B01", id: f.travellerOf.asha, isCancelled: false },
          { fullName: "ravi", groupCode: "B02", id: f.travellerOf.ravi, isCancelled: false },
        ],
      },
    });
  });

  test("Counts who sees each flight in the app, and says why the others do not", async () => {
    const f = await setup();
    const [ofGroupA] = await Promise.all([
      f.flight("6E1", [], f.batchA),
      addTraveller(f.t, f.jobCardId, { fullName: "meera", travelBatchId: f.batchA }),
      addTraveller(f.t, f.jobCardId, { fullName: "no group" }),
    ]);
    // Group A has its own flight. The trip's flight is for the other two, until another leaves too.
    await f.flight("6E2", []);
    expect(seenOf(await expectFlightsAgree(f))).toEqual({
      "6E1": [2, 2, null],
      "6E2": [2, 2, null],
    });
    await f.flight("6E3", []);
    expect(seenOf(await expectFlightsAgree(f))).toEqual({
      "6E1": [2, 2, null],
      "6E2": [0, 2, "sameDay"],
      "6E3": [0, 2, "sameDay"],
    });
    // A seat settles it for whoever has it; a blocked one does not.
    await f.flight("6E4", [[f.travellerOf.ravi, "Assigned"]], undefined, "2026-12-12");
    await f.flight("6E5", [[f.travellerOf.asha, "Blocked"]], f.batchB, "2026-12-13");
    const said = await expectFlightsAgree(f);
    expect(seenOf(said)).toEqual({
      "6E1": [2, 2, null],
      "6E2": [0, 2, "sameDay"],
      "6E3": [0, 2, "sameDay"],
      "6E4": [1, 4, "seats"],
      "6E5": [1, 1, null],
    });
    expect(said.flights.find(({ id }) => id === ofGroupA)).toMatchObject({
      groupCode: "B01",
      legs: [{ date: "2026-12-09", from: "DEL", to: "SXR" }],
      route: "DEL - SXR",
    });
    expect(said.without).toMatchObject({ count: 1, travellers: [{ fullName: "no group" }] });
  });

  test("Lists a group whose travellers do not all see the flight", async () => {
    const f = await setup();
    await addTraveller(f.t, f.jobCardId, { fullName: "meera", travelBatchId: f.batchB });
    await f.flight("6E1", [[f.travellerOf.ravi, "Assigned"]]);
    const { flights } = await expectFlightsAgree(f);
    // Ravi has a seat; meera, in the same group, and Asha have none.
    expect(flights).toMatchObject([{ hiddenBy: "seats", isFor: 3, seenBy: 1, seenIn: [f.batchB] }]);
    const { going, own } = await travellersOwnFlights(f);
    expect(going.map(({ fullName }, index) => [fullName, own[index].length])).toEqual([
      ["asha", 0],
      ["ravi", 1],
      ["meera", 0],
    ]);
  });

  test("Gives the legs a traveller reads, in the order they are flown", async () => {
    const f = await setup();
    const home = await f.flight("6E9", [], undefined, "12 Dec");
    await f.flight("6E1", []);
    await f.t.run(async (ctx) => {
      const leg = (segmentIndex: number, origin: string, destination: string) =>
        ctx.db.insert("flightSegments", {
          ...BY,
          airline: "IndiGo",
          arriveTime: "11:20",
          dateLabel: "Sat 12 Dec",
          departTime: " ",
          destination,
          flightGroupId: home,
          flightNumber: `6E9${segmentIndex}`,
          importKey: `${segmentIndex}`,
          jobCardId: f.jobCardId,
          origin,
          segmentIndex,
          sourceGroupIndex: 0,
          sourceSheet: "Synthetic",
        });
      await leg(1, "DEL", "BOM");
      await leg(0, "SXR", "DEL");
    });
    const said = await expectFlightsAgree(f);
    expect(
      said.flights.map(({ legs }) => legs.map(({ date, flightNumber }) => [date, flightNumber]))
    ).toEqual([
      [["2026-12-09", "6E1"]],
      [
        ["2026-12-12", "6E90"],
        ["2026-12-12", "6E91"],
      ],
    ]);
    const { own } = await travellersOwnFlights(f);
    expect(said.flights.flatMap(({ legs }) => legs)).toEqual(own[0]);
  });

  test("Names 50 travellers at most, and says how many there are", async () => {
    const f = await setup();
    await f.t.run(async (ctx) => {
      const asha = await ctx.db.get("travellers", f.travellerOf.asha);
      if (!asha) {
        throw new Error("The fixture has no Asha");
      }
      const { _creationTime, _id, ...row } = asha;
      await Promise.all(
        Array.from({ length: 60 }, () => ctx.db.insert("travellers", { ...row, fullName: "guest" }))
      );
    });
    const { without } = await f.flights();
    expect(without.count).toBe(62);
    expect(without.travellers).toHaveLength(50);
    expect(without.travellers?.[0].fullName).toBe("asha");
  });

  test("Gives counts alone to someone the Travellers list refuses", async () => {
    const f = await setup();
    // Every role that runs operations can open the Travellers list today, so one loses it here.
    const permissions: string[] = ROLE_PERMISSIONS["Operations Head"];
    const whole = [...permissions];
    permissions.splice(permissions.indexOf(PERMISSIONS.VIEW_TRAVELLERS), 1);
    try {
      await expect(
        f.ops.query(api.crm.travellers.listPage, {
          jobCardId: f.jobCardId,
          paginationOpts: FIRST_PAGE,
        })
      ).rejects.toThrow("FORBIDDEN");
      expect((await f.flights()).without).toEqual({ count: 2, travellers: null });
    } finally {
      permissions.splice(0, permissions.length, ...whole);
    }
    expect((await f.flights()).without.travellers).toHaveLength(2);
  });

  test("Is refused as the list is: other roles, another's Job Card, one group of the trip", async () => {
    const f = await setup();
    const refusal = (call: Promise<unknown>) =>
      call.then(
        () => "answered",
        (error: Error) => error.message
      );
    for (const key of ["ops-other", "sales", "tm", "asha"] as const) {
      const said = await refusal(f.flights(key));
      expect(said).not.toBe("answered");
      expect(said).toBe(await refusal(f.summary(key)));
    }
    await f.t.run(async (ctx) => {
      const row = await ctx.db.query("tourManagerAssignments").first();
      if (row?.staffId) {
        await ctx.db.patch("staffUsers", row.staffId, { roles: ["Operations", "Tour Manager"] });
      }
    });
    // They have group A alone: no count, no name, and so none of group B's.
    const oneGroup = await refusal(f.flights("tm"));
    expect(oneGroup).toContain("not assigned to you");
    expect(oneGroup).not.toContain("ravi");
  });

  test("Says nothing of bookings, tickets, fares or seats", async () => {
    const f = await setup();
    await f.flight("6E1", [[f.travellerOf.asha, "Assigned"]]);
    await f.t.run(async (ctx) => {
      await ctx.db.insert("tickets", {
        ...BY,
        jobCardId: f.jobCardId,
        paymentType: "Company Paid",
        ticketNumber: "SECRET-TICKET",
        ticketStatus: "Issued",
        travellerId: f.travellerOf.asha,
      });
      await ctx.db.patch("travellers", f.travellerOf.asha, { contactNo: "+910000000001" });
    });
    const said = await f.flights();
    expect(Object.keys(said.flights[0]).sort()).toEqual([
      "cancelled",
      "groupCode",
      "hiddenBy",
      "id",
      "isFor",
      "legs",
      "route",
      "seenBy",
      "seenIn",
    ]);
    expect(Object.keys(said.without.travellers?.[0] ?? {}).sort()).toEqual([
      "fullName",
      "groupCode",
      "id",
      "isCancelled",
    ]);
    expect(JSON.stringify(said)).not.toMatch(/SECRET|pnr|fare|1A|\+91/i);
  });
});

describe("size", () => {
  const addMany = async (f: Setup, count: number) => {
    for (let start = 0; start < count; start += 1000) {
      await f.t.run(async (ctx) => {
        const asha = await ctx.db.get("travellers", f.travellerOf.asha);
        if (!asha) {
          throw new Error("The fixture has no Asha");
        }
        const { _creationTime, _id, ...row } = asha;
        await Promise.all(
          Array.from({ length: Math.min(1000, count - start) }, (_, index) =>
            ctx.db.insert("travellers", {
              ...row,
              email: `guest-${start + index}@guest.test`,
              fullName: `Guest ${start + index}`,
              passportStatus: "Received",
              ticketStatus: "Issued",
            })
          )
        );
      });
    }
  };
  test("Counts 2,000 travellers in one query's limits, and gives no number above that", async () => {
    const f = await setup();
    await addMany(f, 1998);
    await f.publishChecklist();
    await f.flight("6E1", []);
    await f.flight("6E2", [], undefined, "2026-12-12");
    const [groups, travellers] = await f.t.run((ctx) =>
      Promise.all([ctx.db.query("flightGroups").collect(), ctx.db.query("travellers").collect()])
    );
    for (const { _id: flightGroupId } of groups) {
      await f.t.run((ctx) =>
        Promise.all(
          travellers.map(({ _id: travellerId }) =>
            ctx.db.insert("seatAllocations", {
              ...BY,
              flightGroupId,
              jobCardId: f.jobCardId,
              seatNumber: "1A",
              status: "Assigned",
              travellerId,
            })
          )
        )
      );
    }
    for (const itemId of ["insurance", "briefing", "packing", "airport-reporting"]) {
      await f.t.run((ctx) =>
        Promise.all(
          travellers.map(({ _id: travellerId }) =>
            ctx.db.insert("travellerChecklistStates", {
              itemId,
              jobCardId: f.jobCardId,
              setBy: "staff",
              state: "done",
              travellerId,
              updatedAt: NOW,
            })
          )
        )
      );
    }
    expect(await f.summary()).toMatchObject({
      checklist: { behind: 2 },
      flights: { groups: 2, without: 0 },
      invites: { ready: 1998 },
      travelling: 2000,
      usingApp: 2,
    });
    expect(await f.flights()).toMatchObject({
      flights: [
        { isFor: 2000, seenBy: 2000 },
        { isFor: 2000, seenBy: 2000 },
      ],
      without: { count: 0, travellers: [] },
    });
    await addTraveller(f.t, f.jobCardId, { fullName: "one too many" });
    expect(await f.summary()).toMatchObject({
      checklist: { behind: null, published: true },
      feedback: { opensOn: "2026-12-12" },
      flights: { groups: 2, without: null },
      invites: { ready: null },
      travelling: null,
      usingApp: null,
    });
    const uncounted = { hiddenBy: null, isFor: null, seenBy: null };
    expect(await f.flights()).toMatchObject({
      flights: [uncounted, uncounted],
      travelling: null,
      without: { count: null, travellers: null },
    });
  }, 120_000);

  test("Says there are more flights or groups than it read, and calls nobody without one", async () => {
    const f = await setup();
    const add = (table: "flightGroups" | "travelBatches", from: number, to: number) =>
      f.t.run((ctx) =>
        Promise.all(
          Array.from({ length: to - from }, (_, step) => {
            const name = `${from + step}`;
            return table === "flightGroups"
              ? ctx.db.insert(table, {
                  ...BY,
                  airline: "AI",
                  departureDate: "2026-12-09",
                  flightNumber: name,
                  jobCardId: f.jobCardId,
                  name,
                  route: "DEL-SXR",
                  totalSeats: 1,
                })
              : ctx.db.insert(table, {
                  ...BY,
                  batchCode: name,
                  batchReference: name,
                  confirmedPax: 1,
                  jobCardId: f.jobCardId,
                  status: "In Operations",
                });
          })
        )
      );
    // The fixture has two groups already.
    await Promise.all([add("flightGroups", 0, 200), add("travelBatches", 2, 200)]);
    const full = await f.summary();
    expect(full).toMatchObject({ flights: { groups: 200, without: 2 }, groups: 200 });
    expect([full.flights, full]).not.toContainEqual(expect.objectContaining({ more: true }));
    expect(full).not.toHaveProperty("moreGroups");
    expect(await f.flights()).not.toHaveProperty("more");

    await add("flightGroups", 200, 201);
    expect(await f.summary()).toMatchObject({
      flights: { groups: 201, more: true, without: null },
    });
    expect(await f.flights()).toMatchObject({
      more: true,
      without: { count: null, travellers: null },
    });
    await add("travelBatches", 200, 201);
    expect(await f.summary()).toMatchObject({ groups: 201, moreGroups: true });
  });

  test("Stops counting announcements at 25 and says there are more", async () => {
    const f = await setup();
    for (let index = 0; index < 26; index += 1) {
      vi.setSystemTime(NOW + index * 1000);
      await f.announce(`note-${index}`);
    }
    expect((await f.summary()).announcements).toEqual({
      lastSentAt: NOW + 25_000,
      more: true,
      sent: 25,
    });
  });
});
