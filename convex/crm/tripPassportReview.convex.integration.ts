import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterEach, describe, expect, test, vi } from "vitest";
import { passportBytes } from "../../test-helpers/fakeGoogleDrive";
import {
  endHarness,
  type MadeUpPassport,
  passportPage,
  person,
  type StaffKey,
  smudgedPage,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { readPassportPayload } from "./passportDetailsWrite";

afterEach(endHarness);

const ASHA: MadeUpPassport = {
  birth: "1988-05-06",
  given: "ASHA",
  number: "Z7000007",
  surname: "MENON",
};
const HEIC = new Uint8Array(readFileSync("test-helpers/fixtures/specimen.heic"));

const fieldsOf = (h: TripHarness, travellerId: Id<"travellers">) =>
  h.t.run(async (ctx) => {
    const row = await ctx.db
      .query("passportDetails")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique();
    return row ? await readPassportPayload(row.encryptedPayload) : null;
  });

const picture = (
  h: TripHarness,
  of: { fileId: string } | { travellerId: string },
  who?: StaffKey
) =>
  h.ticking(
    h.as(who ?? "operations").action(api.crm.tripPassportActions.getPicture, {
      of:
        "fileId" in of
          ? { fileId: of.fileId, kind: "file" }
          : { kind: "traveller", travellerId: of.travellerId },
    })
  );

const undo = (h: TripHarness, fileId: string) => h.undo(fileId);

/** One waiting passport, opened. */
async function opened(h: TripHarness, trip: Id<"jobCards">) {
  const [row] = await h.waiting(trip);
  return await h.as("operations").mutation(api.crm.tripPassports.openWaiting, { fileId: row.id });
}

describe("passports that wait", () => {
  test("settling a complete passport is the staff check; a wrong click is taken back whole", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [smudgedPage(ASHA)]);
    const open = await opened(h, trip);
    expect(
      await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
        fields: {
          ...open.fields,
          issueDate: "2023-06-02",
          nationality: "IND",
          number: ASHA.number,
          placeOfIssue: "KOCHI",
          sex: "F",
        },
        fileId: open.id,
        givenNames: "Asha",
        revision: open.revision,
        surname: "Menon",
        target: { kind: "new" },
      })
    ).toMatchObject({ notCheckedBecause: null, status: "saved" });
    expect(await h.all("travellers")).toMatchObject([{ passportCheckStatus: "verified" }]);
    expect(await h.all("passportDetails")).toMatchObject([
      { checkedBy: h.staffIds.operations, checkedByName: "Synthetic operations" },
    ]);
    // Not a passport after all: it comes off, and she stays on the trip.
    await h.markNotPassport(open.id);
    expect(await h.all("travellers")).toMatchObject([
      { fullName: "ASHA MENON", hasPassportScan: false, passportStatus: "Pending" },
    ]);
    expect(await h.progress(trip)).toMatchObject({ made: 0, notPassports: 1 });
  });

  test("confirming with fields missing makes the traveller, unchecked, and leaves a record", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [smudgedPage(ASHA)]);
    const open = await opened(h, trip);
    expect(open).toMatchObject({ givenNames: "ASHA", surname: "MENON" });
    expect(open.fields).not.toHaveProperty("number");
    const result = await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
      fields: { ...open.fields, number: ASHA.number },
      fileId: open.id,
      givenNames: "Asha",
      revision: open.revision,
      surname: "Menon",
      target: { kind: "new" },
    });
    await h.settle();
    expect(result).toMatchObject({
      notCheckedBecause: expect.stringContaining("issue date and place of issue"),
      status: "saved",
    });
    const [row] = await h.all("travellers");
    expect(row).toMatchObject({ fullName: "ASHA MENON", passportCheckStatus: "pending" });
    expect(await fieldsOf(h, row._id)).toMatchObject({ number: ASHA.number });
    expect(await h.waiting(trip)).toEqual([]);
    const actions = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(actions.filter((log) => log.action === "passport_details_opened")).toHaveLength(1);
    // Once settled, what was opened is no longer there to settle again.
    await expect(
      h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
        fields: {},
        fileId: open.id,
        givenNames: "Asha",
        revision: open.revision,
        surname: "Menon",
        target: { kind: "new" },
      })
    ).rejects.toThrow("changed while you were looking");
  });

  test("picking a traveller with other values asks first, and undo gives those back", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [row] = await h.all("travellers");
    await h.drop(trip, [smudgedPage({ ...ASHA, birth: "1989-05-06", number: "Z7100007" })]);
    const [{ reason }] = await h.waiting(trip);
    const open = await opened(h, trip);
    expect(open.candidates).toEqual([{ fullName: "ASHA MENON", id: row._id }]);
    const save = (replaceDiffering: boolean) =>
      h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
        fields: open.fields,
        fileId: open.id,
        givenNames: open.givenNames,
        replaceDiffering,
        revision: open.revision,
        surname: open.surname,
        target: { kind: "existing", travellerId: row._id },
      });
    expect(await save(false)).toEqual({ differs: ["dateOfBirth"], status: "needs_answer" });
    expect((await fieldsOf(h, row._id))?.dateOfBirth).toBe(ASHA.birth);
    const shown = async () => {
      const seen = await picture(h, { travellerId: row._id });
      return seen.status === "picture" ? new TextDecoder().decode(seen.bytes) : "";
    };
    const first = await shown();
    expect(await save(true)).toMatchObject({ status: "saved" });
    // What was compared is the new picture, and undo brings the first one back.
    expect(await shown()).not.toBe(first);
    expect((await fieldsOf(h, row._id))?.dateOfBirth).toBe("1989-05-06");
    await undo(h, open.id);
    expect(await fieldsOf(h, row._id)).toMatchObject({
      dateOfBirth: ASHA.birth,
      number: ASHA.number,
    });
    expect(await shown()).toBe(first);
    const [again] = await h.waiting(trip);
    // Why it had waited is still true.
    expect(again.reason).toEqual({
      code: reason.code,
      words: `Waiting again: somebody took back what was decided. ${reason.words}`,
    });
  });

  test("a word typed over somebody's number asks first, and attaches nothing by itself", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [row] = await h.all("travellers");
    await h.drop(trip, [smudgedPage({ ...ASHA, number: "Z7100007" })]);
    const open = await opened(h, trip);
    const result = await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
      fields: { ...open.fields, number: "TO BE SHARED" },
      fileId: open.id,
      givenNames: open.givenNames,
      revision: open.revision,
      surname: open.surname,
      target: { kind: "existing", travellerId: row._id },
    });
    expect(result).toEqual({ differs: ["number"], status: "needs_answer" });
    expect(await fieldsOf(h, row._id)).toMatchObject({ number: ASHA.number });
    expect(await h.waiting(trip)).toHaveLength(1);
  });

  test("not a passport, and back", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, ["HOTEL VOUCHER"]);
    const [row] = await h.waiting(trip);
    await h.markNotPassport(row.id);
    expect(await h.progress(trip)).toMatchObject({ notPassports: 1, waiting: 0 });
    await undo(h, row.id);
    expect(await h.progress(trip)).toMatchObject({ notPassports: 0, waiting: 1 });
    await h.as("operations").mutation(api.crm.tripPassports.tryAgain, { fileId: row.id });
    await h.settle();
    expect(await h.waiting(trip)).toMatchObject([{ reason: { code: "no_passport_found" } }]);
  });

  test("two passports in one file are noticed, and none of it is kept", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [`${passportPage(ASHA)}\n${passportPage(person(4))}`]);
    expect(await h.all("travellers")).toEqual([]);
    const [file] = await h.all("tripPassportFiles");
    expect(file).toMatchObject({ reason: "several_passports", status: "waiting" });
    expect(file.givenNames).toBeUndefined();
    expect(file.detailsCiphertext).toBeUndefined();
  });

  test("nobody without the authority sees, opens, uploads or undoes anything", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [smudgedPage(ASHA)]);
    const [row] = await h.waiting(trip);
    for (const who of ["accounts", "other", "ticketing", "tm"] as const) {
      await expect(h.waiting(trip, who)).rejects.toThrow("FORBIDDEN");
      await expect(h.startDrop(trip, 1, { who })).rejects.toThrow("FORBIDDEN");
      await expect(picture(h, { fileId: row.id }, who)).rejects.toThrow("FORBIDDEN");
      await expect(
        h.as(who).mutation(api.crm.tripPassports.openWaiting, { fileId: row.id })
      ).rejects.toThrow("FORBIDDEN");
      await expect(h.undo(row.id, who)).rejects.toThrow("FORBIDDEN");
    }
    const dropId = await h.startDrop(trip, 1);
    expect((await h.send(dropId, passportBytes("x"), "ops-head")).status).toBe(403);
    expect((await h.t.fetch("/portal/trip-passports", { method: "POST" })).status).toBe(401);
  });
});

describe("Undo with the number the press answered", () => {
  const takeBack = (
    h: TripHarness,
    fileId: string,
    revision: number,
    who: StaffKey = "operations"
  ) => h.as(who).mutation(api.crm.tripPassports.undo, { fileId, revision });
  const notPassport = (h: TripHarness, { id, revision }: { id: string; revision: number }) =>
    h.as("operations").mutation(api.crm.tripPassports.markNotPassport, { fileId: id, revision });
  const taken = async (h: TripHarness, trip: Id<"jobCards">) => {
    const files = await h.as("operations").query(api.crm.tripPassports.listFiles, {
      jobCardId: trip,
      paginationOpts: { cursor: null, numItems: 50 },
    });
    return files.page.filter(({ canTakeBack }) => canTakeBack).map(({ id }) => id);
  };
  const settleAsNew = async (h: TripHarness, trip: Id<"jobCards">) => {
    const open = await opened(h, trip);
    const answer = await h.as("operations").action(api.crm.tripPassportActions.settlePassport, {
      fields: { ...open.fields, number: ASHA.number },
      fileId: open.id,
      givenNames: "Asha",
      revision: open.revision,
      surname: "Menon",
      target: { kind: "new" },
    });
    if (answer.status !== "saved") {
      throw new Error("It asked a question");
    }
    return { ...answer, id: open.id };
  };
  const waitingTrip = async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [smudgedPage(ASHA)]);
    return { h, trip };
  };

  test("a passport that was settled waits again, also after Drive has given it its name", async () => {
    const { h, trip } = await waitingTrip();
    const [{ reason }] = await h.waiting(trip);
    const { id, revision } = await settleAsNew(h, trip);
    await h.settle();
    expect(await takeBack(h, id, revision)).toEqual({ travellerKept: false });
    expect(await h.all("travellers")).toEqual([]);
    expect(await h.waiting(trip)).toMatchObject([{ id, reason: { code: reason.code } }]);
  });

  test("not a passport waits again, is listed until then, and a second tab is told", async () => {
    const { h, trip } = await waitingTrip();
    const [row] = await h.waiting(trip);
    const { revision } = await notPassport(h, row);
    // The other tab pressed the same thing and has the same way back.
    expect(await notPassport(h, row)).toEqual({ revision });
    expect(await taken(h, trip)).toEqual([row.id]);
    await takeBack(h, row.id, revision);
    expect(await h.waiting(trip)).toMatchObject([{ id: row.id }]);
    expect(await taken(h, trip)).toEqual([]);
    await expect(takeBack(h, row.id, revision)).rejects.toThrow("changed while you were looking");
    expect(await h.waiting(trip)).toHaveLength(1);
  });

  const HELD = [
    "detailsCiphertext",
    "detailsRead",
    "detailsWarnings",
    "givenNames",
    "nameSource",
    "reason",
    "storageId",
    "surname",
  ] as const;

  test("Not a passport taken back has its name and details again", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [file] = await h.all("tripPassportFiles");
    await h.undo(file._id);
    const before = await opened(h, trip);
    expect(before.fields).toMatchObject({ dateOfBirth: ASHA.birth, number: ASHA.number });
    const { revision } = await notPassport(h, before);
    // Nothing that staff can ask for holds any of it while it waits to go.
    const answers = JSON.stringify([
      await h.as("operations").query(api.crm.tripPassports.listFiles, {
        jobCardId: trip,
        paginationOpts: { cursor: null, numItems: 50 },
      }),
      await h.waiting(trip),
      await h.progress(trip),
    ]);
    expect(answers).not.toMatch(/ASHA|MENON|Z7000007|1988/i);
    await expect(
      h.as("operations").mutation(api.crm.tripPassports.openWaiting, { fileId: before.id })
    ).rejects.toThrow("changed while you were looking");
    await takeBack(h, before.id, revision);
    const after = await opened(h, trip);
    expect(after).toMatchObject({
      fields: before.fields,
      givenNames: "ASHA",
      reason: `Waiting again: somebody took back what was decided. ${before.reason}`,
      surname: "MENON",
      warnings: before.warnings,
    });
    expect((await picture(h, { fileId: before.id })).status).toBe("picture");
  });

  test("what was read goes with the picture, also when Drive fails or the clean up runs twice", async () => {
    const { h, trip } = await waitingTrip();
    const [row] = await h.waiting(trip);
    const { revision } = await notPassport(h, row);
    expect((await h.all("tripPassportFiles"))[0]).toMatchObject({ givenNames: "ASHA" });
    const clear = () =>
      h.t.mutation(internal.crm.tripPassportCleanup.clearDismissed, {
        fileId: row.id,
        revision,
      });
    // The file in Drive is deleted by a step of its own, which has not run here.
    await clear();
    const [cleared] = await h.all("tripPassportFiles");
    for (const field of HELD) {
      expect(cleared[field], field).toBeUndefined();
    }
    await clear();
    expect((await h.all("tripPassportFiles"))[0]).toMatchObject({ revision, status: "dismissed" });
    await h.settle();
    expect(await h.blobs()).toHaveLength(0);
    await expect(takeBack(h, row.id, revision)).rejects.toThrow("Upload the file again");
  });

  test("after ten minutes the picture is gone, and the line with it", async () => {
    const { h, trip } = await waitingTrip();
    const [row] = await h.waiting(trip);
    const { revision } = await notPassport(h, row);
    await h.settle();
    expect(await h.blobs()).toHaveLength(0);
    expect(await taken(h, trip)).toEqual([]);
    await expect(takeBack(h, row.id, revision)).rejects.toThrow("Upload the file again");
  });

  test("a colleague who settled it since keeps what they did", async () => {
    const { h, trip } = await waitingTrip();
    const [row] = await h.waiting(trip);
    const { revision } = await notPassport(h, row);
    await takeBack(h, row.id, revision, "ops-head");
    await settleAsNew(h, trip);
    await expect(takeBack(h, row.id, revision)).rejects.toThrow("changed while you were looking");
    expect(await h.all("travellers")).toMatchObject([{ fullName: "ASHA MENON" }]);
  });

  test("the passport of somebody who is on another trip now stays with them", async () => {
    const { h, trip } = await waitingTrip();
    const [{ id, revision, travellerId }, other] = await Promise.all([
      settleAsNew(h, trip),
      h.jobCard(),
    ]);
    await h.t.run((ctx) => ctx.db.patch("travellers", travellerId, { jobCardId: other }));
    await expect(takeBack(h, id, revision)).rejects.toThrow("on another trip now");
    expect(await h.all("passportDetails")).toHaveLength(1);
  });

  test("only who may settle a passport may take it back", async () => {
    const { h, trip } = await waitingTrip();
    const [row] = await h.waiting(trip);
    const { revision } = await notPassport(h, row);
    for (const who of ["accounts", "other", "ticketing", "tm"] as const) {
      await expect(takeBack(h, row.id, revision, who)).rejects.toThrow("FORBIDDEN");
    }
  });
});

describe("undo of an automatic step", () => {
  test("removes a traveller it made, and the passport waits with its picture", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [file] = await h.all("tripPassportFiles");
    expect(await undo(h, file._id)).toEqual({ travellerKept: false });
    await h.settle();
    expect(await h.all("travellers")).toEqual([]);
    expect(await h.all("passportDetails")).toEqual([]);
    const [row] = await h.waiting(trip);
    expect(row).toMatchObject({ givenNames: "ASHA", reason: { code: "undone" }, surname: "MENON" });
    expect((await picture(h, { fileId: row.id })).status).toBe("picture");
    expect((await opened(h, trip)).fields).toMatchObject({ number: ASHA.number });
  });

  test("keeps a traveller staff worked on since, without the passport", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [row] = await h.all("travellers");
    vi.setSystemTime(Date.now() + 60_000);
    await h
      .as("operations")
      .mutation(api.crm.travellers.update, { foodPreference: "Vegan", travellerId: row._id });
    const [file] = await h.all("tripPassportFiles");
    expect(await undo(h, file._id)).toEqual({ travellerKept: true });
    const [kept] = await h.all("travellers");
    expect(kept).toMatchObject({ foodPreference: "Vegan", passportStatus: "Pending" });
    expect(kept.notRecordedFields).not.toContain("foodPreference");
    expect(await h.all("passportDetails")).toEqual([]);
  });

  test("puts a completed traveller back as staff had them", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const typed = await h.traveller(trip, { fullName: "Asha Menon", passportStatus: "Requested" });
    const before = await h.t.run((ctx) => ctx.db.get("travellers", typed));
    await h.drop(trip, [passportPage(ASHA)]);
    const [file] = await h.all("tripPassportFiles");
    expect(file.outcome).toBe("completed");
    await undo(h, file._id);
    const after = await h.t.run((ctx) => ctx.db.get("travellers", typed));
    const shown = (row: typeof before) =>
      row && [
        row.fullName,
        row.givenName,
        row.surname,
        row.gender,
        row.isMinor,
        row.passportStatus,
      ];
    expect(shown(after)).toEqual(shown(before));
    expect(await h.all("passportDetails")).toEqual([]);
  });

  test("is refused once somebody checked the passport", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [row] = await h.all("travellers");
    const check = await h
      .as("operations")
      .mutation(api.crm.passportCheck.openPassportCheck, { travellerId: row._id });
    await h.as("operations").action(api.crm.passportCheckActions.decidePassportCheck, {
      decision: "verified",
      fields: { ...check.fields, issueDate: "2023-06-02", placeOfIssue: "KOCHI" },
      revision: check.revision,
      shownName: {
        fullName: check.fullName,
        givenNames: check.givenNames,
        surname: check.surname,
      },
      travellerId: row._id,
    });
    const [file] = await h.all("tripPassportFiles");
    await expect(undo(h, file._id)).rejects.toThrow("changed this traveller's passport");
    // The same passport again leaves the check alone.
    await h.drop(trip, [`${passportPage(ASHA)}\nagain`]);
    expect(await h.all("travellers")).toMatchObject([{ passportCheckStatus: "verified" }]);
  });
});

describe("the picture beside the details", () => {
  test("an iPhone photo is a JPEG here and in Drive", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    expect((await h.send(dropId, HEIC)).status).toBe(200);
    await h.endDrop(dropId);
    await h.settle();
    const [row] = await h.waiting(trip);
    expect(row).toMatchObject({ mimeType: "image/jpeg", reason: { code: "no_passport_found" } });
    const shown = await picture(h, { fileId: row.id });
    expect(shown).toMatchObject({ mimeType: "image/jpeg", status: "picture" });
    const start = shown.status === "picture" ? new Uint8Array(shown.bytes).slice(0, 3) : null;
    expect(start).toEqual(new Uint8Array([0xff, 0xd8, 0xff]));
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toMatchObject([
      { mimeType: "image/jpeg", name: "Passport.jpg" },
    ]);
  });

  test("the small one is small, recorded, refused to the same people, and has its own limit", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 1);
    expect((await h.send(dropId, HEIC)).status).toBe(200);
    await h.endDrop(dropId);
    await h.settle();
    const [row] = await h.waiting(trip);
    const small = (who: StaffKey = "operations") =>
      h.ticking(
        h.as(who).action(api.crm.tripPassportActions.getSmallPicture, {
          of: { fileId: row.id, kind: "file" },
        })
      );
    for (const who of ["accounts", "other", "ticketing", "tm"] as const) {
      await expect(small(who)).rejects.toThrow("FORBIDDEN");
    }
    // More than the full pictures may be opened in a minute, and those are still open after it.
    for (let index = 0; index < 31; index += 1) {
      const shown = await small();
      expect(shown).toMatchObject({ mimeType: "image/jpeg", status: "picture" });
      if (index === 0 && shown.status === "picture") {
        const { height, width } = await sharp(Buffer.from(shown.bytes)).metadata();
        expect(Math.max(height, width)).toBeLessThanOrEqual(240);
      }
    }
    expect((await picture(h, { fileId: row.id })).status).toBe("picture");
    const seen = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(seen.filter(({ message }) => message === "Small passport picture shown")).toHaveLength(
      31
    );
  });

  test("from the CRM's copy, from Drive alone, gone from Drive, Drive off, and never had one", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    await h.drop(trip, [passportPage(ASHA)]);
    const [row] = await h.all("travellers");
    expect(await picture(h, { travellerId: row._id })).toMatchObject({ status: "picture" });
    // As an older scan left it: the details know the Drive file, and the CRM holds no copy.
    h.drive.addFolder("handmade");
    const addToDrive = (id: string, bytes: Uint8Array<ArrayBuffer>, mimeType: string) =>
      h.drive.addFile("handmade", { bytes, id, mimeType, name: "old" });
    addToDrive("old-jpeg", passportBytes("x"), "image/jpeg");
    addToDrive("old-png", passportBytes("x", "png"), "image/png");
    addToDrive("old-pdf", passportBytes("x", "pdf"), "application/pdf");
    addToDrive("old-heic", HEIC, "image/heif");
    const [details] = await h.all("passportDetails");
    const setFile = (driveFileId: string | undefined) =>
      h.t.run((ctx) =>
        ctx.db.patch("passportDetails", details._id, { driveFileId, storageId: undefined })
      );
    for (const [file, mimeType] of [
      ["old-jpeg", "image/jpeg"],
      ["old-png", "image/png"],
      ["old-pdf", "application/pdf"],
      ["old-heic", "image/jpeg"],
    ]) {
      await setFile(file);
      expect(await picture(h, { travellerId: row._id })).toMatchObject({
        mimeType,
        status: "picture",
      });
    }
    h.drive.removeFile("old-heic");
    expect(await picture(h, { travellerId: row._id })).toEqual({ status: "gone_from_drive" });
    await setFile("old-jpeg");
    await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
    expect(await picture(h, { travellerId: row._id })).toEqual({ status: "drive_off" });
    await setFile(undefined);
    expect(await picture(h, { travellerId: row._id })).toEqual({ status: "none" });
    const seen = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(seen.filter((log) => log.message === "Passport picture opened")).toHaveLength(7);
    await expect(picture(h, { travellerId: row._id }, "tm")).rejects.toThrow("FORBIDDEN");
    for (let index = 0; index < 30; index += 1) {
      await picture(h, { travellerId: row._id }).catch(() => undefined);
    }
    await expect(picture(h, { travellerId: row._id })).rejects.toThrow("PORTAL_FILE_RATE_LIMITED");
  });

  test("uploaded in the check window: kept, read for the window, and copied to the folder", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const typed = await h.traveller(trip, { fullName: "Asha Menon" });
    const response = await h.as("operations").fetch("/portal/traveller-passport", {
      body: passportBytes(passportPage(ASHA)),
      headers: { "X-Traveller-Id": typed },
      method: "POST",
    });
    expect(response.status).toBe(200);
    expect(
      await h
        .as("operations")
        .action(api.crm.tripPassportActions.readTravellerPicture, { travellerId: typed })
    ).toMatchObject({
      fields: { dateOfBirth: ASHA.birth, number: ASHA.number },
      status: "read",
      surname: "MENON",
    });
    expect(h.drive.liveTempDocs()).toEqual([]);
    // Reading for the window stores nothing: the person decides.
    expect(await fieldsOf(h, typed)).toEqual({});
    await h.settle();
    expect(h.drive.filesIn(h.drive.folders()[0].id)).toHaveLength(1);
    expect(await h.progress(trip)).toMatchObject({ completed: 1, processing: 0 });
    expect(await h.bells()).toEqual([]);
    expect((await h.blobs()).some((text) => text.includes("OCR:"))).toBe(false);
  });

  test("a file that is no passport type, or too large, is refused with the reason", async () => {
    const h = await tripHarness();
    const trip = await h.jobCard();
    const dropId = await h.startDrop(trip, 2);
    const refused = await h.send(dropId, new TextEncoder().encode("GIF89a"));
    expect(refused.status).toBe(415);
    expect(await refused.json()).toMatchObject({
      message: "Upload a JPEG, PNG, HEIC or PDF file.",
    });
    const large = new Uint8Array(10 * 1024 * 1024 + 1);
    large.set([0xff, 0xd8, 0xff]);
    expect((await h.send(dropId, large)).status).toBe(413);
    expect(await h.blobs()).toEqual([]);
  });
});
