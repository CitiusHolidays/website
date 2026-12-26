import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { actor, harness, NOW, STAFF, seed, tripAs } from "./appTrip.fixture";

// The photo and the destination page staff choose are what a trip shows in the phone apps.

type Owner = Parameters<typeof photoArgs>[0];
function photoArgs(owner: {
  destinationGuideId?: Id<"destinationGuides">;
  jobCardId?: Id<"jobCards">;
  travelBatchId?: Id<"travelBatches">;
}) {
  return owner;
}

async function setup() {
  const t = harness();
  const ids = await seed(t);
  const { jobCardId } = ids;
  const ops = actor(t, "ops-head");
  // What the upload action stores once the picture is read; the picture itself is tested by eye.
  const addPhoto = async (owner: Owner, letter: string, as: keyof typeof STAFF = "ops-head") => {
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob([`photo ${letter}`])));
    return await actor(t, as).mutation(internal.crm.tripPhotos.replace, {
      ...owner,
      height: 1400,
      placeholder: "hash",
      publicId: letter.repeat(32),
      storageId,
      width: 1000,
    });
  };
  const coverFor = async (key: "asha" | "ravi") =>
    (await tripAs(t, key, ids.tripOf[key]))?.trip.cover;
  const connectCover = async () =>
    (
      await actor(t, "tm").query(api.crm.jobCards.getCommandCenter, {
        jobCardId,
        surface: "connect",
      })
    ).destinationCover;
  const files = () => t.run((ctx) => ctx.db.system.query("_storage").collect());
  return { ...ids, addPhoto, connectCover, coverFor, files, ops, t };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a trip's photo", () => {
  test("The batch's comes first, then the Job Card's, then the website's own", async () => {
    const f = await setup();
    const websites = { path: "/images/destinations/kashmir.webp" };
    expect(await f.coverFor("asha")).toMatchObject(websites);
    await f.addPhoto({ jobCardId: f.jobCardId }, "a");
    const trips = {
      focus: { x: 0.5, y: 0.5 },
      height: 1400,
      path: `/trip-photo/${"a".repeat(32)}.webp`,
      placeholder: "hash",
      width: 1000,
    };
    expect(await f.coverFor("asha")).toEqual(trips);
    await f.addPhoto({ jobCardId: f.jobCardId, travelBatchId: f.batchA }, "b");
    expect(await f.coverFor("asha")).toMatchObject({ path: `/trip-photo/${"b".repeat(32)}.webp` });
    expect(await f.coverFor("ravi")).toEqual(trips);
    // The tour manager of B01 sees what their travellers see.
    expect(await f.connectCover()).toMatchObject({ path: `/trip-photo/${"b".repeat(32)}.webp` });
    expect(
      await f.ops.query(api.crm.tripPhotos.listForJob, { jobCardId: f.jobCardId })
    ).toMatchObject({
      batches: [
        { groupCode: "B01", photo: {} },
        { groupCode: "B02", photo: null },
      ],
      trip: trips,
    });

    await f.ops.mutation(api.crm.tripPhotos.remove, { jobCardId: f.jobCardId });
    expect(await f.coverFor("ravi")).toMatchObject(websites);
  });

  test("Replacing or removing a photo leaves no file behind, and its old address is dead", async () => {
    const f = await setup();
    const owner = { jobCardId: f.jobCardId };
    await f.addPhoto(owner, "a");
    const served = await f.t.fetch(`/trip-photo?id=${"a".repeat(32)}`);
    expect(served.status).toBe(200);
    expect(await served.text()).toBe("photo a");
    await f.addPhoto(owner, "b");
    expect(await f.files()).toHaveLength(1);
    expect((await f.t.fetch(`/trip-photo?id=${"a".repeat(32)}`)).status).toBe(404);
    expect((await f.t.fetch("/trip-photo?id=anything")).status).toBe(404);
    await f.ops.mutation(api.crm.tripPhotos.remove, owner);
    expect(await f.files()).toHaveLength(0);
  });

  test("The point to keep in view is saved, and only inside the photo", async () => {
    const f = await setup();
    const owner = { jobCardId: f.jobCardId };
    await f.addPhoto(owner, "a");
    await f.ops.mutation(api.crm.tripPhotos.setFocus, { ...owner, focus: { x: 0.2, y: 0.9 } });
    expect((await f.coverFor("asha"))?.focus).toEqual({ x: 0.2, y: 0.9 });
    await expect(
      f.ops.mutation(api.crm.tripPhotos.setFocus, { ...owner, focus: { x: 1.2, y: 0 } })
    ).rejects.toThrow("inside the photo");
  });

  test("A point is not saved over someone else's, nor on another photo", async () => {
    const f = await setup();
    const owner = { jobCardId: f.jobCardId };
    const move = (focus: { x: number; y: number }, seen?: { focus: typeof focus; path: string }) =>
      f.ops.mutation(api.crm.tripPhotos.setFocus, { ...owner, focus, seen });
    const now = async () => {
      const { trip } = await f.ops.query(api.crm.tripPhotos.listForJob, owner);
      if (!trip) {
        throw new Error("The trip has no photo");
      }
      return { focus: trip.focus, path: trip.path };
    };
    const theirs = { x: 0.2, y: 0.9 };
    await f.addPhoto(owner, "a");
    const first = await now();
    await move(theirs, first);
    await expect(move({ x: 0.7, y: 0.7 }, first)).rejects.toThrow("Someone else moved this point");
    expect(await now()).toEqual({ ...first, focus: theirs });

    const moved = await now();
    await f.addPhoto(owner, "b");
    await expect(move({ x: 0.7, y: 0.7 }, moved)).rejects.toThrow(
      "Someone else chose another photo"
    );
    expect((await now()).focus).toEqual({ x: 0.5, y: 0.5 });
    await move(theirs);
    expect((await now()).focus).toEqual(theirs);
  });

  test("Only Operations change it, and only for a trip and batch that belong together", async () => {
    const f = await setup();
    await expect(f.addPhoto({ jobCardId: f.jobCardId }, "a", "tm")).rejects.toThrow();
    await expect(f.addPhoto({ jobCardId: f.jobCardId }, "a", "sales")).rejects.toThrow();
    await expect(f.addPhoto({}, "a")).rejects.toThrow("Job Card not found");
    const lonelyBatch = await f.t.run(async (ctx) => {
      const id = f.batchA;
      await ctx.db.delete("travelBatches", id);
      return id;
    });
    await expect(
      f.addPhoto({ jobCardId: f.jobCardId, travelBatchId: lonelyBatch }, "a")
    ).rejects.toThrow("Travel Batch");
  });
});

describe("destination information", () => {
  const content = {
    intro: "Valleys and lakes.",
    matches: ["srinagar"],
    sections: [
      { body: "Cash works best.", kind: "money" as const, title: "Money" },
      {
        body: "",
        kind: "emergencyNumbers" as const,
        rows: [{ label: "Police", value: "112" }],
        title: "Emergency numbers",
      },
    ],
    title: "Kashmir",
  };

  test("One entry serves every trip that names it, once published, with the trip's own note", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const infoFor = async () => (await tripAs(f.t, "asha", f.tripOf.asha))?.destinationInfo;
    const saved = await f.ops.mutation(api.crm.destinationGuides.saveDraft, {
      content,
      expectedRevision: 0,
    });
    const suggestion = await f.ops.query(api.crm.destinationGuides.forTrip, { jobCardId });
    expect(suggestion).toMatchObject({ chosenId: null, suggestedId: saved.id });
    const choose = (guideId: string | null, note = "") =>
      f.ops.mutation(api.crm.destinationGuides.setForTrip, { guideId, jobCardId, note });
    await choose(saved.id, " Snow is likely. ");
    expect(await infoFor()).toBeUndefined();

    vi.setSystemTime(NOW + 60_000);
    const published = await f.ops.mutation(api.crm.destinationGuides.publish, {
      expectedRevision: saved.revision,
      guideId: saved.id,
      shown: true,
    });
    const { matches: _matches, ...shown } = content;
    expect(await infoFor()).toEqual({
      ...shown,
      tripNote: "Snow is likely.",
      updatedAt: NOW + 60_000,
    });

    // A later draft waits for its own publish, and an old copy cannot overwrite it.
    const edit = (expectedRevision: number) =>
      f.ops.mutation(api.crm.destinationGuides.saveDraft, {
        content: { ...content, intro: "Changed" },
        expectedRevision,
        guideId: saved.id,
      });
    await edit(published.revision);
    expect((await infoFor())?.intro).toBe("Valleys and lakes.");
    await expect(edit(published.revision)).rejects.toThrow("Someone else changed");
    expect(await f.ops.query(api.crm.destinationGuides.list, {})).toMatchObject([
      { hasUnpublishedChanges: true, tripCount: 1 },
    ]);

    // Its photo stands in for a trip without one of its own.
    await f.addPhoto({ destinationGuideId: saved.id }, "c");
    expect((await f.coverFor("asha"))?.path).toContain("c".repeat(32));

    await expect(
      f.ops.mutation(api.crm.destinationGuides.remove, { guideId: saved.id })
    ).rejects.toThrow("JC-DAY-01 uses this destination");
    await choose(null);
    expect(await infoFor()).toBeUndefined();
    await f.ops.mutation(api.crm.destinationGuides.remove, { guideId: saved.id });
    expect(await f.files()).toHaveLength(0);
  });

  test("A trip's page and note are not saved over someone else's", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const { id } = await f.ops.mutation(api.crm.destinationGuides.saveDraft, {
      content,
      expectedRevision: 0,
    });
    interface Choice {
      guideId: string | null;
      note: string;
    }
    const set = (choice: Choice, seen?: Choice) =>
      f.ops.mutation(api.crm.destinationGuides.setForTrip, { ...choice, jobCardId, seen });
    const now = async () => {
      const { chosenId, note } = await f.ops.query(api.crm.destinationGuides.forTrip, {
        jobCardId,
      });
      return { guideId: chosenId, note };
    };
    const empty = { guideId: null, note: "" };
    const theirs = { guideId: null, note: "Bring cash" };
    await set(theirs, empty);
    await expect(set({ guideId: null, note: "Snow is likely" }, empty)).rejects.toThrow(
      "Someone else changed this note"
    );
    expect(await now()).toEqual(theirs);

    await set({ ...theirs, guideId: id }, theirs);
    await expect(set({ guideId: null, note: "Snow is likely" }, theirs)).rejects.toThrow(
      "Someone else chose another destination page"
    );
    expect(await now()).toEqual({ guideId: id, note: "Bring cash" });
    await set(empty);
    expect(await now()).toEqual(empty);
  });

  test("Its photo comes with the words while it is published, whatever photo the trip shows", async () => {
    const f = await setup();
    const { jobCardId } = f;
    const guides = api.crm.destinationGuides;
    const read = async () => {
      const trip = await tripAs(f.t, "asha", f.tripOf.asha);
      return { cover: trip?.trip.cover, info: trip?.destinationInfo };
    };
    const saved = await f.ops.mutation(guides.saveDraft, { content, expectedRevision: 0 });
    await f.ops.mutation(guides.setForTrip, { guideId: saved.id, jobCardId, note: "" });
    const websites = (await read()).cover;
    expect(websites?.path).toBe("/images/destinations/kashmir.webp");

    /** Publishes the page or takes it back, and gives what the traveller reads after it. */
    const publish = async (expectedRevision: number, shown: boolean) => {
      const { revision } = await f.ops.mutation(guides.publish, {
        expectedRevision,
        guideId: saved.id,
        shown,
      });
      return { ...(await read()), revision };
    };
    vi.setSystemTime(NOW + 60_000);
    const without = await publish(saved.revision, true);
    expect(without.info).toMatchObject({ title: "Kashmir" });
    expect(without.info).not.toHaveProperty("photo");
    expect(without.cover).toEqual(websites);

    await f.addPhoto({ destinationGuideId: saved.id }, "c");
    const pages = {
      focus: { x: 0.5, y: 0.5 },
      height: 1400,
      path: `/trip-photo/${"c".repeat(32)}.webp`,
      placeholder: "hash",
      width: 1000,
    };
    const { matches: _matches, ...words } = content;
    const info = { ...words, photo: pages, tripNote: null, updatedAt: NOW + 60_000 };
    expect(await read()).toEqual({ cover: pages, info });

    // A trip with a photo of its own keeps it, and the page still brings its own.
    await f.addPhoto({ jobCardId }, "a");
    const own = await read();
    expect(own.cover?.path).toBe(`/trip-photo/${"a".repeat(32)}.webp`);
    expect(own.info).toEqual(info);

    await f.ops.mutation(api.crm.tripPhotos.remove, { jobCardId });
    expect(await publish(without.revision, false)).toMatchObject({
      cover: websites,
      info: undefined,
    });
  });

  describe("trips without a page", () => {
    const missing = (
      f: Awaited<ReturnType<typeof setup>>,
      as: keyof typeof STAFF = "ops-head",
      referenceDate = "2026-12-01"
    ) => actor(f.t, as).query(api.crm.destinationGuides.tripsWithoutPage, { referenceDate });

    /** Another Job Card like the fixture's, with what differs. */
    const addTrip = (
      f: Awaited<ReturnType<typeof setup>>,
      jobCode: string,
      details: Partial<Doc<"jobCards">> = {}
    ) =>
      f.t.run(async (ctx) => {
        const job = await ctx.db.get("jobCards", f.jobCardId);
        if (!job) {
          throw new Error("The fixture has no Job Card");
        }
        const { _creationTime, _id, ...row } = job;
        return await ctx.db.insert("jobCards", { ...row, jobCode, ...details });
      });

    test("Are the open, upcoming ones that name none, the next to leave first", async () => {
      const f = await setup();
      const guide = await f.ops.mutation(api.crm.destinationGuides.saveDraft, {
        content,
        expectedRevision: 0,
      });
      await addTrip(f, "JC-TODAY", { destination: " Almaty ", travelStartDate: "2026-12-01" });
      await addTrip(f, "JC-NO-WORDS", { destination: undefined, travelStartDate: "2027-01-11" });
      await addTrip(f, "JC-GONE", { travelStartDate: "2026-11-30" });
      await addTrip(f, "JC-CLOSED", { status: "Closed" });
      await addTrip(f, "JC-NO-DATE", { travelStartDate: undefined });
      await addTrip(f, "JC-UNREADABLE", { travelStartDate: "TBD" });
      await addTrip(f, "JC-HAS-PAGE", { destinationGuideId: guide.id });

      const { more, trips } = await missing(f);
      expect(more).toBe(false);
      expect(trips.map((trip) => [trip.jobCode, trip.destination, trip.travelStartDate])).toEqual([
        ["JC-TODAY", "Almaty", "2026-12-01"],
        ["JC-DAY-01", "Srinagar", "2026-12-09"],
        ["JC-NO-WORDS", "", "2027-01-11"],
      ]);

      await f.ops.mutation(api.crm.destinationGuides.setForTrip, {
        guideId: guide.id,
        jobCardId: f.jobCardId,
        note: "",
      });
      expect((await missing(f)).trips.map((trip) => trip.jobCode)).toEqual([
        "JC-TODAY",
        "JC-NO-WORDS",
      ]);
    });

    test("Leave out Job Cards the caller cannot see, and are for Operations only", async () => {
      const f = await setup();
      expect(await missing(f, "ops-other")).toEqual({ more: false, trips: [] });
      const operationsOwnerId = await f.t.run(async (ctx) => {
        const staff = await ctx.db.query("staffUsers").collect();
        return staff.find(({ name }) => name === STAFF["ops-other"].name)?._id;
      });
      await addTrip(f, "JC-THEIRS", { operationsOwnerId });
      expect((await missing(f, "ops-other")).trips.map((trip) => trip.jobCode)).toEqual([
        "JC-THEIRS",
      ]);
      expect((await missing(f)).trips).toHaveLength(2);
      await expect(missing(f, "sales")).rejects.toThrow("FORBIDDEN");
      await expect(missing(f, "tm")).rejects.toThrow("FORBIDDEN");
      await expect(missing(f, "ops-head", "today")).rejects.toThrow("valid reference date");
    });

    test("Say there are more when there are too many to count", async () => {
      const f = await setup();
      await Promise.all(Array.from({ length: 299 }, (_, index) => addTrip(f, `JC-MANY-${index}`)));
      const all = await missing(f);
      expect([all.more, all.trips.length]).toEqual([false, 300]);
      await addTrip(f, "JC-ONE-MORE");
      const first = await missing(f);
      expect([first.more, first.trips.length]).toEqual([true, 300]);
    });
  });

  describe("one page", () => {
    type Setup = Awaited<ReturnType<typeof setup>>;
    const guides = api.crm.destinationGuides;
    const read = (f: Setup, guideId: string, as: keyof typeof STAFF = "ops-head") =>
      actor(f.t, as).query(guides.get, { guideId });
    const forTrip = (f: Setup) => f.ops.query(guides.forTrip, { jobCardId: f.jobCardId });
    const addPage = (f: Setup) =>
      f.ops.mutation(guides.saveDraft, { content, expectedRevision: 0 });
    const choose = (f: Setup, guideId: string | null) =>
      f.ops.mutation(guides.setForTrip, { guideId, jobCardId: f.jobCardId, note: "" });
    const publish = (f: Setup, guideId: string, expectedRevision: number, shown = true) =>
      f.ops.mutation(guides.publish, { expectedRevision, guideId, shown });

    test("Gives what travellers read beside the draft, to its own address and to the trip", async () => {
      const f = await setup();
      const { id, revision } = await addPage(f);
      expect((await forTrip(f)).page).toBeNull();
      await choose(f, id);
      expect((await forTrip(f)).page).toEqual({ photo: null, published: null, tripCount: 1 });
      expect(await read(f, id)).toMatchObject({ published: null, publishedAt: null });

      const shown = await publish(f, id, revision);
      const draft = { ...content, intro: "Not for travellers yet." };
      const edited = await f.ops.mutation(guides.saveDraft, {
        content: draft,
        expectedRevision: shown.revision,
        guideId: id,
      });
      await f.addPhoto({ destinationGuideId: id }, "c");
      const [page, trip, [listed]] = await Promise.all([
        read(f, id),
        forTrip(f),
        f.ops.query(guides.list, {}),
      ]);
      expect(page).toEqual({
        ...listed,
        draft,
        hasUnpublishedChanges: true,
        published: content,
        trips: [
          { clientName: "Synthetic Dealers Meet", jobCardId: f.jobCardId, jobCode: "JC-DAY-01" },
        ],
      });
      expect(trip.page).toEqual({ photo: page?.photo, published: content, tripCount: 1 });
      expect(page?.photo?.path).toContain("c".repeat(32));
      const info = (await tripAs(f.t, "asha", f.tripOf.asha))?.destinationInfo;
      const { matches: _matches, ...words } = content;
      expect(info).toMatchObject(words);

      await publish(f, id, edited.revision, false);
      expect((await read(f, id))?.published).toBeNull();
      expect((await forTrip(f)).page?.published).toBeNull();
    });

    test("Counts a trip the caller cannot see, and does not name it", async () => {
      const f = await setup();
      const { id } = await addPage(f);
      await choose(f, id);
      expect(await read(f, id, "ops-other")).toMatchObject({ tripCount: 1, trips: [] });
      expect((await read(f, id))?.trips.map(({ jobCode }) => jobCode)).toEqual(["JC-DAY-01"]);
    });

    test("Names the trip that keeps it from being removed only to someone who sees that trip", async () => {
      const f = await setup();
      const { id } = await addPage(f);
      await choose(f, id);
      const remove = (as: "ops-head" | "ops-other") =>
        actor(f.t, as).mutation(guides.remove, { guideId: id });
      await expect(remove("ops-head")).rejects.toThrow("JC-DAY-01 uses this destination");
      await expect(remove("ops-other")).rejects.toThrow(
        /^(?!.*JC-DAY-01).*Another trip uses this destination/
      );
    });

    test("Says there are more trips than it counted", async () => {
      const f = await setup();
      const { id } = await addPage(f);
      const addTrips = (count: number) =>
        f.t.run((ctx) =>
          Promise.all(
            Array.from({ length: count }, (_, index) =>
              ctx.db.insert("jobCards", {
                clientName: "Synthetic",
                confirmedPax: 1,
                createdAt: NOW,
                createdBy: "synthetic",
                destinationGuideId: id,
                jobCode: `JC-MANY-${index}`,
                status: "Open",
                updatedAt: NOW,
              })
            )
          )
        );
      await addTrips(100);
      expect(await read(f, id)).toMatchObject({ tripCount: 100 });
      expect(await read(f, id)).not.toHaveProperty("moreTrips");
      await addTrips(1);
      const many = { moreTrips: true, tripCount: 101 };
      expect(await read(f, id)).toMatchObject(many);
      expect(await f.ops.query(guides.list, {})).toMatchObject([many]);
      await choose(f, id);
      expect((await forTrip(f)).page).toMatchObject(many);
    });

    test("Is null once removed and for an address that is none, and for Operations only", async () => {
      const f = await setup();
      const { id } = await addPage(f);
      await expect(read(f, id, "sales")).rejects.toThrow("FORBIDDEN");
      await expect(read(f, id, "tm")).rejects.toThrow("FORBIDDEN");
      await f.ops.mutation(guides.remove, { guideId: id });
      expect(await read(f, id)).toBeNull();
      expect(await read(f, "nonsense")).toBeNull();
      expect(await read(f, f.jobCardId)).toBeNull();
    });
  });

  test("Only Operations read or write the library, and a name is used once", async () => {
    const f = await setup();
    const save = (as: keyof typeof STAFF) =>
      actor(f.t, as).mutation(api.crm.destinationGuides.saveDraft, {
        content,
        expectedRevision: 0,
      });
    await expect(save("sales")).rejects.toThrow();
    await expect(actor(f.t, "tm").query(api.crm.destinationGuides.list, {})).rejects.toThrow();
    await save("ops-head");
    await expect(save("ops-head")).rejects.toThrow("already in the library");
  });
});
