import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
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
import { encryptBuffer, encryptPassportFields } from "../lib/encryption";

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
  const { before, press, room } = await h.as("operations").mutation(api.crm.rooms.moveToRoom, move);
  await h
    .as("operations")
    .mutation(api.crm.rooms.undoMove, { before, press, seenRoom: room ?? "", travellerId });
  const rows = await h.t.run((ctx) => ctx.db.query("roomingListEntries").collect());
  expect(rows).toMatchObject([{ notes: "Ground floor" }]);
});

test.each([
  ["the file", {}, { number: "Z0000001" }],
  ["their passport", { number: "Z0000001" }, {}],
  ["both", {}, {}],
])(
  "a waiting file with their name stays when %s has no number anybody could read",
  async (_which, read, stored) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const { given, surname } = person(1);
    const travellerId = await h.traveller(trip, {
      fullName: `${given} ${surname}`,
      givenName: given,
      surname,
    });
    await h.drop(trip, ["a page that is no passport"]);
    const [file] = await h.waiting(trip);
    await h.t.run(async (ctx) => {
      await ctx.db.patch("tripPassportFiles", file.id, {
        detailsCiphertext: encryptPassportFields(read),
        givenNames: given,
        reason: "no_machine_readable_lines",
        surname,
      });
      await ctx.db.insert("passportDetails", {
        ...stamps(),
        createdBy: "synthetic",
        encryptedPayload: encryptPassportFields(stored),
        status: "Received",
        travellerId,
      });
    });
    await h.as("operations").mutation(api.crm.travellers.remove, { travellerId });
    await h.settle();
    expect(await h.waiting(trip)).toHaveLength(1);
  }
);

test("an iPhone photo whose sender lost the right while it was converted leaves no copy", async () => {
  const h = await tripHarness();
  const travellerId = await h.traveller(await h.jobCard());
  const photo = encryptBuffer(readFileSync("test-helpers/fixtures/specimen.heic"));
  const storageId = await h.t.run((ctx) =>
    ctx.storage.store(new Blob([new Uint8Array(photo)], { type: "application/octet-stream" }))
  );
  const kept = h.ticking(
    h.as("accounts").action(internal.crm.tripPassportActions.keepForTraveller, {
      mimeType: "image/heic",
      storageId,
      travellerId,
    })
  );
  await expect(kept).rejects.toThrow("FORBIDDEN");
  expect(await h.blobs()).toEqual([]);
});

test("a converted photo that comes after the switch went off leaves no copy", async () => {
  const h = await tripHarness({ drive: "off" });
  const dropId = await h.startDrop(await h.jobCard(), 1);
  await h.send(dropId, passportBytes(passportPage(person(1))));
  const [file] = await h.all("tripPassportFiles");
  const storageId = await h.t.run((ctx) => ctx.storage.store(new Blob(["converted"])));
  await h.setControl("files.trip_passports", "disabled");
  const isKept = await h.t.mutation(internal.crm.tripPassportFlow.replaceCopy, {
    claim: file.claim,
    fileId: file._id,
    mimeType: "image/jpeg",
    size: 9,
    storageId,
  });
  expect(isKept).toBe(false);
  expect(await h.blobs()).toHaveLength(1);
  expect(await h.blobs()).not.toContain("converted");
});

describe("a trip long over with a group that travels later", () => {
  const day = 24 * 60 * 60 * 1000;
  const trip = async (inGroup: boolean) => {
    const h = await tripHarness();
    const over = { travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" };
    const jobCardId = await h.jobCard(over);
    await h.drop(jobCardId, [passportPage(person(1))]);
    const { id: travelBatchId } = await h
      .as("ops-head")
      .mutation(api.crm.jobCards.createTravelBatch, {
        jobCardId: String(jobCardId),
        travelEndDate: "2027-03-10",
        travelStartDate: "2027-03-01",
      });
    if (inGroup) {
      const [{ _id }] = await h.all("travellers");
      await h.t.run((ctx) => ctx.db.patch("travellers", _id, { travelBatchId }));
    }
    // Longer than anything that just came is left alone.
    vi.setSystemTime(Date.now() + 20 * day);
    return { h, travelBatchId };
  };
  const passportsAfterTheNight = async (h: TripHarness) => {
    vi.setSystemTime(Date.now() + day);
    await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
    await h.settle();
    return (await h.all("passportDetails")).length;
  };

  test("somebody in no group may travel with it, so their passport stays", async () => {
    const { h } = await trip(false);
    expect(await passportsAfterTheNight(h)).toBe(1);
  });

  test.each([
    ["its people", true],
    ["who is in no group", false],
  ])("a wrong year on it leaves %s 14 days to have it put right", async (_who, inGroup) => {
    const { h, travelBatchId } = await trip(inGroup);
    await h.as("ops-head").mutation(api.crm.jobCards.updateTravelBatch, {
      travelBatchId,
      travelEndDate: "2026-03-10",
      travelStartDate: "2026-03-01",
    });
    expect(await passportsAfterTheNight(h)).toBe(1);
    vi.setSystemTime(Date.now() + 14 * day);
    expect(await passportsAfterTheNight(h)).toBe(0);
  });
});

/** Everything of the person is 20 days old but for one time, on a trip long over. */
test.each([
  "nothing",
  "the person",
  "the passport's row made",
  "the passport's row changed",
  "the staff check",
  "a sheet's values",
  "another file of it",
])("only %s is from yesterday, and that decides", async (what) => {
  const day = 24 * 60 * 60 * 1000;
  const h = await tripHarness();
  const trip = await h.jobCard({ travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" });
  await h.drop(trip, [passportPage(person(1))]);
  vi.setSystemTime(Date.now() + 20 * day);
  const at = Date.now();
  const [[guest], [passport], [file]] = [
    await h.all("travellers"),
    await h.all("passportDetails"),
    await h.all("tripPassportFiles"),
  ];
  await h.t.run(async (ctx) => {
    const touch = {
      "a sheet's values": () => ctx.db.patch("passportDetails", passport._id, { importedAt: at }),
      "another file of it": () => ctx.db.patch("tripPassportFiles", file._id, { updatedAt: at }),
      nothing: async () => undefined,
      "the passport's row changed": () =>
        ctx.db.patch("passportDetails", passport._id, { updatedAt: at }),
      "the passport's row made": () =>
        ctx.db.patch("passportDetails", passport._id, { createdAt: at }),
      "the person": () => ctx.db.patch("travellers", guest._id, { updatedAt: at }),
      "the staff check": () => ctx.db.patch("passportDetails", passport._id, { checkedAt: at }),
    }[what];
    await touch?.();
  });
  vi.setSystemTime(at + day);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
  expect(await h.all("passportDetails")).toHaveLength(what === "nothing" ? 0 : 1);
});

describe("a second file waits that has the number of somebody on the trip", () => {
  const day = 24 * 60 * 60 * 1000;
  const waits = async (differs: { givenNames?: string; sex?: string }, days = 0) => {
    const h = await tripHarness();
    const over = { travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" };
    const trip = await h.jobCard(days ? over : {});
    await h.drop(trip, [passportPage(person(1))]);
    vi.setSystemTime(Date.now() + days * day);
    await h.drop(trip, ["a page that is no passport"]);
    const [{ _id: passportId }] = await h.all("passportDetails");
    const [{ _id: travellerId }] = await h.all("travellers");
    const [{ id }] = await h.waiting(trip);
    const { givenNames = person(1).given, sex = "M" } = differs;
    await h.t.run(async (ctx) => {
      // Typed by hand, without the gender.
      await ctx.db.patch("passportDetails", passportId, {
        encryptedPayload: encryptPassportFields({ number: "Z0000001" }),
      });
      await ctx.db.patch("travellers", travellerId, { gender: "Male" });
      if (days) {
        await ctx.db.patch("travellers", travellerId, { updatedAt: Date.now() - days * day });
      }
      await ctx.db.patch("tripPassportFiles", id, {
        detailsCiphertext: encryptPassportFields({ number: "Z0000001", sex }),
        givenNames,
        reason: "which_group",
        surname: person(1).surname,
      });
    });
    const waiting = async () => (await h.waiting(trip)).length;
    return { h, travellerId, waiting };
  };

  test.each([
    ["is theirs and goes with them", {}, 0],
    ["says another gender and stays", { sex: "F" }, 1],
    ["has another name and stays", { givenNames: "Someone Else" }, 1],
  ])("it %s", async (_what, differs, left) => {
    const { h, travellerId, waiting } = await waits(differs);
    await h.as("operations").mutation(api.crm.travellers.remove, { travellerId });
    await h.settle();
    expect(await waiting()).toBe(left);
  });

  test("the clean up after a trip leaves one that came yesterday", async () => {
    const { h, waiting } = await waits({}, 20);
    vi.setSystemTime(Date.now() + day);
    await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
    await h.settle();
    expect(await h.all("passportDetails")).toHaveLength(0);
    expect(await waiting()).toBe(1);
  });
});

test("only the picture is from yesterday, and that keeps the passport", async () => {
  const day = 24 * 60 * 60 * 1000;
  const h = await tripHarness();
  const trip = await h.jobCard({ travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" });
  await h.drop(trip, [passportPage(person(1))]);
  vi.setSystemTime(Date.now() + 20 * day);
  const [passport] = await h.all("passportDetails");
  await h.t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["another picture"]));
    await ctx.db.patch("passportDetails", passport._id, { storageId });
  });
  vi.setSystemTime(Date.now() + day);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
  expect(await h.all("passportDetails")).toHaveLength(1);
});

test("200 passports of yesterday stay on a trip long over, and the clean up comes to an end", async () => {
  const day = 24 * 60 * 60 * 1000;
  const h = await tripHarness();
  const trip = await h.jobCard({ travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" });
  await h.drop(trip, ["a page that is no passport"]);
  const [{ _creationTime, _id, ...row }] = await h.all("tripPassportFiles");
  await h.t.run(async (ctx) => {
    await Promise.all(
      Array.from({ length: 199 }, () => ctx.db.insert("tripPassportFiles", { ...row }))
    );
  });
  vi.setSystemTime(Date.now() + day);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
  expect(await h.all("tripPassportFiles")).toHaveLength(200);
});
