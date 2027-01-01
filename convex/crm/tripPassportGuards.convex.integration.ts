import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  ACCOUNT,
  endHarness,
  passportPage,
  person,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import { roomPart } from "./lib/roomPart";

/** Checks that keep a delete from the wrong thing, each asked at the one moment it is there for. */

const { people } = roomPart;
afterEach(() => {
  roomPart.people = people;
  endHarness();
});

const deletions = (h: TripHarness) =>
  h.t.run(async (ctx) =>
    (await ctx.db.query("tripPassportDriveDeletions").collect()).map((row) => row.driveFileId)
  );

/** One dropped file, claimed by a worker that has not finished with it. */
async function atWork(h: TripHarness) {
  const trip = await h.jobCard();
  const dropId = await h.startDrop(trip, 1);
  await h.send(dropId, passportBytes(passportPage(person(1))));
  const [file] = await h.all("tripPassportFiles");
  return { file, step: { claim: file.claim, fileId: file._id }, trip };
}

describe("a worker that answers late", () => {
  test("an upload under an id the file has given up is deleted, and the file is not called saved", async () => {
    const h = await tripHarness();
    const { file, step } = await atWork(h);
    await h.t.run((ctx) =>
      ctx.db.patch("tripPassportFiles", file._id, { driveAccount: ACCOUNT, driveFileId: "new-id" })
    );
    const goesOn = await h.t.mutation(internal.crm.tripPassportFlow.savedToDrive, {
      ...step,
      accountEmail: ACCOUNT,
      driveFileId: "old-id",
      jobCardId: file.jobCardId,
    });
    expect(goesOn).toBe(false);
    expect(await deletions(h)).toEqual(["old-id"]);
    expect((await h.all("tripPassportFiles"))[0]).toMatchObject({
      driveFileId: "new-id",
      inDrive: false,
    });
  });

  test("an upload that ends after its file was taken off is deleted, as this trip's", async () => {
    const h = await tripHarness();
    const { file, step, trip } = await atWork(h);
    const upload = { ...step, accountEmail: ACCOUNT, driveFileId: "late", jobCardId: trip };
    const rows = () => h.t.run((ctx) => ctx.db.query("tripPassportDriveDeletions").collect());
    await h.t.run((ctx) =>
      ctx.db.patch("tripPassportFiles", file._id, {
        driveAccount: ACCOUNT,
        driveFileId: "late",
        driveServer: "synthetic.convex.site",
      })
    );
    const { revision } = (await h.all("tripPassportFiles"))[0];
    await h
      .as("operations")
      .mutation(api.crm.tripPassports.notForThisTrip, { fileId: file._id, revision });
    const [first] = await rows();
    // The clean up has just seen that Drive has no such file; now the upload arrives.
    await h.t.mutation(internal.crm.tripPassportFlow.savedToDrive, upload);
    await h.t.mutation(internal.crm.tripPassportCleanup.settleDeletions, {
      accountEmail: ACCOUNT,
      settled: [{ id: first._id, outcome: "deleted" }],
    });
    expect(await rows()).toMatchObject([{ driveFileId: "late", jobCardId: trip }]);
  });

  test("a converted photo that is sent twice stays", async () => {
    const h = await tripHarness();
    const [{ step }, storageId] = await Promise.all([
      atWork(h),
      h.t.run((ctx) => ctx.storage.store(new Blob(["converted"]))),
    ]);
    const copy = { ...step, mimeType: "image/jpeg", size: 9, storageId };
    const send = () => h.t.mutation(internal.crm.tripPassportFlow.replaceCopy, copy);
    expect([await send(), await send()]).toEqual([true, true]);
    expect(await h.blobs()).toEqual(["converted"]);
  });

  test("the file of a trip that was deleted goes with its picture", async () => {
    const h = await tripHarness();
    const { step, trip } = await atWork(h);
    await h.t.run((ctx) => ctx.db.delete("jobCards", trip));
    expect(await h.t.mutation(internal.crm.tripPassportFlow.stillWanted, step)).toBe(false);
    expect(await h.all("tripPassportFiles")).toEqual([]);
    expect(await h.blobs()).toEqual([]);
  });
});

test("a listing of a folder that is gone brings nothing in", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: trip });
  await h.settle();
  const folder = await h.t.run((ctx) => ctx.db.query("tripPassportFolders").first());
  if (!folder) {
    throw new Error("The trip has no folder");
  }
  await h.t.mutation(internal.crm.tripPassportFolders.folderGone, { id: folder._id });
  await h.t.mutation(internal.crm.tripPassportFolders.recordListing, {
    files: [{ id: "in-the-old-one", mimeType: "image/jpeg", size: 10 }],
    id: folder._id,
  });
  expect(await h.all("tripPassportFiles")).toEqual([]);
});

test("'I've deleted these' never forgets what the CRM is still deleting by itself", async () => {
  const h = await tripHarness();
  await h.t.run(async (ctx) => {
    for (const exhausted of [false, true]) {
      await ctx.db.insert("tripPassportDriveDeletions", {
        accountEmail: ACCOUNT,
        attempts: 1,
        createdAt: Date.now(),
        driveFileId: exhausted ? "by-hand" : "by-itself",
        exhausted,
        kind: "file",
        nextAttemptAt: Date.now(),
      });
    }
  });
  await h.as("admin").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
    accountEmail: ACCOUNT,
    driveFileIds: ["by-hand", "by-itself"],
  });
  expect(await deletions(h)).toEqual(["by-itself"]);
});

test("a filling undone between two parts gives nobody a room afterwards", async () => {
  roomPart.people = 4;
  const h = await tripHarness();
  await h.setControl("operations.automatic_rooms", "enabled");
  const trip = await h.jobCard();
  await h.as("operations").mutation(api.crm.ops.createHotel, { jobCardId: trip, name: "Made up" });
  for (let index = 0; index < 12; index += 1) {
    await h.traveller(trip, {
      createdAt: Date.now() - 1000,
      fullName: `Guest ${index}`,
      gender: "Male",
      isMinor: false,
    });
  }
  const { more } = await h.as("operations").mutation(api.crm.rooms.fillNow, { jobCardId: trip });
  expect(more).toBe(true);
  const [run] = await h.t.run((ctx) => ctx.db.query("roomFillRuns").collect());
  await h.as("operations").mutation(api.crm.rooms.undoRun, { runId: run._id });
  // The trip fills by itself again, as after a new press; the next part of the old filling is late.
  await h.t.run(async (ctx) => {
    const start = await ctx.db.query("roomFillStarts").first();
    if (start) {
      await ctx.db.patch("roomFillStarts", start._id, { state: "asked" });
    }
  });
  const answer = await h.t.mutation(internal.crm.roomFill.fill, {
    jobCardId: trip,
    parts: 1,
    runId: run._id,
  });
  expect(answer).toMatchObject({ changed: 0, more: false });
  vi.clearAllTimers();
});
