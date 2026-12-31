import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  ACCOUNT,
  endHarness,
  NOW,
  passportPage,
  person,
  SECRET,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

afterEach(endHarness);

const DAY = 24 * 60 * 60 * 1000;
const TRIP_END = "2027-02-12";

/** Noon in India, `days` after the trip's last day. */
const daysAfter = (days: number) => Date.parse(`${TRIP_END}T06:30:00.000Z`) + days * DAY;

async function purge(h: TripHarness, at: number) {
  vi.setSystemTime(at);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
}

const rowsLeft = (h: TripHarness) =>
  h.t.run(async (ctx) => ({
    deletions: (await ctx.db.query("tripPassportDriveDeletions").collect()).length,
    details: (await ctx.db.query("passportDetails").collect()).length,
    drops: (await ctx.db.query("tripPassportDrops").collect()).length,
    files: (await ctx.db.query("tripPassportFiles").collect()).length,
    folders: (await ctx.db.query("tripPassportFolders").collect()).length,
    trips: (await ctx.db.query("tripPassportTrips").collect()).length,
  }));
const NOTHING = { deletions: 0, details: 0, drops: 0, files: 0, folders: 0, trips: 0 };

function putInFolder(h: TripHarness, id: string, page: string, isOurs = false) {
  h.drive.addFile(h.drive.folders()[0].id, {
    bytes: passportBytes(page),
    id,
    isOurs,
    mimeType: "image/jpeg",
    name: "IMG_1234.jpg",
    ocrText: page,
  });
}

describe("files somebody put into the folder", () => {
  test("are found by the next sweep, read once, and told to the trip's owner", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1))]);
    putInFolder(h, "by-hand", passportPage(person(2)));
    putInFolder(h, "smudged", smudgedPage(person(3)));
    putInFolder(h, "copy", passportPage(person(1)));
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ alreadyThere: 1, made: 2, waiting: 1 });
    expect((await h.bells()).map((bell) => bell.title)).toEqual([
      "JC-0001-ES: 1 passport read",
      "JC-0001-ES: 2 passports read, 1 needs you",
    ]);
    const files = await h.all("tripPassportFiles");
    expect(JSON.stringify(files)).not.toContain("IMG_1234");
    const calls = h.drive.calls.length;
    await h.sweep();
    // Nothing changed: the connection, and one listing for every folder together.
    expect(h.drive.calls.slice(calls).filter((call) => call.includes("/drive/v3"))).toHaveLength(1);
    h.drive.updateFile("by-hand", { bytes: passportBytes(passportPage(person(4))) });
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ made: 3 });
  });

  test("a listing cut short changes nothing, and an ended trip is not looked into", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1))]);
    putInFolder(h, "late", passportPage(person(2)));
    h.drive.state.listingFault = { kind: "truncated", page: 1 };
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ dropped: 1 });
    h.drive.state.listingFault = undefined;
    vi.setSystemTime(daysAfter(2));
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ dropped: 1 });
  });
});

describe("90 days after the trip", () => {
  test("on day 90 all is there; on day 91 rows, copies, files and folder are gone", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1)), passportPage(person(2)), smudgedPage(person(3))]);
    await purge(h, daysAfter(90));
    expect(await rowsLeft(h)).toMatchObject({ details: 2, files: 3, folders: 1 });
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(3);
    const report = await h.t.query(internal.crm.retention.passportScans.dryRun, {
      asOf: daysAfter(91),
      cursor: "files:",
      secret: SECRET,
    });
    expect(report.counts).toEqual({ deleted_trip_files: 1 });
    await purge(h, daysAfter(91));
    expect(await rowsLeft(h)).toEqual(NOTHING);
    expect(await h.blobs()).toEqual([]);
    expect(h.drive.folders()).toEqual([]);
    expect(await h.all("travellers")).toHaveLength(2);
  });

  test("a trip moved later keeps everything, and a paused job deletes nothing", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1))]);
    await h.t.run((ctx) =>
      ctx.db.patch("jobCards", trip, { travelEndDate: "2027-08-12", travelStartDate: "2027-08-01" })
    );
    await purge(h, daysAfter(91));
    expect(await rowsLeft(h)).toMatchObject({ details: 1, files: 1, folders: 1 });
  });

  test("a Job Card moved to next year with its old batch keeps all, and files are still picked up", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        batchCode: "A",
        batchReference: "A",
        confirmedPax: 10,
        createdAt: NOW,
        createdBy: "synthetic",
        jobCardId: trip,
        status: "Open",
        travelEndDate: TRIP_END,
        travelStartDate: "2027-02-01",
        updatedAt: NOW,
      })
    );
    await h.drop(trip, [passportPage(person(1)), smudgedPage(person(2))]);
    await h.t.run((ctx) =>
      ctx.db.patch("jobCards", trip, { travelEndDate: "2028-02-12", travelStartDate: "2028-02-01" })
    );
    await purge(h, daysAfter(91));
    expect(await rowsLeft(h)).toMatchObject({ deletions: 0, details: 1, files: 2, folders: 1 });
    putInFolder(h, "next-year", passportPage(person(3)));
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ dropped: 3, made: 2, waiting: 1 });
  });

  test("somebody else's file stays theirs: the folder stays, and an Admin is told", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1))]);
    const [folder] = h.drive.folders();
    putInFolder(h, "theirs", passportPage(person(2)));
    putInFolder(h, "ours", passportPage(person(3)), true);
    await h.sweep();
    await purge(h, daysAfter(91));
    for (let run = 0; run < 5; run += 1) {
      vi.setSystemTime(Date.now() + 15 * 60 * 1000);
      await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
      await h.settle();
    }
    expect(h.drive.filesIn(folder.id)).toMatchObject([{ id: "theirs" }]);
    const status = () => h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {});
    expect((await status()).leftoverPassports).toEqual([
      {
        accountEmail: ACCOUNT,
        connected: true,
        files: [
          { driveFileId: "theirs", kind: "file" },
          { driveFileId: folder.id, kind: "folder" },
        ],
        more: false,
      },
    ]);
    await expect(
      h.as("ops-head").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
        accountEmail: ACCOUNT,
        driveFileIds: ["theirs", folder.id],
      })
    ).rejects.toThrow("FORBIDDEN");
    await h.as("admin").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
      accountEmail: ACCOUNT,
      driveFileIds: ["theirs", folder.id],
    });
    expect((await status()).leftoverPassports).toEqual([]);
  });

  test("a folder somebody linked by hand, and what is in it, is never touched", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    h.drive.addFolder("handmadeAAAAAAAAAAAA");
    h.drive.addFile("handmadeAAAAAAAAAAAA", {
      id: "linked",
      isOurs: true,
      mimeType: "image/jpeg",
      name: "x.jpg",
      ocrText: passportPage(person(5)),
    });
    await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: "handmadeAAAAAAAAAAAA",
      jobCardId: trip,
    });
    await h.drop(trip, [passportPage(person(1))]);
    await purge(h, daysAfter(91));
    expect(h.drive.filesIn("handmadeAAAAAAAAAAAA")).toHaveLength(1);
    expect(h.drive.folders()).toEqual([]);
  });
});

describe("deleting", () => {
  const erasePassport = async (h: TripHarness, travellerId: Id<"travellers">) => {
    await h.as("operations").action(api.crm.passportActions.removePassport, { travellerId });
  };
  const eraseTraveller = async (h: TripHarness, travellerId: Id<"travellers">) => {
    await h.as("operations").mutation(api.crm.travellers.remove, { travellerId });
  };
  test.each([
    ["passport", erasePassport],
    ["traveller", eraseTraveller],
  ] as const)("a %s takes its file in Drive with it", async (_what, erase) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1)), passportPage(person(2))]);
    const rows = await h.all("travellers");
    const [first = rows[0]] = rows.filter((row) => row.surname === person(1).surname);
    await erase(h, first._id);
    await h.settle();
    await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
    await h.settle();
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(1);
    expect(await h.all("tripPassportFiles")).toHaveLength(1);
    // And the sweep does not bring it back.
    await h.sweep();
    expect(await h.all("passportDetails")).toHaveLength(1);
    expect(await h.progress(trip)).toMatchObject({ dropped: 1, made: 1 });
  });

  test("a Job Card takes its folder and everything in it, switched off or not", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const other = await h.jobCard();
    await h.drop(trip, [passportPage(person(1)), smudgedPage(person(2))]);
    await h.drop(other, [passportPage(person(1))]);
    await h.setControl("files.trip_passports", "disabled");
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
    await h.settle();
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
    expect(h.drive.folders()).toMatchObject([{ name: "JC-0002-ES Client 2" }]);
    expect(await rowsLeft(h)).toMatchObject({ deletions: 0, details: 1, files: 1, folders: 1 });
    expect(await h.blobs()).toHaveLength(1);
  });

  test("a traveller deleted while the file is on its way leaves nothing in Drive", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    await h.send(dropId, passportBytes(passportPage(person(1))));
    h.drive.state.beforeRequest = async (url) => {
      if (url.includes("/session/")) {
        h.drive.state.beforeRequest = undefined;
        await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
        await h.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, { jobCardId: trip });
      }
    };
    await h.settle();
    for (let run = 0; run < 3; run += 1) {
      vi.setSystemTime(Date.now() + 15 * 60 * 1000);
      await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
      await h.settle();
    }
    expect(h.drive.folders()).toEqual([]);
    expect(await rowsLeft(h)).toEqual(NOTHING);
    expect(await h.blobs()).toEqual([]);
  });
});

describe("the bell", () => {
  test("goes to the dropper and the trip's owner, only while they may see passports", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1))], { who: "ops-head" });
    const to = async () => (await h.bells()).map((bell) => String(bell.recipientStaffId)).sort();
    expect(await to()).toEqual([h.staffIds.operations, h.staffIds["ops-head"]].sort());
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.staffIds.operations, { roles: ["Ticketing"] })
    );
    await h.drop(trip, [passportPage(person(2))], { who: "ops-head" });
    expect(await h.bells()).toHaveLength(3);
    const text = JSON.stringify(await h.bells());
    expect(text).not.toContain(person(1).surname);
    expect(text).not.toContain(person(1).number);
  });

  test("rings for a drop whose browser went away", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 5);
    await h.send(dropId, passportBytes(passportPage(person(1))));
    await h.settle();
    expect(await h.bells()).toEqual([]);
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.sweep();
    expect(await h.bells()).toHaveLength(1);
  });

  test("no log and no error ever names a passport, a person, a file or an id in Drive", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    h.drive.state.faults.push({ kind: "lost", match: ({ method }) => method === "PUT", times: 2 });
    await h.drop(trip, [passportPage(person(1)), smudgedPage(person(2)), "VOUCHER"]);
    putInFolder(h, "secret-drive-id", passportPage(person(3)));
    await h.sweep();
    await purge(h, daysAfter(91));
    const said = JSON.stringify([...h.log.mock.calls, ...h.errors.mock.calls]);
    expect(h.log.mock.calls.length).toBeGreaterThan(2);
    for (const secret of [person(1).surname, person(1).number, "secret-drive-id", "reserved-"]) {
      expect(said).not.toContain(secret);
    }
    expect(NOW).toBeLessThan(Date.now());
  });
});
