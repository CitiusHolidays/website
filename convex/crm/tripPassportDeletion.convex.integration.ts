import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  ACCOUNT,
  endHarness,
  passportPage,
  person,
  SECRET,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { encryptPassportFields, keyedHash } from "../lib/encryption";

/** What must not be deleted: a colleague's work, a trip put right, and what somebody else put into Drive. */

afterEach(endHarness);

const page = (index: number) => passportPage(person(index));
const DAY = 24 * 60 * 60 * 1000;
const scans = internal.crm.retention.passportScans;

/** The nightly clean up, and everything it starts. */
async function night(h: TripHarness, at: string) {
  vi.setSystemTime(Date.parse(at));
  await h.t.mutation(scans.purgeExpired, {});
  await h.settle();
}

const setDates = (h: TripHarness, jobCardId: Id<"jobCards">, start: string, end: string) =>
  h.as("ops-head").mutation(api.crm.jobCards.update, {
    jobCardId,
    travelEndDate: end,
    travelStartDate: start,
  });

test("'Not a passport' on what a colleague has settled since is refused, and nothing goes", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  await h.drop(trip, [smudgedPage(person(2))]);
  const [file] = await h.waiting(trip);
  const open = (who: "operations" | "ops-head") =>
    h.as(who).mutation(api.crm.tripPassports.openWaiting, { fileId: file.id });
  const [mine, theirs] = [await open("operations"), await open("ops-head")];
  await h.as("ops-head").action(api.crm.tripPassportActions.settlePassport, {
    fields: {
      ...theirs.fields,
      issueDate: "2023-06-02",
      nationality: "IND",
      number: person(2).number,
      placeOfIssue: "KOCHI",
      sex: "F",
    },
    fileId: file.id,
    givenNames: person(2).given,
    revision: theirs.revision,
    surname: person(2).surname,
    target: { kind: "new" },
  });
  await expect(
    h.as("operations").mutation(api.crm.tripPassports.markNotPassport, {
      fileId: file.id,
      revision: mine.revision,
    })
  ).rejects.toThrow("changed while you were looking");
  await h.settle();
  expect(await h.all("travellers")).toMatchObject([{ passportCheckStatus: "verified" }]);
  expect(await h.blobs()).toHaveLength(1);
  expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(1);
});

describe("a trip with more files than one step deletes", () => {
  /** 201 files on a trip that is over; the first step has deleted 200 of them. */
  async function afterFirstStep() {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });
    await h.settle();
    const folder = await h.t.run((ctx) => ctx.db.query("tripPassportFolders").first());
    if (!folder) {
      throw new Error("The trip has no folder");
    }
    await h.t.mutation(internal.crm.tripPassportFolders.recordListing, {
      files: Array.from({ length: 201 }, (_, index) => ({
        id: `file-${index}`,
        mimeType: "text/plain",
        size: 256,
      })),
      id: folder._id,
    });
    await h.settle();
    const asOf = Date.parse("2027-06-01T06:30:00Z");
    vi.setSystemTime(asOf);
    await h.t.mutation(scans.continuePurge, { asOf, cursor: "files:" });
    expect(await h.all("tripPassportFiles")).toHaveLength(1);
    return { h, jobCardId };
  }

  test("a colleague who takes the dates off between two steps keeps the rest, and what comes new", async () => {
    const { h, jobCardId } = await afterFirstStep();
    await setDates(h, jobCardId, "", "");
    const dropId = await h.startDrop(jobCardId, 1);
    expect((await h.send(dropId, passportBytes(page(100)))).status).toBe(200);
    await h.endDrop(dropId);
    await h.settle();
    expect(await h.all("tripPassportFiles")).toHaveLength(2);
    expect(await h.all("travellers")).toHaveLength(1);
    expect(h.drive.folders()).toHaveLength(1);
  });

  test("an Admin who pauses the job between two steps keeps the rest", async () => {
    const { h } = await afterFirstStep();
    await h.setControl("jobs.purge_passport_scans", "disabled");
    await h.settle();
    expect(await h.all("tripPassportFiles")).toHaveLength(1);
    expect(h.drive.folders()).toHaveLength(1);
  });

  test("nothing changed: it goes to the end; so does a trip staff deleted, with the job paused", async () => {
    const expired = await afterFirstStep();
    await expired.h.settle();
    expect(await expired.h.all("tripPassportFiles")).toEqual([]);
    endHarness();
    const removed = await afterFirstStep();
    await removed.h.setControl("jobs.purge_passport_scans", "disabled");
    await removed.h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: removed.jobCardId });
    await removed.h.settle();
    expect(await removed.h.all("tripPassportFiles")).toEqual([]);
  }, 30_000);
});

describe("a wrong year in a trip's dates", () => {
  async function trip() {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.drop(jobCardId, [page(1), page(2), "no passport on it"]);
    const left = async () => ({
      files: (await h.all("tripPassportFiles")).length,
      folders: h.drive.folders().length,
      passports: (await h.all("passportDetails")).length,
      pictures: (await h.blobs()).length,
    });
    return { all: await left(), h, jobCardId, left };
  }
  const NOTHING = { files: 0, folders: 0, passports: 0, pictures: 0 };

  test("on the Job Card, put right within 14 days, loses nothing", async () => {
    const { all, h, jobCardId, left } = await trip();
    expect(all).toEqual({ files: 3, folders: 1, passports: 2, pictures: 3 });
    await setDates(h, jobCardId, "2026-02-01", "2026-02-12");
    await night(h, "2027-01-05T19:15:00Z");
    await night(h, "2027-01-17T19:15:00Z");
    expect(await left()).toEqual(all);
    await setDates(h, jobCardId, "2027-02-01", "2027-02-12");
    await night(h, "2027-05-13T18:00:00Z");
    expect(await left()).toEqual(all);
    // The right dates count from the trip, not from the correction.
    await night(h, "2027-05-13T19:15:00Z");
    expect(await left()).toEqual(NOTHING);
  });

  test("left as it is, goes after 14 days", async () => {
    const { all, h, jobCardId, left } = await trip();
    await setDates(h, jobCardId, "2026-02-01", "2026-02-12");
    const typed = Date.now();
    await night(h, new Date(typed + 14 * DAY - 1000).toISOString());
    expect(await left()).toEqual(all);
    await night(h, new Date(typed + 14 * DAY + 1000).toISOString());
    expect(await left()).toEqual(NOTHING);
  });

  test("on a travel batch counts as well, for its people and for the trip's own files", async () => {
    const { h, jobCardId, left } = await trip();
    const { id } = await h
      .as("ops-head")
      .mutation(api.crm.jobCards.createTravelBatch, { jobCardId: String(jobCardId) });
    await h.t.run(async (ctx) => {
      // Both ended long ago, and only the batch was changed lately.
      await ctx.db.patch("jobCards", jobCardId, {
        travelEndDate: "2026-02-12",
        travelStartDate: "2026-02-01",
        tripEndMovedAt: undefined,
      });
      const people = await ctx.db.query("travellers").collect();
      await Promise.all(
        people.map((row) => ctx.db.patch("travellers", row._id, { travelBatchId: id }))
      );
      await ctx.db.patch("travelBatches", id, { tripEndMovedAt: undefined });
    });
    const all = await left();
    await h.as("ops-head").mutation(api.crm.jobCards.updateTravelBatch, {
      travelBatchId: id,
      travelEndDate: "2026-02-10",
      travelStartDate: "2026-02-01",
    });
    await night(h, "2027-01-05T19:15:00Z");
    expect(await left()).toEqual(all);
    await night(h, "2027-01-30T19:15:00Z");
    expect(await left()).toEqual(NOTHING);
  });

  test("rows from before the mark go on their day, and so does a trip whose end was put later", async () => {
    const { h, jobCardId, left } = await trip();
    expect(await h.t.run((ctx) => ctx.db.get("jobCards", jobCardId))).not.toHaveProperty(
      "tripEndMovedAt"
    );
    vi.setSystemTime(Date.parse("2027-05-05T06:00:00Z"));
    await setDates(h, jobCardId, "2027-02-01", "2027-02-13");
    await night(h, "2027-05-13T19:15:00Z");
    expect((await left()).passports).toBe(2);
    await night(h, "2027-05-14T19:15:00Z");
    expect(await left()).toEqual(NOTHING);
  });

  test("the report counts it apart, and deletes nothing", async () => {
    const { h, jobCardId } = await trip();
    await setDates(h, jobCardId, "2026-02-01", "2026-02-12");
    const report = await h.t.action(internal.crm.retention.reports.summarize, {
      job: "purge_passport_scans",
      secret: SECRET,
    });
    expect(report.counts).toEqual({
      kept_dates_new: 2,
      kept_dates_new_trip_files: 1,
      kept_dates_new_trip_folders: 1,
    });
  });
});

describe("what is in Drive now is looked at before anything there is deleted", () => {
  const actions = internal.crm.tripPassportActions;
  const later = async (h: TripHarness) => {
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.t.action(actions.cleanDrive, {});
    await h.settle();
  };
  const oneFile = async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [page(1)]);
    const [row] = await h.all("tripPassportFiles");
    if (!(row.driveFileId && row.travellerId)) {
      throw new Error("The passport was not taken in");
    }
    return { fileId: row.driveFileId, h, travellerId: row.travellerId, trip };
  };
  const replace = (h: TripHarness, fileId: string, index: number) =>
    h.drive.updateFile(fileId, { bytes: passportBytes(page(index)), ocrText: page(index) });
  const surnames = async (h: TripHarness) =>
    (await h.all("travellers")).map(({ surname }) => surname).sort();

  test.each(["before the first sweep", "after a sweep"])(
    "another passport put in the place of the old one stays, and is read (%s)",
    async (when) => {
      const { fileId, h, travellerId } = await oneFile();
      if (when === "after a sweep") {
        await h.sweep();
      }
      replace(h, fileId, 2);
      await h.as("operations").action(api.crm.passportActions.removePassport, { travellerId });
      await later(h);
      expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(1);
      await h.sweep();
      expect(await surnames(h)).toEqual([person(1).surname, person(2).surname].sort());
      expect(await h.all("passportDetails")).toHaveLength(1);
    }
  );

  test("a folder looked into while the deletion waits is read again once the file is kept", async () => {
    const { fileId, h, travellerId } = await oneFile();
    await h.sweep();
    replace(h, fileId, 2);
    await h.as("operations").action(api.crm.passportActions.removePassport, { travellerId });
    // The file is on the list to be deleted, so this look passes it by and remembers the folder so.
    await h.t.action(actions.sweep, {});
    expect(await surnames(h)).toEqual([person(1).surname]);
    await later(h);
    await h.sweep();
    expect(await surnames(h)).toEqual([person(1).surname, person(2).surname].sort());
  });

  test("a file moved to another trip before it was read is failed on the first, read on the second", async () => {
    const h = await tripHarness();
    const [from, to] = await Promise.all([h.jobCard(), h.jobCard()]);
    const { want } = internal.crm.tripPassportFolders;
    await h.t.mutation(want, { jobCardId: from });
    await h.t.mutation(want, { jobCardId: to });
    await h.settle();
    const rows = await h.t.run((ctx) => ctx.db.query("tripPassportFolders").collect());
    const list = async (jobCardId: Id<"jobCards">) => {
      const row = rows.find((folder) => folder.jobCardId === jobCardId);
      if (!row?.folderId) {
        throw new Error("The trip has no folder");
      }
      h.drive.addFile(row.folderId, {
        bytes: passportBytes(page(1)),
        id: "moved",
        mimeType: "image/jpeg",
        name: "x",
        ocrText: page(1),
      });
      await h.t.mutation(internal.crm.tripPassportFolders.recordListing, {
        files: [{ checksum: "same", id: "moved", mimeType: "image/jpeg", size: 256 }],
        id: row._id,
      });
    };
    await list(from);
    await list(to);
    await h.settle();
    expect(await h.progress(from)).toMatchObject({ dropped: 1, failed: 1, processing: 0 });
    expect(await h.progress(to)).toMatchObject({ dropped: 1, made: 1, processing: 0 });
    const files = await h.all("tripPassportFiles");
    expect(files.find(({ jobCardId }) => jobCardId === from)).toMatchObject({
      failureCode: "file_gone_from_drive",
      status: "failed",
    });
  });

  test("a file that did not change goes", async () => {
    const { h, travellerId } = await oneFile();
    await h.sweep();
    await h.as("operations").action(api.crm.passportActions.removePassport, { travellerId });
    await later(h);
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toEqual([]);
  });

  test("a passport replaced before it is read never gives somebody the picture of another", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    h.drive.state.beforeRequest = (url) => {
      const [file] = h.drive.folders().flatMap(({ id }) => h.drive.filesIn(id));
      if (url.includes("ocrLanguage") && file) {
        h.drive.state.beforeRequest = undefined;
        replace(h, file.id, 2);
      }
    };
    await h.drop(trip, [page(1)]);
    await h.sweep();
    const people = await h.all("travellers");
    expect(people.map(({ surname }) => surname).sort()).toEqual(
      [person(1).surname, person(2).surname].sort()
    );
    for (const index of [1, 2]) {
      const travellerId = people.find(({ surname }) => surname === person(index).surname)?._id;
      const picture = await h.as("operations").action(api.crm.tripPassportActions.getPicture, {
        of: { kind: "traveller", travellerId: travellerId ?? "" },
      });
      if (picture.status !== "picture") {
        throw new Error(picture.status);
      }
      expect(new Uint8Array(picture.bytes)).toEqual(passportBytes(page(index)));
    }
  });

  /** One passport on each of two trips; that of the first is moved into the folder of the second. */
  async function movedToOther() {
    const h = await tripHarness();
    const [from, to] = [await h.jobCard(), await h.jobCard()];
    await h.drop(from, [page(3)]);
    await h.drop(to, [page(4)]);
    const [left, right] = h.drive.folders();
    const [file] = h.drive.filesIn(left.id);
    const move = () =>
      h.drive.addFile(right.id, { ...file, bytes: passportBytes(page(3)), ocrText: page(3) });
    const takeOff = async () => {
      const row = (await h.all("tripPassportFiles")).find(({ jobCardId }) => jobCardId === from);
      await h.as("operations").mutation(api.crm.tripPassports.notForThisTrip, {
        fileId: String(row?._id),
        revision: row?.revision ?? 0,
      });
      await later(h);
    };
    return { from, h, inRight: () => h.drive.filesIn(right.id), move, takeOff, to };
  }

  test("a file moved to another trip's folder is that trip's, and the first one cannot delete it", async () => {
    const { from, h, inRight, move, takeOff, to } = await movedToOther();
    move();
    await h.sweep();
    expect(await h.progress(to)).toMatchObject({ dropped: 2, made: 2 });
    await takeOff();
    expect(inRight()).toHaveLength(2);
    expect(await h.progress(from)).toMatchObject({ dropped: 0 });
  });

  test("the same when it is moved while its deletion waits: it stays, and is taken in", async () => {
    const { h, inRight, move, takeOff, to } = await movedToOther();
    await h.sweep();
    move();
    await takeOff();
    expect(inRight()).toHaveLength(2);
    await h.sweep();
    expect(await h.progress(to)).toMatchObject({ dropped: 2, made: 2 });
  });

  test("a passport that arrives after the folder was seen empty keeps the folder, out of the bin", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });
    await h.settle();
    const [folder] = h.drive.folders();
    let isIn = false;
    h.drive.state.beforeRequest = (url) => {
      if (new URL(url).pathname.endsWith(`/files/${folder.id}`) && !isIn) {
        isIn = true;
        h.drive.addFile(folder.id, {
          bytes: passportBytes(page(6)),
          id: "new",
          isOurs: true,
          mimeType: "image/jpeg",
          name: "fresh",
        });
      }
    };
    await night(h, "2027-06-01T19:15:00Z");
    await later(h);
    expect(isIn).toBe(true);
    expect(h.drive.folders()).toMatchObject([{ id: folder.id, trashed: false }]);
    expect(h.drive.filesIn(folder.id)).toHaveLength(1);
  });

  test("a folder whose second look fails is taken out of the bin, and goes the next time", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });
    await h.settle();
    let looks = 0;
    h.drive.state.faults.push({
      kind: "refused",
      match: ({ method, path }) => {
        looks += Number(method === "GET" && path === "/drive/v3/files");
        return looks === 2;
      },
      times: 1,
    });
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId });
    await h.settle();
    expect(h.drive.folders()).toMatchObject([{ trashed: false }]);
    await later(h);
    expect(h.drive.folders()).toEqual([]);
  });

  test("a trip deleted while Google makes its folder leaves none behind", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    let isOnce = true;
    h.drive.state.beforeRequest = async (url) => {
      const { pathname, searchParams } = new URL(url);
      if (
        isOnce &&
        pathname === "/drive/v3/files" &&
        searchParams.get("fields") === "id" &&
        !searchParams.has("pageSize")
      ) {
        isOnce = false;
        await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId });
        await h.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, { jobCardId });
        vi.setSystemTime(Date.now() + 60_000);
        await h.t.action(actions.cleanDrive, {});
      }
    };
    await h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });
    await h.settle();
    expect(isOnce).toBe(false);
    await later(h);
    expect(h.drive.folders()).toEqual([]);
  });
});

test("'I've deleted these' clears what the Admin was shown, and nothing added since", async () => {
  const h = await tripHarness();
  const leave = (driveFileId: string) =>
    h.t.run((ctx) =>
      ctx.db.insert("tripPassportDriveDeletions", {
        accountEmail: ACCOUNT,
        attempts: 1,
        createdAt: Date.now(),
        driveFileId,
        exhausted: true,
        kind: "file",
        nextAttemptAt: Date.now(),
      })
    );
  const listed = async () =>
    (
      await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})
    ).leftoverPassports.flatMap(({ files }) => files.map(({ driveFileId }) => driveFileId));
  await leave("seen");
  const driveFileIds = await listed();
  await leave("unseen");
  expect(
    await h.as("admin").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
      accountEmail: ACCOUNT,
      driveFileIds,
    })
  ).toEqual({ cleared: 1 });
  expect(await listed()).toEqual(["unseen"]);
});

test("deleting the wrong person leaves the waiting passport of whoever the number is", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard();
  const [meera, arun] = [person(1), person(20)];
  const typed = async (who: typeof arun, number: string) => {
    const travellerId = await h.traveller(trip, {
      fullName: `${who.given} ${who.surname}`,
      givenName: who.given,
      surname: who.surname,
    });
    await h.t.run((ctx) =>
      ctx.db.insert("passportDetails", {
        createdAt: Date.now(),
        createdBy: "synthetic",
        encryptedPayload: encryptPassportFields({ number }),
        lastFour: number.slice(-4),
        passportNumberHash: keyedHash(number),
        status: "Received",
        travellerId,
        updatedAt: Date.now(),
      })
    );
    return travellerId;
  };
  const wrong = await typed(arun, meera.number);
  await h.drop(trip, [page(1)]);
  expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "number_on_other_name" } }]);
  await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId: wrong });
  await h.settle();
  expect(await h.waiting(trip)).toHaveLength(1);
  expect(await h.blobs()).toHaveLength(1);
  // Their own, waiting because it is hard to read, still goes with them.
  const own = await typed(arun, arun.number);
  const hard = page(20);
  await h.drop(trip, [hard.slice(0, -1) + String((Number(hard.slice(-1)) + 1) % 10)]);
  const before = (await h.all("tripPassportFiles")).length;
  await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId: own });
  await h.settle();
  const left = await h.all("tripPassportFiles");
  expect(before).toBeGreaterThan(1);
  expect(left.map(({ surname }) => surname)).toEqual([meera.surname]);
  // The same when it was marked as not a passport a moment ago, and when that was taken back.
  for (const isTakenBack of [false, true]) {
    const again = await typed(arun, arun.number);
    await h.drop(trip, [
      `${hard.slice(0, -1)}${(Number(hard.slice(-1)) + 1) % 10}\n${isTakenBack}`,
    ]);
    const file = (await h.all("tripPassportFiles")).find(({ surname }) => surname === arun.surname);
    await h.markNotPassport(file?._id ?? "");
    if (isTakenBack) {
      await h.undo(file?._id ?? "");
    }
    await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId: again });
    await h.settle();
    const kept = await h.all("tripPassportFiles");
    expect(kept.map(({ surname }) => surname)).toEqual([meera.surname]);
  }
});

/** Saves the one passport that waits as somebody new, with what was read from it. */
async function settleAsNew(h: TripHarness, trip: Id<"jobCards">) {
  const [{ id }] = await h.waiting(trip);
  const open = await h.as("operations").mutation(api.crm.tripPassports.openWaiting, { fileId: id });
  const { fields, givenNames, revision, surname } = open;
  return await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
    fields,
    fileId: id,
    givenNames,
    revision,
    surname,
    target: { kind: "new" },
  });
}

describe("A father's new passport, when his son of the same name is deleted with its number", () => {
  const father = { ...person(30), number: "Z3000001" };
  const renewed = { ...father, number: "Z3000002" };
  test.each(
    (
      [
        "left waiting",
        "taken off",
        "taken off and back",
        "saved and back",
        "from before, without a reason",
      ] as const
    ).flatMap((state) => [false, true].map((hasBirth) => ({ hasBirth, state })))
  )("stays, $state, son with a birth date: $hasBirth", async ({ hasBirth, state }) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(father)]);
    await h.drop(trip, [passportPage(renewed)]);
    const [file] = await h.waiting(trip);
    expect(file.reason.code).toBe("number_differs");
    const son = await h.traveller(trip, {
      fullName: `${father.given} ${father.surname}`,
      givenName: father.given,
      surname: father.surname,
    });
    await h.t.run((ctx) =>
      ctx.db.insert("passportDetails", {
        createdAt: Date.now(),
        createdBy: "synthetic",
        encryptedPayload: encryptPassportFields({
          number: renewed.number,
          ...(hasBirth ? { dateOfBirth: renewed.birth } : {}),
        }),
        lastFour: renewed.number.slice(-4),
        passportNumberHash: keyedHash(renewed.number),
        status: "Received",
        travellerId: son,
        updatedAt: Date.now(),
      })
    );
    if (state.startsWith("taken off")) {
      await h.markNotPassport(file.id);
    } else if (state === "saved and back") {
      await settleAsNew(h, trip);
    } else if (state.startsWith("from before")) {
      await h.t.run((ctx) => ctx.db.patch("tripPassportFiles", file.id, { reason: undefined }));
    }
    if (state.endsWith("and back")) {
      await h.undo(file.id);
      const [again] = await h.waiting(trip);
      expect(again.reason.code).toBe("number_differs");
      expect(again.reason.words).toContain("another passport number");
    }
    await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId: son });
    const kept = (await h.all("tripPassportFiles")).find(({ _id }) => _id === file.id);
    expect(kept?.storageId).toBeDefined();
    expect(kept?.givenNames).toBe(renewed.given);
  });
});

test("an iPhone photo that is refused leaves no copy, whoever sends it", async () => {
  const h = await tripHarness();
  const travellerId = await h.traveller(await h.jobCard());
  const photo = new Uint8Array(readFileSync("test-helpers/fixtures/specimen.heic"));
  const send = (who: "accounts" | "operations") =>
    h.ticking(
      h.as(who).fetch("/portal/traveller-passport", {
        body: photo,
        headers: { "X-Traveller-Id": travellerId },
        method: "POST",
      })
    );
  expect((await send("accounts")).status).toBe(403);
  await h.settle();
  expect(await h.blobs()).toEqual([]);
  expect((await send("operations")).status).toBe(200);
  await h.settle();
  expect((await h.all("passportDetails"))[0]?.storageId).toBeTruthy();
});

describe("nothing goes that came lately, and nothing of somebody else", () => {
  const OVER = { travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" };

  test("on a trip long over the older passport goes, the new one stays with the folder for 14 days", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard({ ...OVER });
    await h.drop(jobCardId, [page(1), "nothing to read"]);
    vi.setSystemTime(Date.now() + 13 * DAY);
    await h.drop(jobCardId, [page(2)]);
    const dropped = Date.now();
    await night(h, new Date(dropped + 2 * DAY).toISOString());
    const [left] = h.drive.folders().map(({ id }) => h.drive.filesIn(id));
    expect(left).toHaveLength(1);
    const kept = await h.all("passportDetails");
    expect(kept).toHaveLength(1);
    expect(await h.all("tripPassportFiles")).toMatchObject([
      { status: "done", travellerId: kept[0]?.travellerId },
    ]);
    const travellers = await h.all("travellers");
    expect(travellers.find(({ _id }) => _id === kept[0]?.travellerId)?.fullName).toContain(
      person(2).surname
    );
    await night(h, new Date(dropped + 14 * DAY + 60_000).toISOString());
    expect(await h.all("passportDetails")).toEqual([]);
    expect(h.drive.folders()).toEqual([]);
  });

  test.each(["enabled", "disabled"] as const)(
    "a picture replaced yesterday keeps an old passport (trip passports %s)",
    async (state) => {
      const h = await tripHarness();
      const jobCardId = await h.jobCard({ ...OVER });
      await h.drop(jobCardId, [page(1)]);
      await h.setControl("files.trip_passports", state);
      vi.setSystemTime(Date.now() + 20 * DAY);
      const [{ _id: travellerId }] = await h.all("travellers");
      const response = await h.as("operations").fetch("/portal/traveller-passport", {
        body: passportBytes(page(1), "png"),
        headers: { "X-Traveller-Id": travellerId },
        method: "POST",
      });
      expect(response.status).toBe(200);
      await h.settle();
      const replaced = Date.now();
      await night(h, new Date(replaced + DAY).toISOString());
      expect(await h.all("passportDetails")).toHaveLength(1);
      await night(h, new Date(replaced + 15 * DAY).toISOString());
      expect(await h.all("passportDetails")).toEqual([]);
    }
  );

  test("somebody in no group waits for the last group of the trip; people in a group for their own", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard({ ...OVER });
    await h.drop(jobCardId, [page(1), page(2)]);
    const batch = async (start: string, end: string) =>
      (
        await h.as("ops-head").mutation(api.crm.jobCards.createTravelBatch, {
          jobCardId: String(jobCardId),
          travelEndDate: end,
          travelStartDate: start,
        })
      ).id;
    const early = await batch("2026-03-01", "2026-03-10");
    await batch("2027-03-01", "2027-03-10");
    const people = await h.all("travellers");
    const grouped = people.find(({ surname }) => surname === person(2).surname);
    await h.t.run(async (ctx) => {
      if (grouped) {
        await ctx.db.patch("travellers", grouped._id, { travelBatchId: early });
      }
    });
    await night(h, "2027-02-20T19:15:00Z");
    const left = (await h.all("passportDetails")).map(({ travellerId }) => travellerId);
    expect(left).toEqual([people.find(({ _id }) => _id !== grouped?._id)?._id]);
    await night(h, "2027-07-01T19:15:00Z");
    expect(await h.all("passportDetails")).toEqual([]);
  });

  test("a passport taken off while it uploads does not come back", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    let isOnce = true;
    h.drive.state.beforeRequest = async (url) => {
      if (isOnce && url.includes("/files/session/")) {
        isOnce = false;
        const [file] = await h.all("tripPassportFiles");
        await h.as("operations").mutation(api.crm.tripPassports.notForThisTrip, {
          fileId: file._id,
          revision: file.revision,
        });
        await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
      }
    };
    await h.drop(trip, [page(1)]);
    expect(isOnce).toBe(false);
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
    await h.sweep();
    expect(await h.all("travellers")).toEqual([]);
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toEqual([]);
  });

  test("deleting one of several people with the number leaves the waiting passport", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const who = person(1);
    const typed = (givenName: string) =>
      h.t.run(async (ctx) => {
        const now = Date.now();
        const travellerId = await ctx.db.insert("travellers", {
          callingStatus: "Pending",
          createdAt: now,
          createdBy: "synthetic",
          foodPreference: "Jain",
          fullName: `${givenName} ${who.surname}`,
          givenName,
          guestType: "Employee",
          jobCardId: trip,
          paymentType: "Company Paid",
          roomType: "Twin",
          surname: who.surname,
          ticketStatus: "Pending Issue",
          updatedAt: now,
          visaRequired: false,
          visaStatus: "Not Required",
        });
        await ctx.db.insert("passportDetails", {
          createdAt: now,
          createdBy: "synthetic",
          encryptedPayload: encryptPassportFields({ number: who.number }),
          lastFour: who.number.slice(-4),
          passportNumberHash: keyedHash(who.number),
          status: "Received",
          travellerId,
          updatedAt: now,
        });
        return travellerId;
      });
    // The one who is deleted has the very name of the passport; the number may still be the other's.
    const [travellerId] = await Promise.all([typed(who.given), typed("Another")]);
    await h.drop(trip, [page(1)]);
    expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "number_on_several" } }]);
    await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId });
    await h.settle();
    expect(await h.waiting(trip)).toHaveLength(1);
    expect(await h.blobs()).toHaveLength(1);
  });

  test("deleting a mother leaves the waiting passport of her daughter, whose name comes close", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const daughter = { ...person(1), given: "ANITA", surname: "SHARMA" };
    const travellerId = await h.traveller(trip, {
      fullName: "Anita Rani Sharma",
      givenName: "Anita Rani",
      surname: "Sharma",
    });
    await h.t.run((ctx) =>
      ctx.db.insert("passportDetails", {
        createdAt: Date.now(),
        createdBy: "synthetic",
        encryptedPayload: encryptPassportFields({
          dateOfBirth: "1950-01-01",
          number: daughter.number,
        }),
        lastFour: daughter.number.slice(-4),
        passportNumberHash: keyedHash(daughter.number),
        status: "Received",
        travellerId,
        updatedAt: Date.now(),
      })
    );
    await h.drop(trip, [passportPage(daughter)]);
    expect(await h.waiting(trip)).toHaveLength(1);
    await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId });
    await h.settle();
    expect(await h.waiting(trip)).toHaveLength(1);
    expect(await h.blobs()).toHaveLength(1);
  });
});

test("the question before a Job Card is deleted hears of a folder only when one goes with it", async () => {
  const h = await tripHarness();
  const jobCardId = await h.jobCard({});
  const asked = (who: "ops-head" | "tm", id = String(jobCardId)) =>
    h.as(who).query(api.crm.jobCards.hasTripFolder, { jobCardId: id });
  const folder = (fields: { folderId?: string; server?: string; status: "gone" | "ready" }) =>
    h.t.run(async (ctx) => {
      for (const row of await ctx.db.query("tripPassportFolders").collect()) {
        await ctx.db.delete("tripPassportFolders", row._id);
      }
      await ctx.db.insert("tripPassportFolders", {
        accountEmail: ACCOUNT,
        attempts: 0,
        createdAt: 1,
        jobCardId,
        updatedAt: 1,
        ...fields,
      });
    });
  expect(await asked("ops-head")).toBe(false);
  await folder({ folderId: "folder-1", status: "ready" });
  expect(await asked("ops-head")).toBe(true);
  // One a person binned already, and one of another server, do not go with the Job Card.
  await folder({ folderId: "folder-1", status: "gone" });
  expect(await asked("ops-head")).toBe(false);
  await folder({ folderId: "folder-1", server: "https://other.example", status: "ready" });
  expect(await asked("ops-head")).toBe(false);
  expect(await asked("ops-head", "no such id")).toBe(false);
  await expect(asked("tm")).rejects.toThrow("FORBIDDEN");
});
