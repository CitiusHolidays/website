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
import { readPassportPayload } from "./passportDetailsWrite";

afterEach(endHarness);

const FATHER = { birth: "1960-03-04", given: "RAM KUMAR", number: "Z1000001", surname: "SHARMA" };
const SON = { birth: "1990-07-08", given: "RAM KUMAR", number: "Z2000002", surname: "SHARMA" };

const names = async (h: TripHarness) =>
  (await h.all("travellers")).map((row) => row.fullName).sort();

const detailsOf = (h: TripHarness, travellerId: Id<"travellers">) =>
  h.t.run(async (ctx) => {
    const row = await ctx.db
      .query("passportDetails")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique();
    return row && { fields: await readPassportPayload(row.encryptedPayload), row };
  });

const want = (h: TripHarness, jobCardId: Id<"jobCards">) =>
  h.t.mutation(internal.crm.tripPassportFolders.want, { jobCardId });

const isFolderCall = ({ method, path }: { method: string; path: string }) =>
  method === "POST" && path === "/drive/v3/files";

describe("a drop of passports", () => {
  test("40 files: 35 travellers without a click, 3 doubtful and 1 other page waiting, nobody twice", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const clear = Array.from({ length: 35 }, (_, index) => passportPage(person(index)));
    // A second photo of the first person: another file, the same passport.
    const again = `${passportPage(person(0))}\nsecond photo`;
    const doubtful = [35, 36, 37].map((index) => smudgedPage(person(index)));
    await h.drop(trip, [...clear, again, ...doubtful, "HOTEL VOUCHER\nBreakfast included"]);

    const travellers = await h.all("travellers");
    expect(travellers).toHaveLength(35);
    expect(new Set(travellers.map((row) => row.fullName)).size).toBe(35);
    expect(await h.progress(trip)).toMatchObject({
      alreadyThere: 1,
      completed: 0,
      dropped: 40,
      failed: 0,
      made: 35,
      processing: 0,
      waiting: 4,
    });
    const reasons = (await h.waiting(trip)).map((row) => row.reason.code).sort();
    expect(reasons).toEqual([
      "check_digits_wrong",
      "check_digits_wrong",
      "check_digits_wrong",
      "no_passport_found",
    ]);
    // Everything stays unchecked, and what a passport does not tell is marked as not recorded.
    expect(new Set(travellers.map((row) => row.passportCheckStatus))).toEqual(new Set(["pending"]));
    expect(travellers[0]).toMatchObject({
      hasPassportScan: true,
      isMinor: false,
      notRecordedFields: ["foodPreference", "guestType", "paymentType", "roomType", "visaRequired"],
      passportStatus: "Received",
    });
    const bells = await h.bells();
    expect(bells.map((bell) => bell.title)).toEqual(["JC-0001-ES: 36 passports read, 4 need you"]);
    expect(await h.t.run((ctx) => ctx.db.query("notificationEmailOutbox").collect())).toEqual([]);
    // The folder holds every file under a tidy name; storage holds ciphertext only.
    const [folder] = h.drive.folders();
    expect(folder).toMatchObject({ name: "JC-0001-ES Client 1" });
    const inDrive = h.drive.filesIn(folder.id).map((file) => file.name);
    expect(inDrive).toHaveLength(40);
    expect(inDrive.filter((name) => name === "Passport.jpg")).toHaveLength(4);
    expect(inDrive).toContain("SUAAOAAOAA Giaaoaaoaa.jpg");
    const blobs = await h.blobs();
    expect(blobs.length).toBeGreaterThan(0);
    expect(blobs.filter((text) => text.includes("OCR:"))).toEqual([]);
    expect(h.drive.liveTempDocs()).toEqual([]);
  }, 60_000);
});

describe("the trip's folder", () => {
  test("a reply lost and a retry make one folder", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    h.drive.state.faults.push({ kind: "lost", match: isFolderCall, times: 1 });
    await want(h, trip);
    await h.settle();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    await h.sweep();
    expect(h.drive.folders()).toMatchObject([
      { accountEmail: ACCOUNT, name: "JC-0001-ES Client 1" },
    ]);
    expect(await h.progress(trip)).toMatchObject({ folder: "ready" });
  });

  test("two passes side by side make one folder", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.t.run((ctx) =>
      ctx.db.insert("tripPassportFolders", {
        attempts: 0,
        createdAt: NOW,
        jobCardId: trip,
        nextAttemptAt: NOW,
        status: "waiting",
        updatedAt: NOW,
      })
    );
    const page = passportPage(person(1));
    const dropId = await h.startDrop(trip, 1);
    await h.send(dropId, passportBytes(page));
    await Promise.all([
      h.t.action(internal.crm.tripPassportActions.tendFolders, {}),
      h.t.action(internal.crm.tripPassportActions.tendFolders, {}),
      h.settle(),
    ]);
    await h.settle();
    expect(h.drive.folders()).toHaveLength(1);
  });

  test("follows the client's name, and never holds up the Job Card", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await want(h, trip);
    await h.settle();
    await h
      .as("ops-head")
      .mutation(api.crm.jobCards.update, { clientName: "New client", jobCardId: trip });
    await h.settle();
    expect(h.drive.folders()).toMatchObject([{ name: "JC-0001-ES New client" }]);
    h.drive.state.faults.push({ kind: "refused", match: () => true, times: 1000 });
    await h
      .as("ops-head")
      .mutation(api.crm.jobCards.update, { clientName: "Third name", jobCardId: trip });
    await h.settle();
    h.drive.state.faults.length = 0;
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
    await h.sweep();
    expect(h.drive.folders()).toMatchObject([{ name: "JC-0001-ES Third name" }]);
  });

  test("a Job Card made from a confirmed order asks for its folder", async () => {
    const h = await tripHarness();
    const queryId = await h.t.run(async (ctx) => {
      const id = await ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Order Confirmed",
        createdAt: NOW,
        createdBy: "accounts",
        paxCount: 10,
        queryCode: "Q-1",
        queryType: "MICE",
        salesStatus: "Order Confirmed",
        travelType: "Domestic Travel",
        updatedAt: NOW,
      });
      const proposalId = await ctx.db.insert("proposals", {
        clientName: "Acme",
        createdAt: NOW,
        createdBy: "accounts",
        itinerarySummary: "Goa",
        preparedBy: "accounts",
        proposalCode: "P-1",
        queryId: id,
        sellingPrice: 1,
        status: "Sent",
        updatedAt: NOW,
      });
      const confirmedOfferId = await ctx.db.insert("confirmedOffers", {
        airfarePerPax: 1,
        confirmedPax: 10,
        createdAt: NOW,
        createdBy: "accounts",
        landCostPerPax: 1,
        profitPerPax: 1,
        proposalId,
        queryId: id,
        sellingPricePerPax: 3,
        travelStartDate: "2027-05-02",
        updatedAt: NOW,
        visaCostPerPax: 1,
      });
      await ctx.db.patch("queries", id, { confirmedOfferId });
      return id;
    });
    const { id, jobCode } = await h
      .as("accounts")
      .mutation(api.crm.jobCards.createFromQuery, { confirmedPax: 10, queryId });
    // Dates typed with a wrong year delete nothing for 14 days, also on a new Job Card.
    expect(await h.t.run((ctx) => ctx.db.get("jobCards", id))).toMatchObject({
      tripEndMovedAt: expect.any(Number),
    });
    await h.settle();
    expect(h.drive.folders()).toMatchObject([{ name: `${jobCode} Acme` }]);
  });

  test("says whether passports can be taken, before anybody drops one", async () => {
    const h = await tripHarness();
    const answer = () => h.as("ops-head").query(api.crm.tripPassports.getAvailability, {});
    expect(await answer()).toEqual({ isConnected: true, isOn: true });
    await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
    expect(await answer()).toEqual({ isConnected: false, isOn: true });
  });

  test("waits while Drive is away, and catches up once it is connected", async () => {
    const h = await tripHarness({ drive: "off" });
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(person(1))]);
    expect(await h.progress(trip)).toMatchObject({ folder: "waiting", processing: 1 });
    await h.connect();
    await h.settle();
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.sweep();
    expect(await h.progress(trip)).toMatchObject({ folder: "ready", made: 1, processing: 0 });
  });

  test("another account: open trips get a new folder there, ended ones and the old folder stay", async () => {
    const h = await tripHarness();
    const open = await h.jobCard();
    const ended = await h.jobCard({ travelEndDate: "2026-12-20", travelStartDate: "2026-12-10" });
    await want(h, open);
    await want(h, ended);
    await h.settle();
    await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
    await h.connect("second@citius.example");
    await h.settle();
    const folders = h.drive.folders().map(({ accountEmail, name }) => `${accountEmail} ${name}`);
    expect(folders.sort()).toEqual([
      `${ACCOUNT} JC-0001-ES Client 1`,
      `${ACCOUNT} JC-0002-ES Client 2`,
      "second@citius.example JC-0001-ES Client 1",
    ]);
    await h.drop(open, [passportPage(person(1))]);
    expect(await h.progress(open)).toMatchObject({ made: 1 });
    // The first account again: its folder is used again, and no third one appears.
    await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
    await h.connect();
    await h.settle();
    await h.drop(open, [passportPage(person(2))]);
    expect(h.drive.folders()).toHaveLength(3);
    expect(await h.progress(open)).toMatchObject({ made: 2 });
  });

  test("a folder somebody put in the bin is replaced, and the file goes to the new one", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await want(h, trip);
    await h.settle();
    const [first] = h.drive.folders();
    h.drive.binFolder(first.id);
    await h.drop(trip, [passportPage(person(1))]);
    expect(await h.progress(trip)).toMatchObject({ made: 1 });
    const second = h.drive.folders().find((folder) => !folder.trashed);
    expect(h.drive.filesIn(second?.id ?? "")).toHaveLength(1);
  });

  test("the backfill counts first, then asks for open trips only", async () => {
    const h = await tripHarness();
    await h.jobCard();
    await h.jobCard({ travelEndDate: undefined, travelStartDate: undefined });
    await h.jobCard({ travelEndDate: "2026-12-20", travelStartDate: "2026-12-10" });
    const run = (dryRun: boolean) =>
      h.t.action(internal.crm.tripPassportFolders.backfill, { dryRun, secret: SECRET });
    expect(await run(true)).toEqual({ already: 0, ended: 1, isDone: true, scanned: 3, wanted: 2 });
    await h.sweep();
    expect(h.drive.folders()).toHaveLength(0);
    expect(await run(false)).toMatchObject({ wanted: 2 });
    await h.sweep();
    expect(h.drive.folders()).toHaveLength(2);
    expect(await run(true)).toMatchObject({ already: 2, wanted: 0 });
    await expect(
      h.t.action(internal.crm.tripPassportFolders.backfill, { dryRun: true, secret: "wrong" })
    ).rejects.toThrow();
  });
});

describe("whose passport it is", () => {
  test("father and son with one name and two numbers are two people", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(FATHER), passportPage(SON)]);
    expect(await names(h)).toEqual(["RAM KUMAR SHARMA", "RAM KUMAR SHARMA"]);
    const births = await Promise.all(
      (await h.all("travellers")).map(
        async (row) => (await detailsOf(h, row._id))?.fields?.dateOfBirth
      )
    );
    expect(births.sort()).toEqual([FATHER.birth, SON.birth]);
  });

  test("one listed name, two passports in it: the second waits", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.traveller(trip, { fullName: "Ram Kumar Sharma" });
    await h.drop(trip, [passportPage(FATHER), passportPage(SON)]);
    expect(await h.all("travellers")).toHaveLength(1);
    expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "same_name_two_passports" } }]);
  });

  test("twins with names a letter apart never merge", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const twin = { birth: "1999-01-02", number: "Z3000003", surname: "VERMA" };
    await h.drop(trip, [
      passportPage({ ...twin, given: "ANISHA" }),
      passportPage({ ...twin, given: "ANISHKA", number: "Z4000004" }),
    ]);
    expect(await h.all("travellers")).toHaveLength(1);
    expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "similar_name" } }]);
  });

  test("a typed traveller is completed, and everything typed stays", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const typed = await h.traveller(trip, { fullName: "Sharma Ram Kumar", gender: "Other" });
    await h.drop(trip, [passportPage(FATHER)]);
    const [row] = await h.all("travellers");
    expect(row).toMatchObject({
      _id: typed,
      foodPreference: "Jain",
      fullName: "Sharma Ram Kumar",
      gender: "Other",
      givenName: "RAM KUMAR",
      hasPassportScan: true,
      passportCheckStatus: "pending",
      surname: "SHARMA",
    });
    expect(row.notRecordedFields).toBeUndefined();
    expect((await detailsOf(h, typed))?.fields).toMatchObject({ number: FATHER.number });
  });

  test("another birth date typed by staff waits, and stays as typed", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage({ ...FATHER, birth: "1961-03-04" })]);
    const [row] = await h.all("travellers");
    // As staff would leave it: their own decision on the details, not the passport's.
    const details = await detailsOf(h, row._id);
    await h.t.run(async (ctx) => {
      if (details) {
        await ctx.db.patch("passportDetails", details.row._id, {
          checkRevision: (details.row.checkRevision ?? 0) + 5,
        });
      }
    });
    await h.drop(trip, [passportPage({ ...FATHER, number: "Z9999999" })]);
    expect(await h.waiting(trip)).toMatchObject([
      {
        candidates: [{ id: row._id }],
        reason: { code: "birth_date_differs" },
      },
    ]);
    expect((await detailsOf(h, row._id))?.fields?.dateOfBirth).toBe("1961-03-04");
  });

  test("two readings of one passport at the same moment make one traveller", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(
      trip,
      Array.from({ length: 6 }, (_, index) => `${passportPage(FATHER)}\nphoto ${index}`)
    );
    expect(await names(h)).toEqual(["RAM KUMAR SHARMA"]);
    expect(await h.progress(trip)).toMatchObject({ alreadyThere: 5, made: 1 });
  });

  test("several travel batches: the drop says which, or it waits", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const [first] = await h.t.run((ctx) =>
      Promise.all(
        ["A", "B"].map((batchReference) =>
          ctx.db.insert("travelBatches", {
            batchCode: batchReference,
            batchReference,
            confirmedPax: 10,
            createdAt: NOW,
            createdBy: "synthetic",
            jobCardId: trip,
            status: "Open",
            travelEndDate: "2027-02-12",
            travelStartDate: "2027-02-01",
            updatedAt: NOW,
          })
        )
      )
    );
    await h.drop(trip, [passportPage(person(1))]);
    expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "which_group" } }]);
    await h.drop(trip, [passportPage(person(2))], { travelBatchId: first });
    expect(await h.all("travellers")).toMatchObject([
      { travelBatchId: first, travelBatchReference: "A" },
    ]);
  });

  test("a child is marked, and shows that a guardian and consent are missing", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [
      passportPage({ ...person(1), birth: "2009-02-02", expiry: "2027-06-01" }),
      passportPage({ ...person(2), birth: "2009-01-31", expiry: "2026-12-01" }),
    ]);
    const rows = await h.all("travellers");
    expect(rows.map((row) => row.isMinor).sort()).toEqual([false, true]);
    const departure = await h
      .as("operations")
      .query(api.crm.tripPassports.getDeparture, { jobCardId: trip, today: "2027-01-04" });
    expect(departure).toMatchObject({
      minorsWithoutConsent: 1,
      minorsWithoutGuardian: 1,
      notRecorded: 2,
      passportsExpired: 1,
      passportsExpiringSoon: 1,
      passportsMissing: 0,
      passportsNotChecked: 2,
      roomsMissing: 2,
      tourManagerMissing: true,
      travellers: 2,
      travellersOverConfirmed: 0,
      visasMissing: 2,
    });
  });
});

describe("a drop that is disturbed", () => {
  test("the uploader loses access half way: nothing more is written until somebody takes over", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    let reads = 0;
    h.drive.state.onExport = () => {
      reads += 1;
    };
    const dropId = await h.startDrop(trip, 8);
    for (let index = 0; index < 8; index += 1) {
      await h.send(dropId, passportBytes(passportPage(person(index))));
    }
    h.drive.state.beforeRequest = async () => {
      if (reads === 3) {
        h.drive.state.beforeRequest = undefined;
        await h.t.run((ctx) =>
          ctx.db.patch("staffUsers", h.staffIds.operations, { roles: ["Ticketing"] })
        );
      }
    };
    await h.settle();
    const made = (await h.all("travellers")).length;
    expect(made).toBeLessThan(8);
    const { page } = await h.as("ops-head").query(api.crm.tripPassports.listFiles, {
      jobCardId: trip,
      paginationOpts: { cursor: null, numItems: 50 },
    });
    const stopped = page.filter((file) => file.failure?.code === "access_changed");
    expect(stopped).toHaveLength(8 - made);
    for (const file of stopped) {
      await h.as("ops-head").mutation(api.crm.tripPassports.tryAgain, { fileId: file.id });
    }
    await h.settle();
    expect(await h.all("travellers")).toHaveLength(8);
  });

  test("the same file twice, and a whole drop repeated, count once", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const pages = [1, 2, 3].map((index) => passportPage(person(index)));
    await h.drop(trip, [...pages, pages[0]], { clientDropId: "one" });
    await h.drop(trip, pages, { clientDropId: "one" });
    await h.drop(trip, pages, { clientDropId: "two" });
    expect(await h.all("travellers")).toHaveLength(3);
    expect(await h.all("tripPassportFiles")).toHaveLength(3);
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(3);
    expect(await h.bells()).toHaveLength(1);
  });

  test("lost and refused replies lose no file and make no second one", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    let call = 0;
    h.drive.state.faults.push(
      {
        kind: "lost",
        match: ({ method }) => {
          call += method === "PUT" ? 1 : 0;
          return method === "PUT" && call % 3 === 0;
        },
        times: 5,
      },
      { kind: "refused", match: ({ path }) => path.endsWith("/export"), times: 3 }
    );
    await h.drop(
      trip,
      Array.from({ length: 12 }, (_, index) => passportPage(person(index)))
    );
    expect(await h.all("travellers")).toHaveLength(12);
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(12);
  });

  test("a temporary copy whose answer was lost does not stay in Drive", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    h.drive.state.faults.push({
      kind: "lost",
      // Both passports are in the folder, so what is uploaded now are the copies to read.
      match: ({ method }) =>
        method === "PUT" && h.drive.filesIn(h.drive.folders()[0].id).length === 2,
      times: 2,
    });
    await h.drop(trip, [passportPage(person(1)), passportPage(person(2))]);
    expect(await h.all("travellers")).toHaveLength(2);
    expect(h.drive.liveTempDocs()).toHaveLength(2);
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
    await h.settle();
    expect(h.drive.liveTempDocs()).toEqual([]);
    // Only the copies went: the passports are still in the trip's folder.
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(2);
  });

  test("a worker that dies is replaced, and one bad file never stops the rest", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 3);
    for (const index of [1, 2, 3]) {
      await h.send(dropId, passportBytes(passportPage(person(index))));
    }
    // Claimed, and never heard of again.
    const lane = await h.t.run((ctx) => ctx.db.query("tripPassportLanes").first());
    await h.t.mutation(internal.crm.tripPassportFlow.claimNext, {
      lane: lane?.lane ?? 0,
      turn: lane?.turn ?? 0,
    });
    h.drive.state.faults.push({
      kind: "refused",
      match: ({ method, path }) => method === "PUT" && path.endsWith("session-2"),
      times: 1,
    });
    await h.endDrop(dropId);
    await h.settle();
    vi.setSystemTime(Date.now() + 15 * 60 * 1000);
    await h.sweep();
    expect(await h.all("travellers")).toHaveLength(3);
    expect(await h.bells()).toHaveLength(1);
  });

  test("each step asks again: access lost, or another worker's turn, writes nothing", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    await h.send(dropId, passportBytes(passportPage(person(1))));
    const lane = await h.t.run((ctx) => ctx.db.query("tripPassportLanes").first());
    const turn = { lane: lane?.lane ?? 0, turn: lane?.turn ?? 0 };
    const first = await h.t.mutation(internal.crm.tripPassportFlow.claimNext, turn);
    const [{ _id: fileId }] = await h.all("tripPassportFiles");
    expect(first?.fileId).toBe(fileId);
    const read = (claim: number) =>
      h.t.mutation(internal.crm.tripPassportFlow.recordReading, {
        claim,
        fileId,
        reading: { kind: "nothing", reason: "no_passport_found" },
      });
    const due = (patch: { dueAt?: number; status?: "reading" }) =>
      h.t.run((ctx) => ctx.db.patch("tripPassportFiles", fileId, patch));
    await due({ dueAt: Date.now(), status: "reading" });
    const second = await h.t.mutation(internal.crm.tripPassportFlow.claimNext, turn);
    expect(second?.claim).toBe((first?.claim ?? 0) + 1);
    // The first worker comes back late: the file is no longer its own.
    await read(first?.claim ?? 0);
    expect(await h.all("tripPassportFiles")).toMatchObject([{ status: "reading" }]);
    await h.t.run((ctx) => ctx.db.patch("staffUsers", h.staffIds.operations, { active: false }));
    await read(second?.claim ?? 0);
    expect(await h.all("tripPassportFiles")).toMatchObject([
      { failureCode: "access_changed", status: "failed" },
    ]);
  });

  test("the switch: off half way stops cleanly, on again goes on; off means refused", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 10);
    for (let index = 0; index < 10; index += 1) {
      await h.send(dropId, passportBytes(passportPage(person(index))));
    }
    await h.endDrop(dropId);
    let exports = 0;
    h.drive.state.onExport = () => {
      exports += 1;
    };
    h.drive.state.beforeRequest = async () => {
      if (exports === 4) {
        h.drive.state.beforeRequest = undefined;
        await h.setControl("files.trip_passports", "disabled");
      }
    };
    await h.settle();
    const half = (await h.all("travellers")).length;
    expect(half).toBeLessThan(10);
    await h.sweep();
    expect(await h.all("travellers")).toHaveLength(half);
    expect(await h.progress(trip)).toMatchObject({ failed: 0, isOn: false, processing: 10 - half });
    await expect(h.startDrop(trip, 1)).rejects.toThrow("switched off");
    expect((await h.send(dropId, passportBytes("x"))).status).toBe(409);
    await h.setControl("files.trip_passports", "enabled");
    await h.sweep();
    expect(await h.all("travellers")).toHaveLength(10);
    expect(h.drive.liveTempDocs()).toEqual([]);
  });

  test("switched off, a new Job Card makes no folder until it is on", async () => {
    const h = await tripHarness();
    await h.setControl("files.trip_passports", "disabled");
    const trip = await h.jobCard();
    await want(h, trip);
    await h.sweep();
    expect(h.drive.folders()).toEqual([]);
    await h.setControl("files.trip_passports", "enabled");
    await h.sweep();
    expect(h.drive.folders()).toHaveLength(1);
  });
});
