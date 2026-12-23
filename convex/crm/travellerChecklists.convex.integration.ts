import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ChecklistItem } from "../lib/travellerChecklist";
import { actor, harness, NOW, seed, tripAs } from "./appTrip.fixture";

// Operations publish one checklist for a trip; each traveller sees and ticks their own.

const REFUSED = "CHECKLIST_ITEM_NOT_YOURS";
const FIRST_PAGE = { cursor: null, numItems: 100 };
const TODAY = "2026-12-01";

async function setup(options?: { pilot?: boolean }) {
  const t = harness();
  const ids = await seed(t, options);
  const { jobCardId, travellerOf, tripOf } = ids;
  const ops = actor(t, "ops-head");
  /** Another traveller on the trip, like Asha but for `fields`. */
  const addTraveller = async (fields: Partial<Doc<"travellers">>) =>
    await t.run(async (ctx) => {
      const asha = await ctx.db.get("travellers", travellerOf.asha);
      if (!asha) {
        throw new Error("The fixture has no Asha");
      }
      const { _creationTime, _id, ...row } = asha;
      return await ctx.db.insert("travellers", { ...row, ...fields });
    });
  const editor = () => ops.query(api.crm.travellerChecklists.editor, { jobCardId });
  /** Saves and publishes; without `items`, the draft as it stands. */
  const publish = async (items?: ChecklistItem[]) => {
    const current = await editor();
    const { revision } = await ops.mutation(api.crm.travellerChecklists.saveDraft, {
      expectedRevision: current.revision,
      items: items ?? current.draft,
      jobCardId,
    });
    return await ops.mutation(api.crm.travellerChecklists.publish, {
      expectedRevision: revision,
      jobCardId,
      shown: true,
    });
  };
  const trip = async (key: "asha" | "ravi") => await tripAs(t, key, tripOf[key]);
  /** `{ item: state }` as one person's app shows it, for themselves or someone in their care. */
  const states = async (key: "asha" | "ravi", travellerId = travellerOf[key]) =>
    Object.fromEntries(
      ((await trip(key))?.checklist ?? [])
        .filter((row) => row.travellerId === travellerId)
        .map((row) => [row.id, row.state])
    );
  const tick = (
    itemId: string,
    done = true,
    who: { as?: "asha" | "ravi"; travellerId?: Id<"travellers">; tripId?: string } = {}
  ) => {
    const { as = "asha" } = who;
    return actor(t, as).mutation(api.customerApp.setMyChecklistItem, {
      done,
      itemId,
      travellerId: who.travellerId ?? travellerOf[as],
      tripId: who.tripId ?? tripOf[as],
    });
  };
  const setState = (
    itemId: string,
    state: "done" | "not_needed" | "todo",
    travellerIds: Id<"travellers">[]
  ) =>
    ops.mutation(api.crm.travellerChecklists.setState, { itemId, jobCardId, state, travellerIds });
  const grid = () =>
    ops.query(api.crm.travellerChecklists.grid, {
      jobCardId,
      paginationOpts: FIRST_PAGE,
      today: TODAY,
    });
  const progress = (today = TODAY) =>
    ops.query(api.crm.travellerChecklists.progress, { jobCardId, today });
  const wholeOrder = (today = TODAY) =>
    ops.query(api.crm.travellerChecklists.order, { jobCardId, today });
  const order = async (today = TODAY) => (await wholeOrder(today))?.travellers;
  const rows = (travellerIds: Id<"travellers">[]) =>
    ops.query(api.crm.travellerChecklists.rows, { jobCardId, travellerIds });
  const storedRows = () => t.run((ctx) => ctx.db.query("travellerChecklistStates").collect());
  const patchTraveller = (id: Id<"travellers">, fields: Partial<Doc<"travellers">>) =>
    t.run((ctx) => ctx.db.patch("travellers", id, fields));
  return {
    ...ids,
    addTraveller,
    editor,
    grid,
    ops,
    order,
    patchTraveller,
    progress,
    publish,
    rows,
    setState,
    states,
    storedRows,
    t,
    tick,
    trip,
    wholeOrder,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("writing the list", () => {
  test("starts from the default items, and travellers read only what is published", async () => {
    const f = await setup();
    const start = await f.editor();
    expect(start).toMatchObject({ published: null, revision: 0 });
    expect(start.draft.map(({ id, kind, source }) => [id, kind, source])).toEqual([
      ["passport", "citius", "passport"],
      ["visa", "citius", "visa"],
      ["tickets", "citius", "ticket"],
      ["insurance", "citius", undefined],
      ["briefing", "traveller", undefined],
      ["packing", "traveller", undefined],
      ["airport-reporting", "traveller", undefined],
    ]);
    // A Job Card without a list gives no field at all, as before checklists.
    expect(await f.trip("asha")).not.toHaveProperty("checklist");

    const items = start.draft.map((item) =>
      item.id === "packing" ? { ...item, dueDate: "2026-12-08", note: "Warm clothes" } : item
    );
    await f.ops.mutation(api.crm.travellerChecklists.saveDraft, {
      expectedRevision: 0,
      items,
      jobCardId: f.jobCardId,
    });
    expect(await f.trip("asha")).not.toHaveProperty("checklist");

    await f.publish();
    const rows = (await f.trip("asha"))?.checklist;
    expect(rows).toHaveLength(7);
    // Only the rows that follow a document say which one.
    expect(rows?.flatMap(({ id, source }) => (source ? [[id, source]] : []))).toEqual([
      ["passport", "passport"],
      ["visa", "visa"],
      ["tickets", "ticket"],
    ]);
    expect(rows?.[5]).toEqual({
      dueDate: "2026-12-08",
      id: "packing",
      kind: "traveller",
      note: "Warm clothes",
      state: "todo",
      title: "Packing",
      travellerId: f.travellerOf.asha,
      updatedAt: null,
    });

    // The next draft stays with Operations until it is published too.
    const { revision } = await f.editor();
    await f.ops.mutation(api.crm.travellerChecklists.saveDraft, {
      expectedRevision: revision,
      items: [],
      jobCardId: f.jobCardId,
    });
    expect((await f.trip("asha"))?.checklist).toHaveLength(7);
    await expect(
      f.ops.mutation(api.crm.travellerChecklists.publish, {
        expectedRevision: revision + 1,
        jobCardId: f.jobCardId,
        shown: true,
      })
    ).rejects.toThrow("at least one item");

    await f.ops.mutation(api.crm.travellerChecklists.publish, {
      expectedRevision: revision + 1,
      jobCardId: f.jobCardId,
      shown: false,
    });
    expect(await f.trip("asha")).not.toHaveProperty("checklist");
    await expect(f.tick("packing")).rejects.toThrow(REFUSED);
  });

  test("an old copy cannot overwrite or publish over someone's work", async () => {
    const f = await setup();
    const { draft } = await f.editor();
    await f.publish();
    const old = { expectedRevision: 1, jobCardId: f.jobCardId };
    await expect(
      f.ops.mutation(api.crm.travellerChecklists.saveDraft, { ...old, items: draft })
    ).rejects.toThrow("Someone else changed this checklist");
    await expect(
      f.ops.mutation(api.crm.travellerChecklists.publish, { ...old, shown: true })
    ).rejects.toThrow("Someone else changed this checklist");
  });

  test("a removed item hides its ticks, and they are back if it returns", async () => {
    const f = await setup();
    await f.publish();
    await f.tick("packing");
    const { draft } = await f.editor();
    await f.publish(draft.filter(({ id }) => id !== "packing"));
    expect(await f.states("asha")).not.toHaveProperty("packing");
    expect((await f.grid()).page[0]?.states.map(({ itemId }) => itemId)).not.toContain("packing");
    await expect(f.tick("packing", false)).rejects.toThrow(REFUSED);
    expect(await f.storedRows()).toHaveLength(1);
    await f.publish(draft);
    expect(await f.states("asha")).toMatchObject({ packing: "done" });
  });
});

describe("what a traveller sees", () => {
  test("documents follow the record, for the traveller and the minors in their care", async () => {
    const f = await setup();
    await f.publish();
    const kiran = await f.addTraveller({
      firstGuardianTravellerId: f.travellerOf.asha,
      fullName: "Kiran",
      isMinor: true,
      passportStatus: "Received",
      ticketStatus: "Issued",
      visaRequired: true,
      visaStatus: "Submitted",
    });
    expect(await f.states("asha")).toMatchObject({
      passport: "todo",
      tickets: "todo",
      visa: "not_needed",
    });
    expect(await f.states("asha", kiran)).toMatchObject({
      insurance: "todo",
      passport: "done",
      tickets: "done",
      visa: "todo",
    });
    expect((await f.trip("asha"))?.documents).toMatchObject([
      { isMinor: false, travellerId: f.travellerOf.asha },
      {
        fullName: "Kiran",
        isMinor: true,
        passportStatus: "Received",
        ticketStatus: "Issued",
        travellerId: kiran,
        visaRequired: true,
        visaStatus: "Submitted",
      },
    ]);
    await f.patchTraveller(kiran, { visaStatus: "Approved" });
    expect(await f.states("asha", kiran)).toMatchObject({ visa: "done" });

    // Ravi is not Kiran's guardian and sees nobody but himself.
    const ravi = await f.trip("ravi");
    expect(new Set(ravi?.checklist?.map((row) => row.travellerId))).toEqual(
      new Set([f.travellerOf.ravi])
    );
    expect(ravi?.documents.map((row) => row.travellerId)).toEqual([f.travellerOf.ravi]);
    expect(await f.storedRows()).toEqual([]);
  });

  test("an organizer who is not travelling has no rows", async () => {
    const f = await setup();
    await f.publish();
    await f.t.run((ctx) =>
      ctx.db.patch("customerJourneyEntitlements", f.tripOf.asha, {
        role: "organizer",
        travellerId: undefined,
      })
    );
    expect((await f.trip("asha"))?.checklist).toEqual([]);
  });
});

describe("ticking", () => {
  test("a traveller ticks and unticks their own item, and sending it twice changes nothing", async () => {
    const f = await setup();
    await f.publish();
    vi.setSystemTime(NOW + 1000);
    const first = await f.tick("packing");
    expect(first).toEqual({ state: "done", updatedAt: NOW + 1000 });
    vi.setSystemTime(NOW + 60_000);
    expect(await f.tick("packing")).toEqual(first);
    expect(await f.storedRows()).toHaveLength(1);
    expect(await f.states("asha")).toMatchObject({ briefing: "todo", packing: "done" });
    expect(await f.states("ravi")).toMatchObject({ packing: "todo" });

    const undone = { state: "todo", updatedAt: null };
    expect(await f.tick("packing", false)).toEqual(undone);
    expect(await f.tick("packing", false)).toEqual(undone);
    expect(await f.storedRows()).toEqual([]);
  });

  test("a guardian ticks for a minor in their care, and for nobody else", async () => {
    const f = await setup();
    await f.publish();
    const kiran = await f.addTraveller({
      fullName: "Kiran",
      isMinor: true,
      secondGuardianTravellerId: f.travellerOf.asha,
    });
    await f.tick("packing", true, { travellerId: kiran });
    expect(await f.states("asha", kiran)).toMatchObject({ packing: "done" });
    expect(await f.states("asha")).toMatchObject({ packing: "todo" });
    await expect(f.tick("packing", true, { as: "ravi", travellerId: kiran })).rejects.toThrow(
      REFUSED
    );
    await expect(f.tick("packing", true, { travellerId: f.travellerOf.ravi })).rejects.toThrow(
      REFUSED
    );
  });

  test("only through the caller's own open trip, for items that are theirs to tick", async () => {
    const f = await setup();
    await f.publish();
    for (const itemId of ["passport", "visa", "tickets", "insurance", "no-such-item"]) {
      await expect(f.tick(itemId)).rejects.toThrow(REFUSED);
    }
    await expect(f.tick("packing", true, { tripId: f.tripOf.ravi })).rejects.toThrow(REFUSED);
    await expect(f.tick("packing", true, { tripId: "not-a-trip" })).rejects.toThrow(REFUSED);
    await expect(
      f.t.mutation(api.customerApp.setMyChecklistItem, {
        done: true,
        itemId: "packing",
        travellerId: f.travellerOf.asha,
        tripId: f.tripOf.asha,
      })
    ).rejects.toThrow("UNAUTHORIZED");
    await f.patchTraveller(f.travellerOf.asha, { cancellation: true });
    await expect(f.tick("packing")).rejects.toThrow(REFUSED);
    expect(await f.storedRows()).toEqual([]);
  });

  test("nothing shows and nothing can be ticked while the trip is closed in the app", async () => {
    const f = await setup({ pilot: false });
    await f.publish();
    expect(await f.trip("asha")).toBeNull();
    await expect(f.tick("packing")).rejects.toThrow(REFUSED);
  });

  test("a tick on one trip says nothing about the same item on another", async () => {
    const f = await setup();
    await f.publish();
    const other = await f.t.run(async (ctx) => {
      const { _creationTime, _id, ...job } = (await ctx.db.get("jobCards", f.jobCardId)) ?? {};
      // SAFETY: A copy of the seeded row, without its system fields.
      return await ctx.db.insert("jobCards", { ...job, jobCode: "JC-OTHER" } as never);
    });
    await f.t.run((ctx) =>
      ctx.db.insert("travellerChecklistStates", {
        itemId: "packing",
        jobCardId: other,
        setBy: "traveller",
        state: "done",
        travellerId: f.travellerOf.asha,
        updatedAt: NOW,
      })
    );
    expect(await f.states("asha")).toMatchObject({ packing: "todo" });
  });
});

describe("staff", () => {
  test("confirm insurance for many at once, and correct a traveller's own tick", async () => {
    const f = await setup();
    await f.publish();
    const { asha, ravi } = f.travellerOf;
    expect(await f.setState("insurance", "done", [asha, ravi, asha])).toEqual({ changed: 2 });
    expect(await f.setState("insurance", "done", [asha, ravi])).toEqual({ changed: 0 });
    expect(await f.setState("insurance", "not_needed", [ravi])).toEqual({ changed: 1 });
    expect(await f.states("asha")).toMatchObject({ insurance: "done" });
    expect(await f.states("ravi")).toMatchObject({ insurance: "not_needed" });

    await f.tick("packing");
    await f.setState("packing", "todo", [asha]);
    expect(await f.states("asha")).toMatchObject({ packing: "todo" });
    await f.setState("packing", "not_needed", [asha]);
    // A tick that was on its way does not undo what staff decided.
    expect(await f.tick("packing")).toMatchObject({ state: "not_needed" });
    expect(await f.tick("packing", false)).toMatchObject({ state: "not_needed" });

    const log = await f.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(log.map(({ message }) => message)).toContain(
      "JC-DAY-01 checklist: Travel insurance set to done for 2 travellers"
    );
  });

  test("cannot set a document, an unpublished item, or anyone not travelling on this trip", async () => {
    const f = await setup();
    const { asha, ravi } = f.travellerOf;
    await expect(f.setState("insurance", "done", [asha])).rejects.toThrow("no longer on the");
    await f.publish();
    await expect(f.setState("visa", "done", [asha])).rejects.toThrow("follows the traveller's");
    await f.patchTraveller(ravi, { cancellation: true });
    await expect(f.setState("insurance", "done", [asha, ravi])).rejects.toThrow(
      "no longer travelling"
    );
    // All or nobody.
    expect(await f.storedRows()).toEqual([]);
  });

  test("a traveller's tick does not count once Citius confirms that item", async () => {
    const f = await setup();
    await f.publish();
    await f.tick("packing");
    const { draft } = await f.editor();
    await f.publish(
      draft.map((item) => (item.id === "packing" ? { ...item, kind: "citius" as const } : item))
    );
    expect(await f.states("asha")).toMatchObject({ packing: "todo" });
    expect(await f.setState("packing", "done", [f.travellerOf.asha])).toEqual({ changed: 1 });
    expect(await f.states("asha")).toMatchObject({ packing: "done" });
    expect(await f.storedRows()).toHaveLength(1);
  });

  test("see who is behind, without the travellers who are no longer going", async () => {
    const f = await setup();
    expect(await f.progress()).toBeNull();
    expect(await f.grid()).toMatchObject({ isDone: true, page: [] });
    await f.publish();
    const { asha, ravi } = f.travellerOf;
    await f.addTraveller({ cancellation: true, fullName: "Cancelled" });
    await f.addTraveller({ fullName: "Dropped", lastMinuteDrop: true });
    await f.patchTraveller(asha, { passportStatus: " received ", ticketStatus: "Issued" });
    await f.setState("insurance", "done", [asha, ravi]);
    await f.tick("briefing");
    await f.tick("packing");

    const { page } = await f.grid();
    expect(page.map(({ behind, fullName }) => [fullName, behind])).toEqual([
      ["asha", 1],
      ["ravi", 5],
    ]);
    expect(page[0]?.states.find(({ state }) => state === "todo")?.itemId).toBe("airport-reporting");
    await f.tick("airport-reporting");
    const progress = await f.progress();
    expect(progress).toMatchObject({ behindCount: 1, travellerCount: 2 });
    expect(
      progress?.items.map(({ done, id, notNeeded, todo }) => [id, done, notNeeded, todo])
    ).toEqual([
      ["passport", 1, 0, 1],
      ["visa", 0, 2, 0],
      ["tickets", 1, 0, 1],
      ["insurance", 2, 0, 0],
      ["briefing", 1, 0, 1],
      ["packing", 1, 0, 1],
      ["airport-reporting", 1, 0, 1],
    ]);
  });

  test.each(["sales", "tm", "ops-other", "asha"] as const)(
    "%s can neither read nor change it",
    async (key) => {
      const f = await setup();
      const { revision } = await f.publish();
      const caller = actor(f.t, key);
      const { jobCardId } = f;
      const base = { expectedRevision: revision, jobCardId };
      const calls = [
        caller.query(api.crm.travellerChecklists.editor, { jobCardId }),
        caller.query(api.crm.travellerChecklists.progress, { jobCardId, today: TODAY }),
        caller.query(api.crm.travellerChecklists.grid, {
          jobCardId,
          paginationOpts: FIRST_PAGE,
          today: TODAY,
        }),
        caller.query(api.crm.travellerChecklists.order, { jobCardId, today: TODAY }),
        caller.query(api.crm.travellerChecklists.rows, {
          jobCardId,
          travellerIds: [f.travellerOf.asha],
        }),
        caller.mutation(api.crm.travellerChecklists.saveDraft, { ...base, items: [] }),
        caller.mutation(api.crm.travellerChecklists.publish, { ...base, shown: false }),
        caller.mutation(api.crm.travellerChecklists.setState, {
          itemId: "insurance",
          jobCardId,
          state: "done",
          travellerIds: [f.travellerOf.asha],
        }),
      ];
      const results = await Promise.allSettled(calls);
      expect(results.map(({ status }) => status)).toEqual(calls.map(() => "rejected"));
      expect(await f.editor()).toMatchObject({ revision });
    }
  );

  test("someone in Operations who has only one group of the trip is refused", async () => {
    const f = await setup();
    await f.publish();
    const args = { jobCardId: f.jobCardId, today: TODAY };
    const { asha, ravi } = f.travellerOf;
    const tm = actor(f.t, "tm");
    /** How many travellers each read gives, or why it refuses. */
    const read = () =>
      Promise.all(
        [
          tm
            .query(api.crm.travellerChecklists.grid, { ...args, paginationOpts: FIRST_PAGE })
            .then(({ page }) => page.length),
          tm.query(api.crm.travellerChecklists.progress, args).then((all) => all?.travellerCount),
          tm.query(api.crm.travellerChecklists.order, args).then((all) => all?.travellers.length),
          tm
            .query(api.crm.travellerChecklists.rows, {
              jobCardId: f.jobCardId,
              travellerIds: [asha, ravi],
            })
            .then((all) => all.length),
        ].map((call) => call.catch((error: Error) => error.message))
      );
    const patchTm = (fields: Partial<Doc<"tourManagerAssignments">>) =>
      f.t.run(async (ctx) => {
        const row = await ctx.db.query("tourManagerAssignments").first();
        const staffId = row?.staffId;
        if (row && staffId) {
          await ctx.db.patch("staffUsers", staffId, { roles: ["Operations", "Tour Manager"] });
          await ctx.db.patch("tourManagerAssignments", row._id, fields);
        }
      });
    await patchTm({});
    expect(await read()).toEqual(
      Array.from({ length: 4 }, () => "Job Card not found or not assigned to you")
    );
    await patchTm({ travelBatchId: undefined });
    expect(await read()).toEqual([2, 2, 2, 2]);
  });
});

describe("who is behind", () => {
  const LATE = "2026-11-30";
  const LATER = "2026-12-02";
  /** Four items to tick: late, without a day, due today and due later. */
  const FOUR: ChecklistItem[] = (
    [
      ["late", LATE],
      ["no-day", null],
      ["due-today", TODAY],
      ["later", LATER],
    ] as const
  ).map(([id, dueDate]) => ({ dueDate, id, kind: "traveller", note: null, title: id }));
  const ticket = (dueDate: string | null): ChecklistItem => ({
    dueDate,
    id: "tickets",
    kind: "citius",
    note: null,
    source: "ticket",
    title: "Tickets",
  });

  /** Travellers behind, as every read that counts them says it. */
  async function everyCount(f: Awaited<ReturnType<typeof setup>>, today = TODAY) {
    const args = { jobCardId: f.jobCardId, today };
    const [summary, progress, grid, order] = await Promise.all([
      f.ops.query(api.crm.travellerAppParts.summary, args),
      f.progress(today),
      f.ops.query(api.crm.travellerChecklists.grid, { ...args, paginationOpts: FIRST_PAGE }),
      f.order(today),
    ]);
    // Person by person as well, not only in number.
    expect(Object.fromEntries(grid.page.map((row) => [row.travellerId, row.behind]))).toEqual(
      Object.fromEntries((order ?? []).map((row) => [row.travellerId, row.behind]))
    );
    return [
      summary.checklist.behind,
      progress?.behindCount,
      grid.page.filter(({ behind }) => behind > 0).length,
      order?.filter(({ behind }) => behind > 0).length,
    ];
  }

  test("only on an item whose day has passed or that has none, the same in every read", async () => {
    const f = await setup();
    await f.publish(FOUR);
    const { asha, ravi } = f.travellerOf;
    expect(await everyCount(f)).toEqual([2, 2, 2, 2]);
    expect((await f.order())?.map(({ behind }) => behind)).toEqual([2, 2]);

    await f.setState("late", "done", [asha]);
    expect(await everyCount(f)).toEqual([2, 2, 2, 2]);
    // "Not needed" is not owed either.
    await f.setState("no-day", "not_needed", [asha]);
    expect(await everyCount(f)).toEqual([1, 1, 1, 1]);
    await f.setState("late", "done", [ravi]);
    await f.setState("no-day", "done", [ravi]);
    // Two items are still to do for both, and nobody is behind.
    expect(await everyCount(f)).toEqual([0, 0, 0, 0]);
    expect((await f.progress())?.items.map(({ todo }) => todo)).toEqual([0, 0, 2, 2]);

    // The next day the item due today is late.
    expect(await everyCount(f, LATER)).toEqual([2, 2, 2, 2]);
    await f.setState("due-today", "done", [asha]);
    expect(await everyCount(f, LATER)).toEqual([1, 1, 1, 1]);
    expect(await everyCount(f, "2026-12-03")).toEqual([2, 2, 2, 2]);
  });

  test("documents by the same rule", async () => {
    const f = await setup();
    await f.patchTraveller(f.travellerOf.asha, { ticketStatus: "Issued" });
    for (const [dueDate, behind] of [
      [LATE, 1],
      [null, 1],
      [TODAY, 0],
      [LATER, 0],
    ] as const) {
      await f.publish([ticket(dueDate)]);
      expect(await everyCount(f)).toEqual([behind, behind, behind, behind]);
    }
  });

  test("the order has those behind on most first, then by name, with their group", async () => {
    const f = await setup();
    expect(await f.wholeOrder()).toBeNull();
    await f.publish(FOUR);
    const { asha, ravi } = f.travellerOf;
    const [zoya, bela] = await Promise.all([
      f.addTraveller({ fullName: "Zoya", travelBatchCode: "", travelBatchId: undefined }),
      f.addTraveller({ fullName: "Bela", travelBatchCode: "JC-DAY-01-A" }),
      f.addTraveller({ cancellation: true, fullName: "Cancelled" }),
      f.addTraveller({ fullName: "Dropped", lastMinuteDrop: true }),
    ]);
    await f.setState("late", "done", [asha, bela]);
    await f.setState("no-day", "done", [asha]);
    const { items, travellers: order } = (await f.wholeOrder()) ?? {};
    expect(items).toEqual((await f.progress())?.items);
    expect(order?.map(({ behind, travellerId }) => [travellerId, behind])).toEqual([
      [ravi, 2],
      [zoya, 2],
      [bela, 1],
      [asha, 0],
    ]);
    expect(order?.[1]?.groupCode).toBeNull();
    expect(order?.[2]?.groupCode).toBe("JC-DAY-01-A");
    // Ids, groups and numbers: no names.
    expect(JSON.stringify(await f.wholeOrder())).not.toMatch(/zoya|bela|ravi|asha/i);
  });

  test("a day that is not on the calendar is refused", async () => {
    const f = await setup();
    await f.publish(FOUR);
    const args = { jobCardId: f.jobCardId, today: "2026-02-30" };
    const calls = [
      f.ops.query(api.crm.travellerChecklists.order, args),
      f.ops.query(api.crm.travellerChecklists.progress, args),
      f.ops.query(api.crm.travellerChecklists.grid, { ...args, paginationOpts: FIRST_PAGE }),
    ];
    await Promise.all(
      calls.map((call) => expect(call).rejects.toThrow("A valid reference date is required"))
    );
  });
});

describe("the rows on screen", () => {
  test("are the grid's own, in the order asked, each once", async () => {
    const f = await setup();
    const { asha, ravi } = f.travellerOf;
    expect(await f.rows([asha])).toEqual([]);
    await f.publish();
    await f.tick("packing");
    const { page } = await f.grid();
    const byId = new Map(page.map(({ behind: _behind, ...row }) => [row.travellerId, row]));
    expect(await f.rows([ravi, asha, ravi])).toEqual([byId.get(ravi), byId.get(asha)]);
    expect(await f.rows([])).toEqual([]);
  });

  test("leave out another trip's travellers and anyone no longer going, without a word", async () => {
    const f = await setup();
    await f.publish();
    const { asha } = f.travellerOf;
    const other = await f.t.run(async (ctx) => {
      const { _creationTime, _id, ...job } = (await ctx.db.get("jobCards", f.jobCardId)) ?? {};
      // SAFETY: A copy of the seeded row, without its system fields.
      return await ctx.db.insert("jobCards", { ...job, jobCode: "JC-OTHER" } as never);
    });
    const left = await Promise.all([
      f.addTraveller({ fullName: "On another trip", jobCardId: other }),
      f.addTraveller({ cancellation: true, fullName: "Cancelled" }),
      f.addTraveller({ fullName: "Dropped", lastMinuteDrop: true }),
      f.addTraveller({ fullName: "Deleted" }),
    ]);
    await f.t.run((ctx) => ctx.db.delete("travellers", left[3]));
    expect((await f.rows([...left, asha])).map(({ travellerId }) => travellerId)).toEqual([asha]);
  });

  test("100 at a time, and 101 are refused", async () => {
    const f = await setup();
    await f.publish();
    const { asha } = f.travellerOf;
    const more = await Promise.all(
      Array.from({ length: 100 }, (_, index) => f.addTraveller({ fullName: `Guest ${index}` }))
    );
    expect(await f.rows(more)).toHaveLength(100);
    // The same person twice is one row.
    expect(await f.rows([...more, more[0]])).toHaveLength(100);
    await expect(f.rows([...more, asha])).rejects.toThrow("up to 100 travellers at a time");
  });
});

describe("size and clean-up", () => {
  test("2,000 travellers with a full list are counted and paged within one query's limits", async () => {
    const f = await setup();
    const items = Array.from({ length: 12 }, (_, index) => ({
      dueDate: null,
      id: `item-${index}`,
      kind: "traveller" as const,
      note: null,
      title: `Item ${index}`,
    }));
    await f.publish(items);
    const travellerIds: Id<"travellers">[] = [];
    for (let start = 2; start < 2000; start += 999) {
      const added = await f.t.run(async (ctx) => {
        const asha = await ctx.db.get("travellers", f.travellerOf.asha);
        if (!asha) {
          throw new Error("The fixture has no Asha");
        }
        const { _creationTime, _id, ...row } = asha;
        return await Promise.all(
          Array.from({ length: 999 }, (_, index) =>
            ctx.db.insert("travellers", { ...row, fullName: `Traveller ${start + index}` })
          )
        );
      });
      travellerIds.push(...added);
    }
    for (const item of items) {
      await f.t.run(async (ctx) => {
        await Promise.all(
          travellerIds.map((travellerId) =>
            ctx.db.insert("travellerChecklistStates", {
              itemId: item.id,
              jobCardId: f.jobCardId,
              setBy: "traveller",
              state: "done",
              travellerId,
              updatedAt: NOW,
            })
          )
        );
      });
    }
    const progress = await f.progress();
    expect(progress).toMatchObject({ behindCount: 2, travellerCount: 2000 });
    expect(progress?.items.every(({ done, todo }) => done === 1998 && todo === 2)).toBe(true);
    const order = await f.order();
    expect(order).toHaveLength(2000);
    expect(order?.slice(0, 3).map(({ behind }) => behind)).toEqual([12, 12, 0]);
    const page = await f.ops.query(api.crm.travellerChecklists.grid, {
      jobCardId: f.jobCardId,
      paginationOpts: { cursor: null, numItems: 5000 },
      today: TODAY,
    });
    expect(page.page).toHaveLength(100);
    expect(page.isDone).toBe(false);

    await expect(f.setState("item-0", "not_needed", travellerIds.slice(0, 501))).rejects.toThrow(
      "up to 500 travellers at a time"
    );
    expect(await f.setState("item-0", "not_needed", travellerIds.slice(0, 500))).toEqual({
      changed: 500,
    });

    await f.addTraveller({ fullName: "One too many" });
    await expect(f.progress()).rejects.toThrow("up to 2000 travellers");
    await expect(f.order()).rejects.toThrow("up to 2000 travellers");
    // The rows on screen do not depend on the size of the trip.
    expect(await f.rows(travellerIds.slice(0, 50))).toHaveLength(50);
  }, 120_000);

  test("deleting a traveller deletes their ticks and leaves the others'", async () => {
    const f = await setup();
    await f.publish();
    await f.setState("insurance", "done", [f.travellerOf.asha, f.travellerOf.ravi]);
    await f.ops.mutation(api.crm.travellers.remove, { travellerId: f.travellerOf.asha });
    await f.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect((await f.storedRows()).map((row) => row.travellerId)).toEqual([f.travellerOf.ravi]);
  });

  test("deleting the Job Card deletes the list and every tick", async () => {
    const f = await setup();
    await f.publish();
    await f.setState("insurance", "done", [f.travellerOf.asha, f.travellerOf.ravi]);
    await f.ops.mutation(api.crm.jobCards.remove, { jobCardId: f.jobCardId });
    await f.t.finishAllScheduledFunctions(() => vi.runAllTimers());
    expect(await f.storedRows()).toEqual([]);
    expect(await f.t.run((ctx) => ctx.db.query("travellerChecklists").collect())).toEqual([]);
  });
});
