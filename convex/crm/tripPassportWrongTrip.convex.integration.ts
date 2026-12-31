import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  type MadeUpPassport,
  NOW,
  passportPage,
  person,
  type StaffKey,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { DISMISSED_KEPT_MS } from "./tripPassportCleanup";

/** Passports on the wrong trip, files that are no passports, and work that is done twice. */
afterEach(endHarness);

const ASHA: MadeUpPassport = {
  birth: "1988-05-06",
  given: "ASHA",
  number: "Z7000007",
  surname: "MENON",
};

/** As from a screen that shows the file as it is now. */
async function takeOff(h: TripHarness, fileId: string, who: StaffKey = "operations") {
  const file = (await h.all("tripPassportFiles")).find(({ _id }) => _id === fileId);
  return await h
    .as(who)
    .mutation(api.crm.tripPassports.notForThisTrip, { fileId, revision: file?.revision ?? 0 });
}

const inDrive = (h: TripHarness) =>
  h.drive.folders().flatMap(({ id }) => h.drive.filesIn(id).map((file) => file.id));

async function firstFile(h: TripHarness) {
  const [file] = await h.all("tripPassportFiles");
  return file;
}

async function nothingIsLeft(h: TripHarness) {
  await h.settle();
  expect(await h.all("tripPassportFiles")).toEqual([]);
  expect(await h.all("passportDetails")).toEqual([]);
  expect(await h.blobs()).toEqual([]);
  expect(inDrive(h)).toEqual([]);
}

/** The staff check of the only traveller's passport. */
async function check(h: TripHarness) {
  const [{ _id: travellerId }] = await h.all("travellers");
  const open = await h
    .as("operations")
    .mutation(api.crm.passportCheck.openPassportCheck, { travellerId });
  const { fullName, givenNames, surname } = open;
  await h.as("operations").action(api.crm.passportCheckActions.decidePassportCheck, {
    decision: "verified",
    fields: { ...open.fields, issueDate: "2023-06-02", placeOfIssue: "KOCHI" },
    revision: open.revision,
    shownName: { fullName, givenNames, surname },
    travellerId,
  });
}

describe("a passport that is not for this trip", () => {
  test("goes at once with the person it made, and with another picture of it", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA), `${passportPage(ASHA)}\nanother picture`]);
    const made = (await h.all("tripPassportFiles")).find(({ outcome }) => outcome === "created");
    expect(inDrive(h)).toHaveLength(2);
    expect(await takeOff(h, made?._id ?? "")).toEqual({ travellerKept: false });
    await nothingIsLeft(h);
    expect(await h.all("travellers")).toEqual([]);
    expect(await h.progress(trip)).toMatchObject({ dropped: 0, made: 0 });
    const log = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(log.filter(({ action }) => action === "passport_not_for_trip")).toHaveLength(1);
    // Taken off by mistake: dropped again, it is read again.
    await h.drop(trip, [passportPage(ASHA)]);
    expect(await h.progress(trip)).toMatchObject({ made: 1 });
  });

  test("goes while it waits, and after an undo", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const file = await firstFile(h);
    await h.undo(file._id);
    await takeOff(h, file._id);
    await nothingIsLeft(h);
  });

  test("leaves a person staff checked on the list, without the passport", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    await check(h);
    expect(await takeOff(h, (await firstFile(h))._id)).toEqual({ travellerKept: true });
    await nothingIsLeft(h);
    const [kept] = await h.all("travellers");
    expect(kept).toMatchObject({ fullName: "ASHA MENON", hasPassportScan: false });
    expect(kept.passportCheckStatus).toBeUndefined();
  });

  test("an old screen is refused once a colleague checked the passport", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const { _id: fileId, revision } = await firstFile(h);
    await check(h);
    await expect(
      h.as("operations").mutation(api.crm.tripPassports.notForThisTrip, { fileId, revision })
    ).rejects.toThrow("changed while you were looking");
    expect(await h.all("travellers")).toMatchObject([{ passportCheckStatus: "verified" }]);
  });

  test("leaves somebody staff had listed as they were", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.traveller(trip, { fullName: "Asha Menon" });
    await h.drop(trip, [passportPage(ASHA)]);
    expect(await takeOff(h, (await firstFile(h))._id)).toEqual({ travellerKept: false });
    await nothingIsLeft(h);
    const [listed] = await h.all("travellers");
    expect(listed.fullName).toBe("Asha Menon");
    expect([listed.gender, listed.givenName, listed.surname]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("never deletes a picture staff uploaded to the traveller since", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [file, [{ _id: travellerId }]] = await Promise.all([firstFile(h), h.all("travellers")]);
    const response = await h.as("operations").fetch("/portal/traveller-passport", {
      body: passportBytes("a better picture"),
      headers: { "X-Traveller-Id": travellerId },
      method: "POST",
    });
    expect(response.status).toBe(200);
    await h.settle();
    await expect(takeOff(h, file._id)).rejects.toThrow("changed this traveller's passport");
    const uploaded = (await h.all("tripPassportFiles")).find(({ _id }) => _id !== file._id);
    await expect(takeOff(h, uploaded?._id ?? "")).rejects.toThrow("uploaded to the traveller");
    expect(await h.all("passportDetails")).toHaveLength(1);
  });

  test("a file somebody put into the folder stays there and is not taken in again", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: trip });
    await h.settle();
    const page = passportPage(ASHA);
    h.drive.addFile(h.drive.folders()[0].id, {
      bytes: passportBytes(page),
      id: "client-file",
      isOurs: false,
      mimeType: "image/jpeg",
      name: "x.jpg",
      ocrText: page,
    });
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ made: 1 });
    await takeOff(h, (await firstFile(h))._id);
    await h.settle();
    await h.sweep();
    expect(await h.all("travellers")).toEqual([]);
    expect(await h.blobs()).toEqual([]);
    expect(inDrive(h)).toEqual(["client-file"]);
    const queued = await h.t.run((ctx) => ctx.db.query("tripPassportDriveDeletions").collect());
    expect(queued).toEqual([]);
    expect(await firstFile(h)).toMatchObject({ driveFileId: "client-file", status: "dismissed" });
  });

  test("needs the authority that adds passports to this trip", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const file = await firstFile(h);
    for (const who of ["accounts", "other", "ticketing", "tm"] as const) {
      await expect(takeOff(h, file._id, who)).rejects.toThrow("FORBIDDEN");
    }
    expect(await h.all("passportDetails")).toHaveLength(1);
  });
});

test("not a passport: undone for some minutes, then its copies go, and it can be dropped again", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, ["HOTEL VOUCHER"]);
  const { _id: fileId } = await firstFile(h);
  await h.markNotPassport(fileId);
  vi.setSystemTime(Date.now() + DISMISSED_KEPT_MS / 2);
  await h.undo(fileId);
  // The clearing that was planned finds it taken back.
  await h.settle();
  expect(await h.blobs()).toHaveLength(1);
  await h.markNotPassport(fileId);
  await h.settle();
  expect(await h.blobs()).toEqual([]);
  expect(inDrive(h)).toEqual([]);
  expect(await h.progress(trip)).toMatchObject({ notPassports: 1 });
  await expect(h.undo(fileId)).rejects.toThrow("Upload the file again");
  await h.drop(trip, ["HOTEL VOUCHER"]);
  expect(await h.progress(trip)).toMatchObject({ notPassports: 0, waiting: 1 });
});

describe("another Google account", () => {
  const second = async (h: TripHarness) => {
    await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
    await h.settle();
    await h.connect("second@citius.example");
    await h.settle();
  };

  test("a file whose place was reserved in the first account is saved and read in the second", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    await h.send(dropId, passportBytes(passportPage(ASHA)));
    const file = await firstFile(h);
    await h.t.run((ctx) =>
      ctx.db.patch("tripPassportFiles", file._id, {
        driveAccount: "first@citius.example",
        driveFileId: "reserved-by-first",
      })
    );
    await second(h);
    // Drive was away for a moment, so the file waits for a later look.
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.sweep();
    const after = await firstFile(h);
    expect(after).toMatchObject({ driveAccount: "second@citius.example", status: "done" });
    expect(after.driveFileId).not.toBe("reserved-by-first");
  });

  test("a waiting passport is read from the CRM's own bytes", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const file = await firstFile(h);
    await h.undo(file._id);
    await second(h);
    const asked: string[] = [];
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      asked.push(String(url));
      return h.drive.fetch(url, init);
    });
    await h.as("operations").mutation(api.crm.tripPassports.tryAgain, { fileId: file._id });
    await h.settle();
    expect(await firstFile(h)).toMatchObject({ status: "done" });
    expect(asked.filter((url) => url.includes(`${file.driveFileId}/copy`))).toEqual([]);
  });
});

describe("a write that is sent twice", () => {
  test("an upload repeated after the traveller has it leaves their picture", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [file, [details]] = [await firstFile(h), await h.all("passportDetails")];
    const { contentHash = "", dropId, mimeType, size } = file;
    const storageId = details.storageId ?? expect.fail();
    await h.as("operations").mutation(internal.crm.tripPassportFlow.receive, {
      contentHash,
      dropId,
      mimeType,
      size,
      storageId,
    });
    expect(await h.blobs()).toHaveLength(1);
  });

  test("a file fetched from the folder keeps its copy, also after the switch went off", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    const [fileId, storageId] = await h.t.run(
      async (ctx) =>
        [
          await ctx.db.insert("tripPassportFiles", {
            attempts: 0,
            claim: 1,
            createdAt: NOW,
            driveFileId: "client-file",
            dropId,
            inDrive: true,
            jobCardId: trip,
            mimeType: "image/jpeg",
            revision: 1,
            size: 6,
            status: "fetching",
            updatedAt: NOW,
          }),
          await ctx.storage.store(new Blob(["sealed"])),
        ] as const
    );
    const args = {
      claim: 1,
      contentHash: "h1",
      fileId,
      mimeType: "image/jpeg",
      size: 6,
      storageId,
    };
    const fetched = () => h.t.mutation(internal.crm.tripPassportFlow.fetchedFromDrive, args);
    expect([await fetched(), await fetched()]).toEqual([true, true]);
    await h.setControl("files.trip_passports", "disabled");
    expect(await fetched()).toBe(false);
    expect(await h.blobs()).toHaveLength(1);
  });
});

describe("many folders", () => {
  const addFolders = (h: TripHarness, trip: Id<"jobCards">, count: number) =>
    h.t.run(async (ctx) => {
      const connection = await ctx.db.query("googleDriveConnections").first();
      for (let index = 0; index < count; index += 1) {
        await ctx.db.insert("tripPassportFolders", {
          accountEmail: connection?.accountEmail,
          attempts: 0,
          createdAt: NOW,
          folderId: `folder-${index}`,
          jobCardId: trip,
          status: "ready",
          updatedAt: NOW,
        });
      }
    });

  test("every page is looked into, and ended trips are left out", async () => {
    const h = await tripHarness();
    await addFolders(h, await h.jobCard(), 450);
    const ended = await h.jobCard({ travelEndDate: "2026-12-20", travelStartDate: "2026-12-10" });
    await addFolders(h, ended, 1);
    let page = await h.t.mutation(internal.crm.tripPassportFolders.beginSweep, {});
    const seen = page.folders.map(({ folderId }) => folderId);
    while (page.next) {
      page = await h.t.query(internal.crm.tripPassportFolders.openFolders, { cursor: page.next });
      seen.push(...page.folders.map(({ folderId }) => folderId));
    }
    expect(seen).toHaveLength(450);
    expect(new Set(seen).size).toBe(450);
  });

  test("the sweep finds a file in the oldest folder of 450", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: trip });
    await h.settle();
    await addFolders(h, await h.jobCard(), 450);
    const page = passportPage(person(3));
    h.drive.addFile(h.drive.folders()[0].id, {
      bytes: passportBytes(page),
      id: "client-file",
      isOurs: false,
      mimeType: "image/jpeg",
      name: "x.jpg",
      ocrText: page,
    });
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ made: 1 });
  });
});

test("a Job Card renamed after its passports were deleted gets no new folder", async () => {
  const h = await tripHarness();
  const old = await h.jobCard({ travelEndDate: "2026-09-01", travelStartDate: "2026-08-25" });
  await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: old });
  await h.settle();
  expect(h.drive.folders()).toEqual([]);
});

test("files in a folder inside the trip's folder: told once, and read once moved up", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId: trip });
  await h.settle();
  const folder = h.drive.folders()[0].id;
  const add = (parent: string, id: string, page: string) =>
    h.drive.addFile(parent, {
      bytes: passportBytes(page),
      id,
      isOurs: false,
      mimeType: "image/jpeg",
      name: "x.jpg",
      ocrText: page,
    });
  h.drive.addFile(folder, {
    id: "inside",
    mimeType: "application/vnd.google-apps.folder",
    name: "More",
  });
  add("inside", "one", passportPage(person(1)));
  add("inside", "two", passportPage(person(2)));
  const told = () =>
    h.t.run((ctx) =>
      ctx.db
        .query("notifications")
        .collect()
        .then((rows) =>
          rows.filter(({ title }) => title.includes("inside")).map(({ title }) => title)
        )
    );
  await h.sweep();
  expect(await h.progress(trip)).toMatchObject({ dropped: 0, filesInside: 2 });
  add("inside", "three", passportPage(person(3)));
  await h.sweep();
  expect(await h.progress(trip)).toMatchObject({ filesInside: 3 });
  expect(await told()).toEqual(["JC-0001-ES: 2 files are in a folder inside the passport folder"]);
  for (const [index, id] of ["one", "two", "three"].entries()) {
    add(folder, id, passportPage(person(index + 1)));
  }
  await h.sweep();
  expect(await h.progress(trip)).toMatchObject({ filesInside: 0, made: 3 });
});
