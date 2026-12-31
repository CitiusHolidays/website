import { afterEach, describe, expect, test, vi } from "vitest";
import { stubServer } from "../../test-helpers/fakeGoogleDrive";
import {
  ACCOUNT,
  endHarness,
  passportPage,
  person,
  SECRET,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { encryptPassportFields, keyedHash } from "../lib/encryption";
import { SCHEDULED_JOBS } from "../operationalScheduledJobs";
import { OPERATIONAL_CONTROL_CATALOG } from "./lib/operationalControls";

/** What somebody changed lately, what may be another's, and what another server made. */

afterEach(endHarness);

const page = (index: number) => passportPage(person(index));
const DAY = 24 * 60 * 60 * 1000;
const OVER = { travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" };

/** The clean up of the night that many days later, and everything it starts. */
async function nightAfter(h: TripHarness, days: number) {
  vi.setSystemTime(Date.now() + days * DAY);
  await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  await h.settle();
  // As the job every 15 minutes does.
  await h.t.action(internal.crm.tripPassportActions.cleanDrive, {});
}
const left = async (h: TripHarness) => ({
  files: h.drive.folders().flatMap(({ id }) => h.drive.filesIn(id)).length,
  passports: (await h.all("passportDetails")).length,
});

describe("14 days after somebody was changed", () => {
  const batch = (h: TripHarness, jobCardId: Id<"jobCards">, dates: typeof OVER) =>
    h.t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        batchCode: "B01",
        batchReference: "Synthetic / B01",
        confirmedPax: 1,
        createdAt: Date.now(),
        createdBy: "synthetic",
        jobCardId,
        status: "Closed",
        updatedAt: Date.now(),
        ...dates,
      })
    );

  test("moved by mistake into a group that came home long ago, an old passport can be saved", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard({ ...OVER });
    const [over, next] = await Promise.all([
      batch(h, jobCardId, OVER),
      batch(h, jobCardId, { travelEndDate: "2027-02-12", travelStartDate: "2027-02-01" }),
    ]);
    await h.drop(jobCardId, [page(1)], { travelBatchId: next });
    vi.setSystemTime(Date.now() + 20 * DAY);
    const [guest] = await h.all("travellers");
    await h.as("ops-head").mutation(api.crm.travellers.update, {
      travelBatchId: over,
      travellerId: guest._id,
    });
    await nightAfter(h, 1);
    expect(await left(h)).toEqual({ files: 1, passports: 1 });
    await nightAfter(h, 12);
    expect(await left(h)).toEqual({ files: 1, passports: 1 });
    await nightAfter(h, 2);
    expect(await left(h)).toEqual({ files: 0, passports: 0 });
  });

  test("a passport checked yesterday on a trip long over stays, with its file and folder; the others go", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard({ ...OVER });
    await h.drop(jobCardId, [page(1), page(2)]);
    vi.setSystemTime(Date.now() + 20 * DAY);
    const [checked] = await h.all("passportDetails");
    await h.t.run((ctx) =>
      ctx.db.patch("passportDetails", checked._id, { checkedAt: Date.now(), updatedAt: Date.now() })
    );
    const report = await h.t.action(internal.crm.retention.reports.summarize, {
      asOf: Date.now() + DAY,
      job: "purge_passport_scans",
      secret: SECRET,
    });
    expect(report.counts).toMatchObject({
      deleted: 1,
      kept_passport_new: 1,
      kept_passport_new_trip_files: 1,
      kept_passport_new_trip_folders: 1,
    });
    await nightAfter(h, 1);
    expect(await left(h)).toEqual({ files: 1, passports: 1 });
    expect((await h.all("passportDetails"))[0]._id).toBe(checked._id);
    expect(h.drive.folders()).toHaveLength(1);
    await nightAfter(h, 14);
    expect(await left(h)).toEqual({ files: 0, passports: 0 });
    expect(h.drive.folders()).toEqual([]);
  });

  test("no timer, count or room moves the time, so a normal trip goes on its day", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.drop(jobCardId, [page(1), page(2)]);
    await h
      .as("ops-head")
      .mutation(api.crm.ops.createHotel, { jobCardId, name: "Synthetic Palace" });
    await h.settle();
    const times = async () => ({
      files: (await h.all("tripPassportFiles")).map(({ updatedAt }) => updatedAt),
      passports: (await h.all("passportDetails")).map(({ updatedAt }) => updatedAt),
      people: (await h.all("travellers")).map(({ updatedAt }) => updatedAt),
    });
    const before = await times();
    for (const { key } of OPERATIONAL_CONTROL_CATALOG) {
      await h.setControl(key, "enabled");
    }
    // Before the trip, on it, and a few days before its passports go.
    for (const day of ["2027-02-01", "2027-02-20", "2027-05-10"]) {
      vi.setSystemTime(Date.parse(`${day}T06:00:00Z`));
      for (const job of SCHEDULED_JOBS) {
        await h.t.action(internal.operationalScheduledJobs.run, { job });
      }
      await h.t.mutation(internal.crm.tripCounts.rebuildAll, {});
      await h.t.mutation(internal.crm.roomFill.fillOpenTrips, {});
      await h.sweep();
    }
    expect(await times()).toEqual(before);
    vi.setSystemTime(Date.parse("2027-05-12T19:15:00Z"));
    await nightAfter(h, 0);
    expect(await left(h)).toEqual({ files: 2, passports: 2 });
    await nightAfter(h, 1);
    expect(await left(h)).toEqual({ files: 0, passports: 0 });
  });
});

describe("a father and his son with the very same name", () => {
  const son = person(1);
  const page1 = page(1);
  test.each([
    ["the details differ", page1],
    ["its check digits are wrong", page1.slice(0, -1) + String((Number(page1.slice(-1)) + 1) % 10)],
  ])("the son's waiting passport stays when the father goes (%s)", async (_why, sonPage) => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const father = await h.traveller(trip, {
      fullName: `${son.given} ${son.surname}`,
      givenName: son.given,
      surname: son.surname,
    });
    // The son's number, typed on the father with the father's own birth date.
    await h.t.run((ctx) =>
      ctx.db.insert("passportDetails", {
        createdAt: Date.now(),
        createdBy: "synthetic",
        encryptedPayload: encryptPassportFields({ dateOfBirth: "1931-01-01", number: son.number }),
        lastFour: son.number.slice(-4),
        passportNumberHash: keyedHash(son.number),
        status: "Received",
        travellerId: father,
        updatedAt: Date.now(),
      })
    );
    await h.drop(trip, [sonPage]);
    expect(await h.waiting(trip)).toHaveLength(1);
    await h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId: father });
    await h.settle();
    expect(await h.waiting(trip)).toHaveLength(1);
    expect(await left(h)).toMatchObject({ files: 1 });
  });
});

describe("what this server cannot claim is listed for the Admin, never forgotten", () => {
  const listed = async (h: TripHarness) =>
    (await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {}))
      .leftoverPassports;

  test("live's address changed: a deleted trip's passports and folder are on the list", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [page(1), page(2)]);
    vi.stubEnv("CONVEX_SITE_URL", "https://new-address.citius.test");
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
    await h.settle();
    await h.sweep();
    expect(await left(h)).toEqual({ files: 2, passports: 0 });
    const [row, ...more] = await listed(h);
    expect(more).toEqual([]);
    expect(row).toMatchObject({ accountEmail: ACCOUNT, madeBy: "synthetic.convex.site" });
    const there = h.drive
      .folders()
      .flatMap(({ id }) => [id, ...h.drive.filesIn(id).map((file) => file.id)]);
    expect(row.files.map(({ driveFileId }) => driveFileId).sort()).toEqual(there.sort());
    expect(
      await h.as("admin").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
        accountEmail: ACCOUNT,
        driveFileIds: there,
      })
    ).toEqual({ cleared: 3 });
    expect(await listed(h)).toEqual([]);
  });

  test("it changed while deletions waited: those are on the list as well", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [page(1)]);
    h.drive.state.invalidGrant = true;
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
    vi.stubEnv("CONVEX_SITE_URL", "https://new-address.citius.test");
    h.drive.state.invalidGrant = false;
    await h.settle();
    expect(await left(h)).toMatchObject({ files: 1 });
    expect((await listed(h)).flatMap(({ files }) => files)).toHaveLength(2);
  });

  test("a temporary copy made under live's old address is on live's list, and on no other server's", async () => {
    const h = await tripHarness();
    await h.t.run((ctx) =>
      ctx.db.insert("passportNameScanTempDocs", {
        accountEmail: ACCOUNT,
        attempts: 0,
        createdAt: Date.now(),
        driveFileId: "old-copy",
        exhausted: false,
        generation: 1,
        nextAttemptAt: Date.now(),
        server: "old-address.convex.site",
      })
    );
    const temporary = async () =>
      (await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {}))
        .leftoverTempDocs;
    expect(await temporary()).toMatchObject([{ accountEmail: ACCOUNT, count: 1 }]);
    stubServer(vi.stubEnv, "development");
    expect(await temporary()).toEqual([]);
  });

  /** A deleted trip that another server made, as the Admin of this kind of server sees it. */
  async function ofAnotherServer(kind: "live" | "other" | "unknown") {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [page(1)]);
    vi.stubEnv("CONVEX_SITE_URL", "https://copy.convex.site");
    if (kind !== "live") {
      stubServer(vi.stubEnv, "development");
    }
    if (kind === "unknown") {
      vi.stubEnv("VERCEL_ENV", "");
    }
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
    await h.settle();
    expect(await left(h)).toMatchObject({ files: 1 });
    const [row] = await listed(h);
    const press = () =>
      h.as("admin").mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
        accountEmail: ACCOUNT,
        driveFileIds: row.files.map(({ driveFileId }) => driveFileId),
      });
    return { h, press, row };
  }

  test("on live the Admin deletes them by hand and says so", async () => {
    const { h, press, row } = await ofAnotherServer("live");
    expect(row).not.toHaveProperty("leaveThem");
    expect(await press()).toEqual({ cleared: 2 });
    expect(await listed(h)).toEqual([]);
  });

  test.each([
    ["other", "This is not the live server."],
    ["unknown", "This server cannot tell whether it is the live one."],
  ] as const)(
    "anywhere else (%s) they stay in Drive, and the press is refused",
    async (kind, which) => {
      const { h, press, row } = await ofAnotherServer(kind);
      const words = `${which} Leave these in Drive: they belong to another server.`;
      expect(row).toMatchObject({ leaveThem: words, madeBy: "synthetic.convex.site" });
      await expect(press()).rejects.toThrow(words);
      expect(await listed(h)).toEqual([row]);
    }
  );

  test("a test server with a copy of live's data lists live's passports as live's", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [page(1)]);
    await h.t.run(async (ctx) => {
      const [file, folder] = await Promise.all([
        ctx.db.query("tripPassportFiles").first(),
        ctx.db.query("tripPassportFolders").first(),
      ]);
      if (file && folder) {
        await ctx.db.patch("tripPassportFiles", file._id, { driveServer: undefined });
        await ctx.db.patch("tripPassportFolders", folder._id, { server: undefined });
      }
    });
    stubServer(vi.stubEnv, "development");
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: trip });
    await h.settle();
    expect(await left(h)).toMatchObject({ files: 1 });
    expect(await listed(h)).toMatchObject([{ madeBy: "live" }]);
  });
});
