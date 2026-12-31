import type { FunctionReturnType } from "convex/server";
import { describe, expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { QueryCtx } from "../../../convex/_generated/server";
import {
  decryptPassportDetails,
  encryptPassportFields,
  keyedHash as hash,
} from "../../../convex/lib/encryption";
import {
  OLD_ROWS,
  PLAIN_HEADINGS,
  PLAIN_ROWS,
  savedByOldImport,
} from "../../../test-helpers/oldImport";
import { OLD_SHEET_HEADINGS, oldSheet, oldSheetRow } from "../../../test-helpers/oldImportSheet";
import {
  type Harness,
  installImportEncryptionKey,
  passportsOf,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import { rowsOfSheet } from "../../../test-helpers/passengerImportSheets";
import {
  combinePassengerImportBatchResults,
  type PassengerImportChoice,
  passengerImportCommitRequests,
  passengerImportPreviewRequests,
  runPassengerImportBatchSequence,
} from "./passengerImportClient";
import { toPassengerImportInput } from "./passengerImportRows";
import { parseTravellerMasterWorkbook } from "./spreadsheetImports";
import { workbookFromSheets } from "./workbookAdapter";

installImportEncryptionKey();

const GROUPS = ["North", "South", "West"];
const at = (heading: string) => OLD_SHEET_HEADINGS.indexOf(heading);
/** A row of the sheet with some cells changed. */
const edited = (index: number, cells: Record<string, string>) => {
  const row = oldSheetRow(index);
  for (const [heading, value] of Object.entries(cells)) {
    row[at(heading)] = value;
  }
  return row;
};
const sheet = (rows: string[][] = oldSheet(OLD_ROWS)) =>
  parseTravellerMasterWorkbook(
    workbookFromSheets({ Sheet1: [OLD_SHEET_HEADINGS, ...rows] })
  ).rows.map(toPassengerImportInput);

const makeGroups = (f: Harness) =>
  f.t.run(async (ctx) => {
    await Promise.all(
      GROUPS.map((batchReference) =>
        ctx.db.insert("travelBatches", {
          batchCode: batchReference.toUpperCase(),
          batchReference,
          confirmedPax: 10,
          createdAt: 1,
          createdBy: "synthetic-ops",
          jobCardId: f.jobCardId,
          status: "Open",
          updatedAt: 1,
        })
      )
    );
  });

/** The Job Card as the live code left it, with the groups that staff made. */
async function withOldRows() {
  const f = await setup();
  await savedByOldImport(f);
  await makeGroups(f);
  return f;
}

type PreviewRow = FunctionReturnType<
  typeof api.crm.importActions.previewPassengerImport
>["rows"][number];
/** The import window's "Take the sheet's", for every difference of a guest. */
const takeSheet = ({ differences = [] }: PreviewRow) => ({
  takeSheet: Object.fromEntries(differences.map(({ field, seen }) => [field, seen])),
});
/** The differences the window shows, as guest, field, saved and in the sheet. */
const shown = ({ preview }: { preview: PreviewRow[] }) =>
  preview.flatMap(({ differences = [], travellerName }) =>
    differences.map(({ label, saved, sheet: inSheet }) => [travellerName, label, saved, inSheet])
  );

let uploads = 0;
/** What the import window does: the check, then one press of the upload button. */
async function upload(
  f: Harness,
  rows = sheet(),
  /** What the person uploading chooses, from what the check shows. */
  choose: (row: PreviewRow) => PassengerImportChoice | undefined = () => undefined
) {
  const requests = await passengerImportPreviewRequests(f.jobCardId, rows);
  const previews = await Promise.all(
    requests.map((request) => f.ops.action(api.crm.importActions.previewPassengerImport, request))
  );
  const preview = previews.flatMap((page) => page.rows);
  const choices = Object.fromEntries(
    preview.flatMap((row) => {
      const choice = choose(row);
      return choice ? [[row.id, choice]] : [];
    })
  );
  uploads += 1;
  const commits = await passengerImportCommitRequests(
    f.jobCardId,
    rows,
    `00000000-0000-4000-8000-${String(uploads).padStart(12, "0")}`,
    choices,
    {
      id: `check-${uploads}`,
      rows: preview.map(({ check: seen, id, travellerId }) => ({ id, seen, travellerId })),
    }
  );
  const result = combinePassengerImportBatchResults(
    await runPassengerImportBatchSequence(commits, (request) =>
      f.ops.action(api.crm.importActions.commitPassengerImport, request)
    ),
    rows.length
  );
  return { preview, previews, result };
}

const counted = ({ result }: Awaited<ReturnType<typeof upload>>) => ({
  created: result.created,
  failed: result.failed,
  leftOut: result.leftOut,
  updated: result.updated,
});

async function guestOf(f: Harness, index: number) {
  const guest = (await travellersOf(f)).find(({ contactNo, importKey }) =>
    [`passport:T${1_000_000 + index}`].includes(importKey ?? "")
      ? true
      : contactNo === String(9_000_000_000 + index)
  );
  if (!guest) {
    throw new Error(`No guest for row ${index}`);
  }
  return guest;
}

/** The guest's passport record, which these tests know to be there. */
async function detailsOf(ctx: QueryCtx, travellerId: Id<"travellers">) {
  const details = await ctx.db
    .query("passportDetails")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
    .unique();
  if (!details) {
    throw new Error("No passport details");
  }
  return details;
}

type HandEdit = Partial<
  Pick<
    Doc<"travellers">,
    | "contactNo"
    | "foodPreference"
    | "fullName"
    | "givenName"
    | "hotelAllocation"
    | "roomType"
    | "specialRequests"
    | "surname"
    | "travelBatchId"
    | "travelHub"
  >
>;
const change = (f: Harness, guest: Doc<"travellers">, fields: HandEdit) =>
  f.ops.mutation(api.crm.travellers.update, { travellerId: guest._id, ...fields });
const openedPassport = async (f: Harness, travellerId: Id<"travellers">) => {
  const mine = (await passportsOf(f)).find((passport) => passport.travellerId === travellerId);
  return mine && decryptPassportDetails(mine.encryptedPayload);
};
const messageFor = (
  { result }: Awaited<ReturnType<typeof upload>>,
  index: number
): string | undefined => result.rowResults[index]?.message;

const SINGLE = 9;
const REMOVED_ON_A_DAY =
  /^This guest was removed from this Job Card on \d+ \w+ \d{4}, so the row is not added\.$/;

describe("A sheet over the guests that the import before this one saved", () => {
  test("finds everybody, adds nobody and nothing twice, and a third upload changes nothing", async () => {
    const f = await withOldRows();
    const again = await upload(f);
    expect(new Set(again.preview.map(({ action }) => action))).toEqual(new Set(["update"]));
    expect(counted(again)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: OLD_ROWS });
    const [second, passports, visas, notices] = await Promise.all([
      travellersOf(f),
      passportsOf(f),
      f.t.run((ctx) => ctx.db.query("visaRecords").collect()),
      f.t.run((ctx) => ctx.db.query("notifications").collect()),
    ]);
    expect(second).toHaveLength(OLD_ROWS);
    expect(passports).toHaveLength(OLD_ROWS - 1);
    expect(new Set(passports.map(({ travellerId }) => travellerId)).size).toBe(OLD_ROWS - 1);
    expect(visas).toHaveLength(OLD_ROWS);
    expect(notices).toEqual([]);

    const third = await upload(f);
    expect(third.preview.every(({ isUnchanged }) => isUnchanged)).toBe(true);
    expect(counted(third)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: OLD_ROWS });
    expect(await travellersOf(f)).toEqual(second);
    expect(await passportsOf(f)).toEqual(passports);
  });

  test("counts truly over the old receipt when both imports read the sheet the same", async () => {
    const f = await setup();
    await savedByOldImport(f, "plain");
    const rows = oldSheet(PLAIN_ROWS).map((cells) =>
      PLAIN_HEADINGS.map((heading) => cells[at(heading)])
    );
    const again = await upload(f, rowsOfSheet("traveller", [...PLAIN_HEADINGS], ...rows));
    expect(shown(again)).toEqual([]);
    expect(counted(again)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: PLAIN_ROWS });
    // It is the same import as the old one: both know the sheet by the same digest.
    const operations = await f.t.run((ctx) => ctx.db.query("passengerImportOperations").collect());
    expect(operations).toHaveLength(1);
  });

  test("fills the group, hotel, dealer and email that were left empty, and shows the one other room", async () => {
    const f = await withOldRows();
    const again = await upload(f);
    expect(again.previews[0]?.groupsNotFound).toEqual([]);
    expect(await guestOf(f, SINGLE)).toMatchObject({
      email: "guest9@example.test",
      hotelAllocation: "Synthetic Palace",
      roomType: "Twin",
      sourceDealerName: "Synthetic Traders 9",
      travelBatchCode: "NORTH",
      travelBatchReference: "North",
    });
    const all = await travellersOf(f);
    expect(all.filter(({ travelBatchId }) => travelBatchId)).toHaveLength(OLD_ROWS);
    // Told is what is saved: the one Single of the sheet is a Twin until somebody takes the sheet's.
    expect(again.result.roomSummary).toEqual({ Twin: OLD_ROWS });
    expect(again.preview[SINGLE]?.saved).toEqual({
      roomType: "Twin",
      travelBatchCode: "NORTH",
      travelHub: "Delhi",
    });
    // The old import gave everybody a Twin, and nothing on record says that nobody chose it.
    expect(shown(again)).toEqual([["FamilyJ9 Guest9", "Room type", "Twin", "Single"]]);
    expect(messageFor(again, SINGLE)).toBe("Kept as saved: room type. The sheet has other values.");
    const taken = await upload(f, sheet(), takeSheet);
    expect(taken.result.roomSummary).toEqual({ Single: 1, Twin: OLD_ROWS - 1 });
    expect((await guestOf(f, SINGLE)).roomType).toBe("Single");
    expect(shown(await upload(f))).toEqual([]);
  });

  test("names groups the Job Card does not have, saves the guests, and fills them once they are made", async () => {
    const f = await setup();
    await savedByOldImport(f);
    const { previews, result } = await upload(f);
    expect(previews[0]?.groupsNotFound).toEqual(
      GROUPS.map((name) => ({ guests: OLD_ROWS / GROUPS.length, name }))
    );
    expect(result).toMatchObject({ failed: 0, updated: OLD_ROWS });
    expect(await guestOf(f, SINGLE)).toMatchObject({ hotelAllocation: "Synthetic Palace" });
    expect((await guestOf(f, SINGLE)).travelBatchId).toBeUndefined();
    await makeGroups(f);
    expect(counted(await upload(f))).toEqual({
      created: 0,
      failed: 0,
      leftOut: 0,
      updated: OLD_ROWS,
    });
    const all = await travellersOf(f);
    expect(all.filter(({ travelBatchId }) => travelBatchId)).toHaveLength(OLD_ROWS);
  });

  test("keeps what staff changed by hand, shows both values, and takes the sheet's when told", async () => {
    const f = await withOldRows();
    const [renamed, guest, south] = await Promise.all([
      guestOf(f, 1),
      guestOf(f, 2),
      f.t.run(async (ctx) =>
        (await ctx.db.query("travelBatches").collect()).find(
          ({ batchReference }) => batchReference === "South"
        )
      ),
    ]);
    await change(f, renamed, { fullName: "Asha Byhand", givenName: "Asha", surname: "Byhand" });
    await change(f, guest, {
      contactNo: "9111111111",
      foodPreference: "Jain",
      hotelAllocation: "Synthetic Lodge",
      roomType: "Triple",
      specialRequests: "Ground floor",
      travelBatchId: south?._id,
    });
    const rows = oldSheet(OLD_ROWS);
    rows[2] = edited(2, { Remarks: "Top floor" });
    const kept = await upload(f, sheet(rows));
    expect(counted(kept)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: OLD_ROWS });
    const C2 = "FamilyC2 Guest2";
    expect(shown(kept)).toEqual([
      ["Asha Byhand", "Name", "Asha Byhand", "FamilyB1 Guest1"],
      [C2, "Phone", "9111111111", "9000000002"],
      [C2, "Food", "Jain", "Veg"],
      [C2, "Room type", "Triple", "Twin"],
      [C2, "Hotel", "Synthetic Lodge", "Synthetic Bay"],
      [C2, "Special requests", "Ground floor", "Top floor"],
      [C2, "Travel in Series", "South", "West"],
      ["FamilyJ9 Guest9", "Room type", "Twin", "Single"],
    ]);
    const get = (id: Id<"travellers">) => f.t.run((ctx) => ctx.db.get("travellers", id));
    expect(await get(renamed._id)).toMatchObject({
      fullName: "Asha Byhand",
      hotelAllocation: "Synthetic Palace",
      travelBatchReference: "South",
    });
    expect(await get(guest._id)).toMatchObject({
      contactNo: "9111111111",
      email: "guest2@example.test",
      foodPreference: "Jain",
      hotelAllocation: "Synthetic Lodge",
      roomType: "Triple",
      specialRequests: "Ground floor",
      travelBatchReference: "South",
    });
    expect(messageFor(kept, 2)).toBe(
      "Kept as saved: phone, food, room type, hotel, special requests, Travel in Series. The sheet has other values."
    );
    const settled = await travellersOf(f);
    await upload(f, sheet(rows));
    expect(await travellersOf(f)).toEqual(settled);

    // The sheet's values for one guest only.
    const taken = await upload(f, sheet(rows), (row) =>
      row.travellerId === guest._id ? takeSheet(row) : undefined
    );
    expect(await get(guest._id)).toMatchObject({
      contactNo: "9000000002",
      foodPreference: "Veg",
      specialRequests: "Top floor",
      travelBatchReference: "West",
    });
    expect((await get(renamed._id))?.fullName).toBe("Asha Byhand");
    expect(messageFor(taken, 2)).toContain("Taken from the sheet: phone, food,");
  });

  test("follows a corrected sheet where nobody touched what the last upload wrote", async () => {
    const f = await withOldRows();
    await upload(f);
    const guest = await guestOf(f, 2);
    await change(f, guest, { travelHub: "Pune" });
    const rows = oldSheet(OLD_ROWS);
    rows[2] = edited(2, { "Contact Number": "9222222222", HUB: "Kochi" });
    const again = await upload(f, sheet(rows));
    expect(
      again.preview[2]?.changes?.map(({ label, saved, sheet: to }) => [label, saved, to])
    ).toEqual([["Phone", "9000000002", "9222222222"]]);
    expect(again.preview[2]?.differences?.map(({ label }) => label)).toEqual(["Hub"]);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", guest._id))).toMatchObject({
      contactNo: "9222222222",
      travelHub: "Pune",
    });
  });

  test("keeps and names a value that changed between the check and the upload", async () => {
    const f = await withOldRows();
    const guest = await guestOf(f, 2);
    await change(f, guest, { foodPreference: "Jain" });
    const again = await upload(f, sheet(), (row) =>
      row.travellerId === guest._id ? { takeSheet: { foodPreference: "shown-before" } } : undefined
    );
    expect((await guestOf(f, 2)).foodPreference).toBe("Jain");
    expect(messageFor(again, 2)).toBe(
      "Kept, because it changed on the Job Card after the check: food."
    );
  });

  test.each([
    ["verified", { checkStatus: "verified" as const }, "verified"],
    ["corrected without a check", {}, "saved"],
  ])(
    "keeps a passport number that staff %s, until the sheet's is chosen",
    async (_how, check, word) => {
      const f = await withOldRows();
      const guest = await guestOf(f, 3);
      const number = "T7777777";
      await f.t.run(async (ctx) => {
        await ctx.db.patch("passportDetails", (await detailsOf(ctx, guest._id))._id, {
          ...check,
          encryptedPayload: encryptPassportFields({ dateOfBirth: "1963-03-04", number }),
          lastFour: "7777",
          passportNumberHash: hash(number),
        });
      });
      const again = await upload(f);
      expect(counted(again)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: OLD_ROWS });
      expect(shown(again)[0]).toEqual([
        "FamilyD3 Guest3",
        "Passport number",
        "****7777",
        "****0003",
      ]);
      expect(messageFor(again, 3)).toContain(`The ${word} passport details stay as they are.`);
      expect((await openedPassport(f, guest._id))?.number).toBe(number);
      await upload(f, sheet(), takeSheet);
      expect((await openedPassport(f, guest._id))?.number).toBe("T1000003");
      expect(await passportsOf(f)).toHaveLength(OLD_ROWS - 1);
    }
  );

  test("leaves out a guest whom staff removed, with the day, unless the person uploading adds them", async () => {
    const f = await withOldRows();
    const [withPassport, without] = await Promise.all([guestOf(f, 4), guestOf(f, 5)]);
    await f.ops.mutation(api.crm.travellers.removeMany, {
      travellerIds: [withPassport._id, without._id],
    });
    const again = await upload(f);
    const removed = again.preview.filter(({ isRemoved }) => isRemoved);
    // Nothing on record knows a guest without a passport number again.
    expect(removed.map(({ action }) => action)).toEqual(["refuse"]);
    for (const { message } of removed) {
      expect(message).toMatch(REMOVED_ON_A_DAY);
    }
    expect(counted(again)).toEqual({ created: 1, failed: 0, leftOut: 1, updated: OLD_ROWS - 2 });
    expect(counted(await upload(f))).toEqual({
      created: 0,
      failed: 0,
      leftOut: 1,
      updated: OLD_ROWS - 1,
    });
    expect(await travellersOf(f)).toHaveLength(OLD_ROWS - 1);

    const added = await upload(f, sheet(), ({ id }) =>
      id === removed[0]?.id ? { addRemoved: true } : undefined
    );
    expect(counted(added)).toMatchObject({ created: 1, failed: 0 });
    expect(await travellersOf(f)).toHaveLength(OLD_ROWS);
  });

  test("leaves a cancelled guest cancelled, and says so", async () => {
    const f = await withOldRows();
    const guest = await guestOf(f, 6);
    await f.t.run((ctx) => ctx.db.patch("travellers", guest._id, { cancellation: true }));
    const again = await upload(f);
    expect(messageFor(again, 6)).toBe("This guest is cancelled on the Job Card and stays so.");
    expect(again.preview[6]?.message).toBe(messageFor(again, 6));
    expect((await guestOf(f, 6)).cancellation).toBe(true);
  });

  test("puts each change of the sheet on the right guest", async () => {
    const f = await withOldRows();
    const [renamed, corrected, leftOut] = await Promise.all([
      guestOf(f, 10),
      guestOf(f, 11),
      guestOf(f, 12),
    ]);
    const rows = oldSheet(OLD_ROWS);
    rows[10] = edited(10, { Surname: "Newname" });
    rows[11] = edited(11, { "Passport Number": "T8888888" });
    // Two people of one name, told apart by everything else.
    rows[13] = edited(13, { "Given Name": "Same", Surname: "Name" });
    rows[14] = edited(14, { "Given Name": "Same", Surname: "Name" });
    rows.splice(12, 1);
    rows.push(oldSheetRow(500));
    const kept = await upload(f, sheet(rows));
    expect(counted(kept)).toEqual({ created: 1, failed: 0, leftOut: 0, updated: OLD_ROWS - 1 });
    expect(shown(kept)).toEqual([
      ["FamilyJ9 Guest9", "Room type", "Twin", "Single"],
      ["FamilyK10 Guest10", "Name", "FamilyK10 Guest10", "Newname Guest10"],
      ["FamilyL11 Guest11", "Passport number", "****0011", "****8888"],
      ["FamilyN13 Guest13", "Name", "FamilyN13 Guest13", "Name Same"],
      ["FamilyO14 Guest14", "Name", "FamilyO14 Guest14", "Name Same"],
    ]);
    expect(counted(await upload(f, sheet(rows), takeSheet))).toEqual({
      created: 0,
      failed: 0,
      leftOut: 0,
      updated: OLD_ROWS,
    });
    const now = await travellersOf(f);
    expect(now).toHaveLength(OLD_ROWS + 1);
    const named = (id: Id<"travellers">) => now.find(({ _id }) => _id === id)?.fullName;
    expect(named(renamed._id)).toBe("Newname Guest10");
    expect((await openedPassport(f, corrected._id))?.number).toBe("T8888888");
    expect(named(leftOut._id)).toBe(leftOut.fullName);
    expect(now.filter(({ fullName }) => fullName === "Name Same")).toHaveLength(2);
    expect(await passportsOf(f)).toHaveLength(OLD_ROWS);
  });

  test("gives the guest without a passport theirs, and finds numbers stored without a hash or with spaces", async () => {
    const f = await withOldRows();
    const without = await guestOf(f, 5);
    await f.t.run(async (ctx) => {
      const passports = await ctx.db.query("passportDetails").collect();
      await ctx.db.patch("passportDetails", passports[0]._id, {
        lastFour: undefined,
        passportNumberHash: undefined,
      });
      await ctx.db.patch("passportDetails", passports[1]._id, {
        encryptedPayload: encryptPassportFields({ number: "T 1000001" }),
        passportNumberHash: hash("T 1000001"),
      });
    });
    const rows = oldSheet(OLD_ROWS);
    rows[0] = edited(0, { "Contact Number": "", Surname: "Renamed" });
    rows[5] = edited(5, { "Passport Number": "T5555555" });
    const again = await upload(f, sheet(rows));
    expect(counted(again)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: OLD_ROWS });
    expect(await travellersOf(f)).toHaveLength(OLD_ROWS);
    expect((await openedPassport(f, without._id))?.number).toBe("T5555555");
    expect(await passportsOf(f)).toHaveLength(OLD_ROWS);
  });

  test("finishes an upload that was cut off half way", async () => {
    const f = await withOldRows();
    const rows = sheet([...oldSheet(OLD_ROWS), ...oldSheet(75).slice(OLD_ROWS)]);
    const requests = await passengerImportCommitRequests(
      f.jobCardId,
      rows,
      "00000000-0000-4000-9000-000000000001"
    );
    expect(requests.length).toBe(2);
    await f.ops.action(api.crm.importActions.commitPassengerImport, requests[0]);
    // It goes on where the first one stopped, and counts the sheet as one upload.
    expect(counted(await upload(f, rows))).toEqual({
      created: 45,
      failed: 0,
      leftOut: 0,
      updated: OLD_ROWS,
    });
    expect(await travellersOf(f)).toHaveLength(75);
    const log = await f.t.run((ctx) => ctx.db.query("activityLogs").order("desc").first());
    expect(log?.message).toContain("75 travellers imported");
  });

  test("another number for one name: the phone tells when no birth date does, and else staff are asked", async () => {
    const f = await setup();
    await savedByOldImport(f, "plain");
    const cells = PLAIN_HEADINGS.map((heading) => oldSheetRow(1)[at(heading)]);
    cells[3] = "T8888888";
    const sameGuest = await upload(f, rowsOfSheet("traveller", [...PLAIN_HEADINGS], cells));
    expect(shown(sameGuest)).toEqual([
      ["FamilyB1 Guest1", "Passport number", "****0001", "****8888"],
    ]);
    cells[2] = "";
    cells[3] = "T6666666";
    const asked = await upload(f, rowsOfSheet("traveller", [...PLAIN_HEADINGS], cells));
    expect(counted(asked)).toEqual({ created: 0, failed: 1, leftOut: 0, updated: 0 });
    expect(messageFor(asked, 0)).toContain("on the Job Card with another passport number");
    expect(await travellersOf(f)).toHaveLength(PLAIN_ROWS);
  });

  test("finds the guest of a ticketing sheet, given names first, by a corrected number", async () => {
    const f = await withOldRows();
    const guest = await guestOf(f, 11);
    await change(f, guest, { fullName: "Guest11 FamilyL11" });
    const rows = oldSheet(OLD_ROWS);
    rows[11] = edited(11, { "Passport Number": "T8888888" });
    const again = await upload(f, sheet(rows), takeSheet);
    expect(counted(again)).toEqual({ created: 0, failed: 0, leftOut: 0, updated: OLD_ROWS });
    expect((await openedPassport(f, guest._id))?.number).toBe("T8888888");
  });

  test("a rooming sheet changes the room and leaves the hotel", async () => {
    const f = await withOldRows();
    await upload(f);
    const headings = ["Surname", "Given Name", "Passport Number", "ROOMING Category"];
    const cells = headings.slice(0, 3).map((heading) => oldSheetRow(SINGLE)[at(heading)]);
    await upload(f, rowsOfSheet("rooming", headings, [...cells, "Triple"]), takeSheet);
    expect(await guestOf(f, SINGLE)).toMatchObject({
      hotelAllocation: "Synthetic Palace",
      roomType: "Triple",
    });
  });

  test("an empty cell or NA takes nobody out of their group", async () => {
    const f = await withOldRows();
    await upload(f);
    const headings = ["Surname", "Given Name", "Passport Number", "Travel Batch"];
    const cells = (batch: string) => [
      ...headings.slice(0, 3).map((heading) => oldSheetRow(SINGLE)[at(heading)]),
      batch,
    ];
    for (const said of ["", "NA", "-"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each upload starts from what the last one left.
      await upload(f, rowsOfSheet("traveller", headings, cells(said)));
      expect((await guestOf(f, SINGLE)).travelBatchReference).toBe("North");
    }
    await upload(f, rowsOfSheet("traveller", headings, cells("South")));
    expect((await guestOf(f, SINGLE)).travelBatchReference).toBe("South");
  });
});
