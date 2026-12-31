import { afterEach, describe, expect, test } from "vitest";
import {
  endHarness,
  passportPage,
  person,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** Guards that hold and that no test noticed when they were taken out. Made-up people only. */
afterEach(endHarness);

type Made = Doc<"travellers">;
const stamps = () => ({ createdAt: Date.now(), updatedAt: Date.now() });

/** What can hang on somebody the CRM made from a passport, without touching their own row. */
const HANGING = {
  "a child they are guardian of": async (ctx, { _creationTime, _id, ...row }) => {
    await ctx.db.insert("travellers", {
      ...row,
      firstGuardianTravellerId: _id,
      fullName: "Child Made",
      isMinor: true,
    });
  },
  "a room staff gave them": async (ctx, { _id, jobCardId }) => {
    await ctx.db.insert("roomingListEntries", {
      ...stamps(),
      createdBy: "staff",
      jobCardId,
      placedBy: "staff",
      roomNumber: "Room 1",
      roomType: "Twin",
      travellerId: _id,
    });
  },
  "a ticket": async (ctx, { _id, jobCardId }) => {
    // SAFETY: a ticket needs more fields than this test looks at; the schema still checks the row.
    await ctx.db.insert("tickets", {
      ...stamps(),
      createdBy: "staff",
      jobCardId,
      paymentType: "Company Paid",
      ticketStatus: "Issued",
      travellerId: _id,
    } as never);
  },
  "an invite to the app": async (ctx, { _id, jobCardId }) => {
    const staff = await ctx.db.query("staffUsers").first();
    if (staff) {
      await ctx.db.insert("customerTripInvites", {
        ...stamps(),
        channel: "link",
        createdByName: staff.name,
        createdByStaffId: staff._id,
        expiresAt: Date.now() + 1000,
        jobCardId,
        status: "pending",
        tokenHash: "made-up",
        travellerId: _id,
      });
    }
  },
  "their visa on its way": async (ctx, { _id }) => {
    const visa = await ctx.db
      .query("visaRecords")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", _id))
      .unique();
    if (visa) {
      await ctx.db.patch("visaRecords", visa._id, {
        status: "Submitted",
        updatedAt: visa.createdAt + 1,
      });
    }
  },
} satisfies Record<string, (ctx: MutationCtx, made: Made) => Promise<void>>;

async function made(h: TripHarness) {
  const trip = await h.jobCard();
  await h.drop(trip, [passportPage(person(1))]);
  const [[traveller], [file]] = [await h.all("travellers"), await h.all("tripPassportFiles")];
  return { file, traveller, trip };
}

describe("undo of a passport that made a person keeps them, with", () => {
  for (const [what, add] of Object.entries(HANGING)) {
    test(what, async () => {
      const h = await tripHarness();
      const { file, traveller } = await made(h);
      await h.t.run((ctx) => add(ctx, traveller));
      const answer = await h.undo(file._id);
      expect(answer).toEqual({ travellerKept: true });
      expect((await h.all("travellers")).map(({ _id }) => _id)).toContain(traveller._id);
    });
  }
});

test("undo of one picture keeps a person who has another picture of the same passport", async () => {
  const h = await tripHarness();
  const { file, traveller, trip } = await made(h);
  await h.drop(trip, [`${passportPage(person(1))}\n`]);
  expect(await h.all("tripPassportFiles")).toHaveLength(2);
  expect(await h.undo(file._id)).toEqual({ travellerKept: true });
  expect((await h.all("travellers")).map(({ _id }) => _id)).toEqual([traveller._id]);
});

test("undo leaves a gender staff changed after the passport filled it in", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const { given, surname } = person(1);
  const travellerId = await h.traveller(trip, { fullName: `${given} ${surname}` });
  await h.drop(trip, [passportPage(person(1))]);
  const [file] = await h.all("tripPassportFiles");
  expect(file.outcome).toBe("completed");
  await h.as("operations").mutation(api.crm.travellers.update, { gender: "Other", travellerId });
  await h.undo(file._id);
  expect((await h.all("travellers"))[0].gender).toBe("Other");
});

describe("two people at one waiting passport", () => {
  const answer = (h: TripHarness, fileId: string, revision: number, travellerId: string) =>
    h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
      fields: { number: "Z1234567" },
      fileId,
      givenNames: "Typed",
      revision,
      surname: "Person",
      target: { kind: "existing", travellerId },
    });

  test("settling from an old screen is refused", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const listed = await h.traveller(trip);
    await h.drop(trip, [smudgedPage(person(2))]);
    const [old] = await h.waiting(trip);
    await h.markNotPassport(old.id, "ops-head");
    await h.undo(old.id, "ops-head");
    await expect(answer(h, old.id, old.revision, listed)).rejects.toThrow("changed while you were");
    expect(await h.all("passportDetails")).toEqual([]);
  });

  test("it never goes to somebody of another trip", async () => {
    const h = await tripHarness();
    const [trip, other] = await Promise.all([h.jobCard(), h.jobCard()]);
    await h.drop(trip, [smudgedPage(person(2))]);
    const [stranger, [file]] = await Promise.all([h.traveller(other), h.waiting(trip)]);
    await expect(answer(h, file.id, file.revision, stranger)).rejects.toThrow("of this trip");
    expect(await h.all("passportDetails")).toEqual([]);
  });
});

test("a passport somebody has is not read again from an old screen", async () => {
  const h = await tripHarness();
  const { file, traveller } = await made(h);
  await expect(
    h.as("operations").mutation(api.crm.tripPassports.tryAgain, { fileId: file._id })
  ).rejects.toThrow("changed while you were");
  expect((await h.all("tripPassportFiles"))[0]).toMatchObject({
    status: "done",
    travellerId: traveller._id,
  });
});

test("not a passport, taken back and said again: the first timer deletes nothing early", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, [smudgedPage(person(2))]);
  const [{ id: fileId }] = await h.waiting(trip);
  const press = (what: "markNotPassport" | "undo") => h[what](fileId);
  await press("markNotPassport");
  const [first] = await h.all("tripPassportFiles");
  await press("undo");
  await press("markNotPassport");
  await h.t.mutation(internal.crm.tripPassportCleanup.clearDismissed, {
    fileId,
    revision: first.revision,
  });
  expect((await h.all("tripPassportFiles"))[0].storageId).toBeDefined();
});

test("deleting somebody without a number leaves the waiting files that have none either", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const travellerId = await h.traveller(trip, { fullName: "No Number" });
  await h.drop(trip, ["a page that is no passport"]);
  const [file] = await h.waiting(trip);
  await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
    fields: { dateOfBirth: "1980-01-02" },
    fileId: file.id,
    givenNames: "No",
    revision: file.revision,
    surname: "Number",
    target: { kind: "existing", travellerId },
  });
  await h.drop(trip, ["another page that is no passport"]);
  await h.as("operations").mutation(api.crm.travellers.remove, { travellerId });
  await h.settle();
  expect(await h.waiting(trip)).toHaveLength(1);
});

test("a file that is on the list to be deleted is not taken in again", async () => {
  const h = await tripHarness();
  const { trip } = await made(h);
  const folder = await h.t.run((ctx) =>
    ctx.db
      .query("tripPassportFolders")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", trip))
      .first()
  );
  await h.t.run((ctx) =>
    ctx.db.insert("tripPassportDriveDeletions", {
      accountEmail: "crm-drive@citius.example",
      attempts: 1,
      createdAt: Date.now(),
      driveFileId: "going",
      exhausted: true,
      kind: "file",
      nextAttemptAt: Date.now(),
    })
  );
  if (folder) {
    await h.t.mutation(internal.crm.tripPassportFolders.recordListing, {
      files: [{ id: "going", mimeType: "image/jpeg", size: 10 }],
      id: folder._id,
    });
  }
  expect(await h.progress(trip)).toMatchObject({ dropped: 1 });
});

test("a room taken away leaves the row that holds staff's note", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const travellerId = await h.traveller(trip, { gender: "Male", isMinor: false });
  await h.t.run((ctx) =>
    ctx.db.insert("roomingListEntries", {
      ...stamps(),
      createdBy: "staff",
      jobCardId: trip,
      notes: "Ground floor",
      roomType: "Twin",
      travellerId,
    })
  );
  const move = { seenRoom: "", to: { kind: "newRoom" as const }, travellerId };
  const { before, room } = await h.as("operations").mutation(api.crm.rooms.moveToRoom, move);
  await h
    .as("operations")
    .mutation(api.crm.rooms.undoMove, { before, seenRoom: room ?? "", travellerId });
  const rows = await h.t.run((ctx) => ctx.db.query("roomingListEntries").collect());
  expect(rows).toMatchObject([{ notes: "Ground floor" }]);
});
