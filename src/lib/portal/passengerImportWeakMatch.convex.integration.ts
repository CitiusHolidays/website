import { getFunctionAddress } from "convex/server";
import { describe, expect, test } from "vitest";
import { api, internal } from "../../../convex/_generated/api";
import type { ActionCtx } from "../../../convex/_generated/server";
import { preparePassengerRows } from "../../../convex/crm/importRows";
import {
  IMPORT_CONFLICT_MESSAGE,
  IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
} from "../../../convex/crm/importWorkerPolicy";
import { OPERATION_STALL_THRESHOLD_MS } from "../../../convex/crm/operationTimePolicy";
import { commitPassengerImportAction } from "../../../convex/crm/passengerImportCommit";
import { encryptPassportFields, keyedHash as hash } from "../../../convex/lib/encryption";
import {
  commitRows,
  type Guest,
  type Harness,
  importOne,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  passportsOf,
  previewRows,
  type SheetRow,
  setup,
  travellersOf,
  UPDATED,
} from "../../../test-helpers/passengerImportHarness";
import {
  combinePassengerImportBatchResults,
  passengerImportCommitRequests,
  passengerImportPreviewRequests,
  runPassengerImportBatchSequence,
} from "./passengerImportClient";
import { toPassengerImportInput } from "./passengerImportRows";
import { PASSENGER_EXPORT_HEADERS, PASSPORT_EXPORT_HEADERS } from "./passengerSpreadsheetHeaders";
import { parsePassengerWorkbook, parsePassportWorkbook } from "./spreadsheetImports";

installImportEncryptionKey();

/** What receipts of 2026 hold, word for word. Typed out, so that nobody can change it along with the code. */
const CLASH_SAVED_UNTIL_2027 =
  "Another guest on this Job Card now matches this row by passport number or import identity. Resolve the conflict on the Job Card before retrying, or update the guest directly.";

const FINALIZE_BATCH_MUTATION = "crm/imports:finalizePassengerImportBatch";
const RECORD_OPERATION_BATCH_MUTATION = "crm/imports:recordPassengerImportOperationBatch";

/** Runs the first batch through the real action with one finalization mutation failing before it runs. */
async function commitFirstBatchWithFailure(f: Harness, rows: SheetRow[], failingMutation: string) {
  const [request] = await passengerImportCommitRequests(f.jobCardId, rows);
  if (!request) {
    throw new Error("expected a first passenger import commit request");
  }
  const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("expected portal access");
  }
  return await f.ops.action(async (ctx) => {
    const wrapped: ActionCtx = {
      ...ctx,
      runMutation: (reference, ...rest) => {
        if (getFunctionAddress(reference).name === failingMutation) {
          return Promise.reject(new Error(`simulated failure before ${failingMutation}`));
        }
        return ctx.runMutation(reference, ...rest);
      },
    };
    return await commitPassengerImportAction(wrapped, access, request);
  });
}

describe("a sheet row that only a name ties to a guest", () => {
  const SAME_NAME =
    "Two or more guests on this Job Card have this name. Give the row the passport number saved for the right guest and import again, or change the guest on the Job Card.";
  const ON_ANOTHER_ROW =
    "This row has the name of a guest whose own passport number is on another row of this sheet, so it may mean another person. Add that person to the Job Card with this passport number, then import again.";
  const NEW_NUMBER = "X0000001";
  const DETAILS = {
    dateOfBirth: "1974-08-12",
    expiryDate: "2032-04-15",
    issueDate: "2022-04-16",
    nationality: "UTO",
    placeOfBirth: "ZENITH",
    placeOfIssue: "ZENITH CITY",
  };
  const ANNA = { fullName: "ERIKSSON ANNA", givenName: "ANNA", surname: "ERIKSSON" };
  const VERIFIED_ANNA = { ...ANNA, details: DETAILS, number: KNOWN_NUMBER };
  const NAME_KEY = "eriksson-anna";

  const NAME_CELLS = { "GIVEN NAME": "ANNA", SURNAME: "ERIKSSON" };
  /** Anna's own row, as the export prints it. */
  const OWN_ROW = {
    ...NAME_CELLS,
    "Date of Birth As per passport": "12-Aug-1974",
    "Passport expiry date": "15-Apr-2032",
    "Passport Issue date": "16-Apr-2022",
    "Passport Number": KNOWN_NUMBER,
  };

  type Cells = Record<string, string>;
  /** Exported cells, edited by staff and read by the parser and mapper of the import window. */
  const sheetOf = (
    parse: typeof parsePassportWorkbook,
    headers: string[],
    rows: Cells[]
  ): SheetRow[] => {
    const parsed = parse({
      SheetNames: ["Passport"],
      Sheets: {
        Passport: [headers, ...rows.map((cells) => headers.map((header) => cells[header] ?? ""))],
      },
    });
    expect(parsed).toMatchObject({ errors: [], skipped: [] });
    return parsed.rows.map(toPassengerImportInput);
  };
  const passportSheet = (...rows: Cells[]) =>
    sheetOf(parsePassportWorkbook, PASSPORT_EXPORT_HEADERS, rows);

  /** Rows that must say why, by their place in the sheet; the rest are saved. */
  async function expectRefused(f: Harness, rows: SheetRow[], reasons: Record<number, string>) {
    const refused = Object.keys(reasons).length;
    expect((await previewRows(f, rows)).map(({ action, message }) => [action, message])).toEqual(
      rows.map((_row, index) =>
        reasons[index] ? ["refuse", reasons[index]] : ["update", undefined]
      )
    );
    const result = await commitRows(f, rows);
    expect(result).toMatchObject({
      created: 0,
      failed: refused,
      updated: rows.length - refused,
    });
    expect(result.rowResults.map(({ disposition, message }) => [disposition, message])).toEqual(
      rows.map((_row, index) =>
        reasons[index] ? ["failed", reasons[index]] : ["updated", undefined]
      )
    );
  }
  const everything = async (f: Harness) => [await travellersOf(f), await passportsOf(f)];

  test("is refused when the guest it finds has an import key that holds only the name", async () => {
    // Two guests of one name, neither with a number; the first came from a sheet with names alone.
    const f = await setup({ ...ANNA, importKey: NAME_KEY }, ANNA);
    const before = await everything(f);
    const rows = passportSheet({
      ...NAME_CELLS,
      "Date of Birth As per passport": "12-Aug-1974",
      "Passport expiry date": "15-Apr-2032",
    }).map((row) => ({ ...row, importKey: NAME_KEY }));
    await expectRefused(f, rows, { 0: SAME_NAME });
    // The sheet with only names again: its key is that guest's, and says no more.
    const [again] = passportSheet(NAME_CELLS);
    expect(again.importKey).toBe(NAME_KEY);
    await expectRefused(f, [again], { 0: SAME_NAME });
    expect(await everything(f)).toEqual(before);
  });

  test("is refused when a ticketing sheet has a number nobody has for one of two such guests", async () => {
    const f = await setup({ ...VERIFIED_ANNA, importKey: NAME_KEY }, ANNA);
    const before = await everything(f);
    const rows = sheetOf(parsePassengerWorkbook, PASSENGER_EXPORT_HEADERS, [
      { "Name As per Govt. ID Proof": "ERIKSSON ANNA", "Passport no ": NEW_NUMBER },
    ]);
    expect(rows[0]).toMatchObject({ importKey: NAME_KEY, importKind: "passenger" });
    await expectRefused(f, rows, { 0: SAME_NAME });
    expect(await everything(f)).toEqual(before);
  });

  test.each([
    ["the other way round", "ANNA ERIKSSON"],
    ["otherwise, with the same parts", "ERIKSSON A."],
  ])("is refused when another guest has the full name %s", async (_case, fullName) => {
    // The sheet prints both guests as ERIKSSON / ANNA.
    const f = await setup({ ...ANNA, fullName }, VERIFIED_ANNA);
    const before = await everything(f);
    await expectRefused(f, passportSheet({ ...NAME_CELLS, "Contact Number": "9000000099" }), {
      0: SAME_NAME,
    });
    const typed = { ...NAME_CELLS, "Passport Number": NEW_NUMBER };
    await expectRefused(f, passportSheet(typed), { 0: SAME_NAME });
    expect(await everything(f)).toEqual(before);

    // The whole sheet: the row with her own number still finds the verified guest.
    await expectRefused(f, passportSheet(typed, OWN_ROW), { 0: SAME_NAME });
    const [, passports] = await everything(f);
    expect(passports).toEqual(before[1]);
  });

  test.each([
    ["before", [0, 1]],
    ["after", [1, 0]],
  ])(
    "is refused when it stands %s the row with that guest's own number",
    async (_case, [own, other]) => {
      const f = await setup(VERIFIED_ANNA);
      const cells = [{ ...OWN_ROW, "Passport Number": NEW_NUMBER }];
      cells.splice(own, 0, OWN_ROW);
      await expectRefused(f, passportSheet(...cells), { [other]: ON_ANOTHER_ROW });
      const [record] = await passportsOf(f);
      expect(record).toMatchObject({
        checkStatus: "verified",
        passportNumberHash: hash(KNOWN_NUMBER),
      });
      expect(await travellersOf(f)).toHaveLength(1);
    }
  );

  test("is refused when the guest's own number stands in another part of a long sheet", async () => {
    const f = await setup(VERIFIED_ANNA);
    const before = await everything(f);
    const rows = passportSheet({ ...OWN_ROW, "Passport Number": NEW_NUMBER });
    const sheet = {
      jobCardId: f.jobCardId,
      otherPassportNumbers: ["Y7654321", KNOWN_NUMBER.toLowerCase()],
      rows,
    };
    const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, sheet);
    expect(preview.rows).toMatchObject([{ action: "refuse", message: ON_ANOTHER_ROW }]);
    const refused = await f.ops.action(api.crm.importActions.commitPassengerImport, sheet);
    expect(refused).toMatchObject({ created: 0, failed: 1, updated: 0 });
    expect(refused.rowResults).toMatchObject([{ message: ON_ANOTHER_ROW }]);
    expect(await everything(f)).toEqual(before);
  });

  test("is refused when birth date and contact point to a guest whose own number is on another row", async () => {
    const importKey = "eriksson-anna|1974-08-12|9000000001";
    const f = await setup({ ...VERIFIED_ANNA, importKey });
    const cells = { "Name As per Govt. ID Proof": "ANNA", SURNAME: "ERIKSSON" };
    const rows = sheetOf(parsePassengerWorkbook, PASSENGER_EXPORT_HEADERS, [
      { ...cells, "Passport no ": KNOWN_NUMBER },
      { ...cells, "Passport no ": NEW_NUMBER },
    ]);
    rows[1].importKey = importKey;
    const before = await passportsOf(f);
    await expectRefused(f, rows, { 1: ON_ANOTHER_ROW });
    expect(await passportsOf(f)).toEqual(before);
  });

  test("still brings a passport typed for the one guest who has the name", async () => {
    const f = await setup(
      { ...ANNA, importKey: NAME_KEY },
      { fullName: "ERIKSSON MARIA", givenName: "MARIA", surname: "ERIKSSON" }
    );
    const rows = passportSheet({ ...NAME_CELLS, "Passport Number": NEW_NUMBER });
    expect(await importOne(f, rows[0])).toEqual(UPDATED);
    const [record] = await passportsOf(f);
    expect(record).toMatchObject({
      passportNumberHash: hash(NEW_NUMBER),
      travellerId: f.ids[0],
    });
  });

  test("still finds its guest by a name-only key after staff gave them another name", async () => {
    const f = await setup({
      fullName: "ERIKSSON ANNE",
      givenName: "ANNE",
      importKey: NAME_KEY,
      surname: "ERIKSSON",
    });
    expect(await importOne(f, passportSheet(NAME_CELLS)[0])).toEqual(UPDATED);
    const two = await setup(
      { ...ANNA, fullName: "ERIKSSON ANNE", givenName: "ANNE", importKey: NAME_KEY },
      ANNA
    );
    // Another guest has the name now, so the old key says nothing.
    const [row] = passportSheet(NAME_CELLS);
    expect(await previewRows(two, [row])).toMatchObject([
      { action: "update", travellerId: two.ids[1] },
    ]);
    expect(await commitRows(two, [row])).toMatchObject({ failed: 0, updated: 1 });
    expect((await travellersOf(two)).map(({ fullName }) => fullName)).toEqual([
      "ERIKSSON ANNE",
      "ERIKSSON ANNA",
    ]);
  });

  test("changes nothing when an exported sheet comes back as it was", async () => {
    const f = await setup(VERIFIED_ANNA, {
      details: { ...DETAILS, dateOfBirth: "1980-01-02" },
      fullName: "ANNA ERIKSSON",
      givenName: "ANNA",
      number: "Y7654321",
      surname: "ERIKSSON",
    });
    const before = await passportsOf(f);
    const rows = passportSheet(OWN_ROW, {
      ...OWN_ROW,
      "Date of Birth As per passport": "02-Jan-1980",
      "Passport Number": "Y7654321",
    });
    await expectRefused(f, rows, {});
    expect(await passportsOf(f)).toEqual(before);
  });
});

describe("two rows of one sheet that share a passport number, one with a space", () => {
  const REASON =
    "Two or more guests on this Job Card have this name. Give the row the passport number saved for the right guest and import again, or change the guest on the Job Card.";
  const ON_ANOTHER_ROW =
    "This row has the name of a guest whose own passport number is on another row of this sheet, so it may mean another person. Add that person to the Job Card with this passport number, then import again.";
  const ANNA_CELLS = { "GIVEN NAME": "ANNA", SURNAME: "ERIKSSON" };
  const BOB_CELLS = {
    "GIVEN NAME": "BOB",
    "Passport Number": "X0000001",
    SURNAME: "OTHER",
  };
  const ANNA_ROW = {
    ...ANNA_CELLS,
    "Passport Number": "X000 0001",
  };
  const FILLER = (index: number) => ({
    "GIVEN NAME": `GUEST${index}`,
    SURNAME: "FILLER",
  });

  /**
   * The rows as the server may get them. The window lists the second row with one number as a
   * duplicate, however it is written, so each row is read from a sheet of its own, at its own place.
   */
  const sheet = (...cells: Record<string, string>[]) =>
    cells.flatMap((row, index): SheetRow[] => {
      const parsed = parsePassportWorkbook({
        SheetNames: ["Passport"],
        Sheets: {
          Passport: [
            PASSPORT_EXPORT_HEADERS,
            ...Array.from({ length: index }, () => PASSPORT_EXPORT_HEADERS.map(() => "")),
            PASSPORT_EXPORT_HEADERS.map((header) => row[header] ?? ""),
          ],
        },
      });
      expect(parsed).toMatchObject({ errors: [], skipped: [] });
      return parsed.rows.map(toPassengerImportInput);
    });

  const twoAnnas = () =>
    setup(
      { fullName: "ERIKSSON ANNA", givenName: "ANNA", surname: "ERIKSSON" },
      { fullName: "ERIKSSON ANNA", givenName: "ANNA", surname: "ERIKSSON" }
    );

  const rowIds = (rows: SheetRow[]) => {
    const anna = rows.find((row) => row.fullName === "ERIKSSON ANNA");
    const bob = rows.find((row) => row.fullName === "OTHER BOB");
    if (!(anna && bob)) {
      throw new Error("expected the Anna and Bob rows");
    }
    return { annaId: anna.id, bobId: bob.id };
  };

  async function uiPreview(f: Harness, rows: SheetRow[]) {
    const requests = await passengerImportPreviewRequests(f.jobCardId, rows);
    const results = await Promise.all(
      requests.map((request) => f.ops.action(api.crm.importActions.previewPassengerImport, request))
    );
    return results.flatMap((result) => result.rows);
  }

  async function uiCommitBatches(f: Harness, rows: SheetRow[]) {
    const requests = await passengerImportCommitRequests(f.jobCardId, rows);
    const batches = await runPassengerImportBatchSequence(requests, (request) =>
      f.ops.action(api.crm.importActions.commitPassengerImport, request)
    );
    return {
      batches,
      combined: combinePassengerImportBatchResults(batches, rows.length),
    };
  }

  async function uiCommit(f: Harness, rows: SheetRow[]) {
    return (await uiCommitBatches(f, rows)).combined;
  }

  async function commitFirstBatch(f: Harness, rows: SheetRow[]) {
    const [first] = await passengerImportCommitRequests(f.jobCardId, rows);
    if (!first) {
      throw new Error("expected a first passenger import batch");
    }
    return await f.ops.action(api.crm.importActions.commitPassengerImport, first);
  }

  const splitRows = (first: Record<string, string>, last: Record<string, string>) =>
    sheet(first, ...Array.from({ length: 49 }, (_, index) => FILLER(index)), last);
  const everything = async (f: Harness) => [await travellersOf(f), await passportsOf(f)];
  const bobOf = async (f: Harness) =>
    (await travellersOf(f)).find(({ fullName }) => fullName === "OTHER BOB");
  const detailsOf = async (f: Harness, travellerId: string | undefined) =>
    (await passportsOf(f)).filter((details) => details.travellerId === travellerId);
  const receiptsOf = (f: Harness) => f.t.run((ctx) => ctx.db.query("crmImportBatches").collect());

  test.each([
    ["Bob then Anna", [BOB_CELLS, ANNA_ROW]],
    ["Anna then Bob", [ANNA_ROW, BOB_CELLS]],
  ] as const)(
    "one server batch refuses the refused row and keeps Bob (%s)",
    async (_order, cells) => {
      const f = await twoAnnas();
      const rows = sheet(...cells);
      const { annaId, bobId } = rowIds(rows);
      const preview = await previewRows(f, rows);
      expect(preview.find((row) => row.id === annaId)).toMatchObject({
        action: "refuse",
        message: REASON,
      });
      expect(preview.find((row) => row.id === bobId)).toMatchObject({ action: "create" });

      const result = await commitRows(f, rows);
      expect(result).toMatchObject({ created: 1, failed: 1, total: 2, updated: 0 });
      expect(result.rowResults).toHaveLength(2);
      expect(result.rowResults?.find((row) => row.id === annaId)).toMatchObject({
        disposition: "failed",
        message: REASON,
      });
      expect(result.rowResults?.find((row) => row.id === bobId)).toMatchObject({
        disposition: "created",
      });
      const guests = await travellersOf(f);
      expect(guests.map(({ fullName }) => fullName).sort()).toEqual([
        "ERIKSSON ANNA",
        "ERIKSSON ANNA",
        "OTHER BOB",
      ]);
      const bob = guests.find(({ fullName }) => fullName === "OTHER BOB");
      const bobDetails = (await passportsOf(f)).filter(
        (details) => details.travellerId === bob?._id
      );
      expect(bobDetails).toHaveLength(1);
      expect(bobDetails[0]?.passportNumberHash).toBe(hash("X0000001"));
    }
  );

  test.each([
    ["single", "Bob then Anna", [BOB_CELLS, ANNA_ROW]],
    ["single", "Anna then Bob", [ANNA_ROW, BOB_CELLS]],
    ["split", "Bob then Anna", [BOB_CELLS, ANNA_ROW]],
    ["split", "Anna then Bob", [ANNA_ROW, BOB_CELLS]],
  ] as const)(
    "the UI batching path in a %s partition (%s) preserves the refusal and every row",
    async (partition, _order, cells) => {
      const f = await twoAnnas();
      const ordered =
        partition === "split"
          ? [cells[0], ...Array.from({ length: 49 }, (_, index) => FILLER(index)), cells[1]]
          : [...cells];
      const rows = sheet(...ordered);
      const { annaId, bobId } = rowIds(rows);
      const preview = await uiPreview(f, rows);
      expect(preview).toHaveLength(rows.length);
      expect(preview.find((row) => row.id === annaId)).toMatchObject({
        action: "refuse",
        message: REASON,
      });
      expect(preview.find((row) => row.id === bobId)).toMatchObject({ action: "create" });

      const result = await uiCommit(f, rows);
      expect(result).toMatchObject({
        created: rows.length - 1,
        failed: 1,
        total: rows.length,
        updated: 0,
      });
      expect(result.rowResults).toHaveLength(rows.length);
      expect(new Set(result.rowResults.map((row) => row.id)).size).toBe(rows.length);
      expect(result.rowResults.find((row) => row.id === annaId)).toMatchObject({
        disposition: "failed",
        message: REASON,
      });
      expect(result.rowResults.find((row) => row.id === bobId)).toMatchObject({
        disposition: "created",
      });

      const guests = await travellersOf(f);
      expect(guests).toHaveLength(rows.length + 1);
      expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(2);
      expect(guests.filter(({ fullName }) => fullName === "OTHER BOB")).toHaveLength(1);
      expect(guests.filter(({ fullName }) => fullName.startsWith("FILLER "))).toHaveLength(
        partition === "split" ? 49 : 0
      );
      const bob = guests.find(({ fullName }) => fullName === "OTHER BOB");
      const bobDetails = (await passportsOf(f)).filter(
        (details) => details.travellerId === bob?._id
      );
      expect(bobDetails).toHaveLength(1);
      expect(bobDetails[0]?.passportNumberHash).toBe(hash("X0000001"));
    }
  );

  test("a reload after the first batch still refuses Anna and keeps Bob as OTHER BOB", async () => {
    const f = await twoAnnas();
    const rows = splitRows(BOB_CELLS, ANNA_ROW);
    const { annaId, bobId } = rowIds(rows);
    const firstBatch = await commitFirstBatch(f, rows);
    expect(firstBatch).toMatchObject({ created: 50, failed: 0, total: 50, updated: 0 });
    const bob = await bobOf(f);
    expect(bob).toBeTruthy();

    // Closing and reopening the window drops its preview; the same workbook is asked again.
    const freshPreview = await uiPreview(f, rows);
    expect(freshPreview.find((row) => row.id === bobId)).toMatchObject({
      action: "update",
      travellerId: bob?._id,
    });
    expect(freshPreview.find((row) => row.id === annaId)).toMatchObject({
      action: "refuse",
      message: REASON,
    });

    const retried = await uiCommitBatches(f, rows);
    expect(retried.combined.operationId).toBe(firstBatch.operationId);
    expect(retried.batches[1]).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(retried.batches[1]?.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    expect(retried.combined).toMatchObject({ failed: 1, updated: 0 });

    const guests = await travellersOf(f);
    expect(guests.filter(({ fullName }) => fullName === "OTHER BOB")).toHaveLength(1);
    expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(2);
    expect((await bobOf(f))?._id).toBe(bob?._id);
    const bobDetails = await detailsOf(f, bob?._id);
    expect(bobDetails).toHaveLength(1);
    expect(bobDetails[0]?.passportNumberHash).toBe(hash("X0000001"));
    const refusedReceipts = (await receiptsOf(f)).filter((receipt) => receipt.failed > 0);
    expect(refusedReceipts).toHaveLength(1);
    expect(refusedReceipts[0]).toMatchObject({
      errors: [expect.objectContaining({ kind: "retryable", message: REASON })],
      failed: 1,
      status: "retryable",
    });
  });

  test("re-running the same workbook before any correction keeps Anna refused and Bob untouched", async () => {
    const f = await twoAnnas();
    const rows = splitRows(BOB_CELLS, ANNA_ROW);
    const { annaId } = rowIds(rows);
    const first = await uiCommitBatches(f, rows);
    expect(first.batches[1]).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    const before = await everything(f);
    expect(before[0]).toHaveLength(52);

    const retried = await uiCommitBatches(f, rows);
    expect(retried.combined.operationId).toBe(first.combined.operationId);
    expect(retried.batches[1]).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(retried.batches[1]?.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    const refusedReceipts = (await receiptsOf(f)).filter((receipt) => receipt.failed > 0);
    expect(refusedReceipts).toHaveLength(1);
    expect(refusedReceipts[0]).toMatchObject({
      errors: [expect.objectContaining({ kind: "retryable", message: REASON })],
      failed: 1,
      status: "retryable",
    });
    expect(await everything(f)).toEqual(before);
  });

  test("retrying after staff give the number to the intended Anna updates her and leaves Bob untouched", async () => {
    const f = await twoAnnas();
    const [intendedAnna, otherAnna] = f.ids;
    const rows = splitRows(BOB_CELLS, ANNA_ROW);
    const { annaId } = rowIds(rows);
    const first = await uiCommitBatches(f, rows);
    expect(first.batches[1]).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    const bobBefore = await bobOf(f);
    expect(bobBefore).toBeTruthy();
    const bobDetailsBefore = await detailsOf(f, bobBefore?._id);
    expect(bobDetailsBefore).toHaveLength(1);
    const otherAnnaBefore = (await travellersOf(f)).find(({ _id }) => _id === otherAnna);

    // A staff correction assigns the number to the intended Anna while Bob still holds it.
    await f.t.run(async (ctx) => {
      await ctx.db.insert("passportDetails", {
        createdAt: Date.now(),
        createdBy: "synthetic-ops",
        encryptedPayload: encryptPassportFields({ number: "X0000001" }),
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        status: "Received",
        travellerId: intendedAnna,
        updatedAt: Date.now(),
      });
      await ctx.db.patch("travellers", intendedAnna, {
        hasPassportScan: false,
        passportStatus: "Received",
        updatedAt: Date.now(),
      });
    });

    const retried = await uiCommitBatches(f, rows);
    expect(retried.combined.operationId).toBe(first.combined.operationId);
    expect(retried.batches[1]).toMatchObject({ created: 0, failed: 0, total: 1, updated: 1 });
    expect(retried.batches[1]?.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "updated",
    });
    expect(retried.combined).toMatchObject({ failed: 0, updated: 1 });

    const guests = await travellersOf(f);
    expect(guests.find(({ _id }) => _id === bobBefore?._id)).toEqual(bobBefore);
    expect(await detailsOf(f, bobBefore?._id)).toEqual(bobDetailsBefore);
    expect(guests.find(({ _id }) => _id === otherAnna)).toEqual(otherAnnaBefore);
    expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(2);
    expect(await detailsOf(f, intendedAnna)).toHaveLength(1);
    expect(await detailsOf(f, otherAnna)).toHaveLength(0);
  });

  test("retrying after the duplicate Anna is removed updates the remaining Anna and leaves Bob untouched", async () => {
    const f = await twoAnnas();
    const [remainingAnna, duplicateAnna] = f.ids;
    const rows = splitRows(BOB_CELLS, ANNA_ROW);
    const { annaId } = rowIds(rows);
    const first = await uiCommitBatches(f, rows);
    expect(first.batches[1]).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    const bobBefore = await bobOf(f);
    const bobDetailsBefore = await detailsOf(f, bobBefore?._id);

    await f.t.run(async (ctx) => {
      await ctx.db.delete("travellers", duplicateAnna);
    });

    const retried = await uiCommitBatches(f, rows);
    expect(retried.combined.operationId).toBe(first.combined.operationId);
    expect(retried.batches[1]).toMatchObject({ created: 0, failed: 0, total: 1, updated: 1 });
    expect(retried.batches[1]?.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "updated",
    });
    expect(retried.combined).toMatchObject({ failed: 0, updated: 1 });

    const guests = await travellersOf(f);
    expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(1);
    expect(guests.find(({ _id }) => _id === remainingAnna)?.fullName).toBe("ERIKSSON ANNA");
    expect(await detailsOf(f, remainingAnna)).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001") },
    ]);
    expect(guests.find(({ _id }) => _id === bobBefore?._id)).toEqual(bobBefore);
    expect(await detailsOf(f, bobBefore?._id)).toEqual(bobDetailsBefore);
  });

  test("retrying the reverse order still refuses Anna instead of renaming the Bob created by the second batch", async () => {
    const f = await twoAnnas();
    const rows = splitRows(ANNA_ROW, BOB_CELLS);
    const { annaId, bobId } = rowIds(rows);
    const first = await uiCommitBatches(f, rows);
    expect(first.batches[0]).toMatchObject({ created: 49, failed: 1, total: 50, updated: 0 });
    expect(first.batches[1]).toMatchObject({ created: 1, failed: 0, total: 1, updated: 0 });
    const bob = await bobOf(f);
    expect(bob).toBeTruthy();
    const [bobDetailsBefore, freshPreview] = await Promise.all([
      detailsOf(f, bob?._id),
      uiPreview(f, rows),
    ]);
    expect(freshPreview.find((row) => row.id === bobId)).toMatchObject({
      action: "update",
      travellerId: bob?._id,
    });
    expect(freshPreview.find((row) => row.id === annaId)).toMatchObject({
      action: "refuse",
      message: REASON,
    });

    const retried = await uiCommitBatches(f, rows);
    expect(retried.combined.operationId).toBe(first.combined.operationId);
    expect(retried.batches[0]).toMatchObject({ failed: 1, updated: 0 });
    expect(retried.batches[0]?.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    expect(retried.batches[1]).toMatchObject({ failed: 0, updated: 0 });
    expect(await bobOf(f)).toEqual(bob);
    expect(await detailsOf(f, bob?._id)).toEqual(bobDetailsBefore);
    const guests = await travellersOf(f);
    expect(guests.filter(({ fullName }) => fullName === "OTHER BOB")).toHaveLength(1);
    expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(2);
  });

  test("rejects client-supplied refusal text and stores only server-owned retryable refusals", async () => {
    const f = await twoAnnas();
    const rows = sheet(BOB_CELLS, ANNA_ROW);
    const { annaId } = rowIds(rows);
    const withRefusals = {
      jobCardId: f.jobCardId,
      refusedRows: [{ id: annaId, message: "client text" }],
      rows,
    };
    await expect(
      f.ops.action(api.crm.importActions.commitPassengerImport, withRefusals)
    ).rejects.toThrow("Unexpected field `refusedRows`");
    expect(await travellersOf(f)).toHaveLength(2);

    const result = await commitRows(f, rows);
    expect(result).toMatchObject({ created: 1, failed: 1, total: 2, updated: 0 });
    expect(result.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    const receipts = await receiptsOf(f);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ failed: 1, status: "retryable" });
    expect(receipts[0]?.errors).toEqual([
      expect.objectContaining({ kind: "retryable", message: REASON }),
    ]);
    const [bob, batched] = await Promise.all([
      bobOf(f),
      f.t.run((ctx) => ctx.db.query("passengerImportOperationBatches").collect()),
    ]);
    expect(batched).toMatchObject([
      {
        introducedPassports: [{ passportNumberHash: hash("X0000001"), travellerId: bob?._id }],
      },
    ]);
  });

  test.each([
    ["finalizePassengerImportBatch", FINALIZE_BATCH_MUTATION],
    ["recordPassengerImportOperationBatch", RECORD_OPERATION_BATCH_MUTATION],
  ] as const)(
    "a failure before %s keeps Bob's introduced passport and cannot rename Bob on retry",
    async (_label, failingMutation) => {
      const f = await twoAnnas();
      const rows = splitRows(BOB_CELLS, ANNA_ROW);
      const { annaId } = rowIds(rows);
      await expect(commitFirstBatchWithFailure(f, rows, failingMutation)).rejects.toThrow(
        `simulated failure before ${failingMutation}`
      );
      const bob = await bobOf(f);
      expect(bob).toBeTruthy();
      expect(await travellersOf(f)).toHaveLength(52);
      const batchesAfterFailure = await f.t.run((ctx) =>
        ctx.db.query("passengerImportOperationBatches").collect()
      );
      expect(batchesAfterFailure).toHaveLength(1);
      expect(batchesAfterFailure[0]?.introducedPassports).toEqual([
        { passportNumberHash: hash("X0000001"), travellerId: bob?._id },
      ]);
      const bobRow = rows.find((row) => row.fullName === "OTHER BOB");

      // Reopening the preview reads the persisted provenance: Anna is refused, never matched to Bob.
      const reopened = await uiPreview(f, rows);
      expect(reopened.find((row) => row.id === annaId)).toMatchObject({
        action: "refuse",
        message: REASON,
      });
      expect(reopened.find((row) => row.id === annaId)?.travellerId).not.toBe(bob?._id);
      expect(reopened.find((row) => row.id === bobRow?.id)).toMatchObject({
        action: "update",
        travellerId: bob?._id,
      });

      const [bobBefore, bobDetailsBefore] = await Promise.all([
        f.t.run(async (ctx) => (bob?._id ? await ctx.db.get("travellers", bob._id) : null)),
        detailsOf(f, bob?._id),
      ]);
      expect(bobDetailsBefore).toMatchObject([
        { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: bob?._id },
      ]);

      await f.t.run(async (ctx) => {
        await ctx.db.delete("travellers", f.ids[1]);
      });
      await f.t.run(async (ctx) => {
        const [operation] = await ctx.db.query("passengerImportOperations").collect();
        if (!operation) {
          throw new Error("expected the passenger import operation");
        }
        await ctx.db.patch("passengerImportOperations", operation._id, {
          updatedAt: Date.now() - OPERATION_STALL_THRESHOLD_MS - 1,
        });
      });

      const retried = await uiCommitBatches(f, rows);
      expect(retried.batches[0]).toMatchObject(
        failingMutation === FINALIZE_BATCH_MUTATION
          ? { created: 0, failed: 0, updated: 50 }
          : { created: 50, failed: 0, updated: 0 }
      );
      expect(retried.combined).toMatchObject(
        failingMutation === FINALIZE_BATCH_MUTATION
          ? { created: 0, failed: 0, updated: 51 }
          : { created: 50, failed: 0, updated: 1 }
      );
      expect(retried.batches[1]).toMatchObject({ created: 0, failed: 0, updated: 1 });
      const batchesAfterRetry = await f.t.run((ctx) =>
        ctx.db.query("passengerImportOperationBatches").collect()
      );
      expect(batchesAfterRetry).toHaveLength(2);
      expect(
        batchesAfterRetry.find((batch) => batch.batchIndex === 0)?.introducedPassports
      ).toEqual([{ passportNumberHash: hash("X0000001"), travellerId: bob?._id }]);
      expect(
        batchesAfterRetry.find((batch) => batch.batchIndex === 1)?.introducedPassports
      ).toEqual([{ passportNumberHash: hash("X0000001"), travellerId: f.ids[0] }]);
      const bobAfter = await f.t.run(async (ctx) =>
        bob?._id ? await ctx.db.get("travellers", bob._id) : null
      );
      expect(bobAfter).toMatchObject({
        _id: bobBefore?._id,
        fullName: "OTHER BOB",
        givenName: "BOB",
        surname: "OTHER",
      });
      expect(await detailsOf(f, bob?._id)).toEqual(bobDetailsBefore);
      const guests = await travellersOf(f);
      expect(guests.filter(({ fullName }) => fullName === "OTHER BOB")).toHaveLength(1);
      expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(1);
      expect(await detailsOf(f, f.ids[0])).toMatchObject([
        { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: f.ids[0] },
      ]);
    }
  );

  const UNCHECKED_PASSPORT: Guest["check"] = {
    checkedAt: undefined,
    checkedBy: undefined,
    checkStatus: undefined,
  };
  const EXISTING_BOB = {
    fullName: "OTHER BOB",
    givenName: "BOB",
    number: "X0000001",
    surname: "OTHER",
  };
  const EXISTING_ANNA = {
    fullName: "ERIKSSON ANNA",
    givenName: "ANNA",
    number: "X0000001",
    surname: "ERIKSSON",
  };
  const BOB_WITH_EXPIRY = {
    ...BOB_CELLS,
    "Passport expiry date": "15-Apr-2031",
  };
  const ANNA_WITH_EXPIRY = {
    ...ANNA_ROW,
    "Passport expiry date": "20-May-2032",
  };

  const portalAccessOf = async (f: Harness) => {
    const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
    if (!access) {
      throw new Error("expected portal access");
    }
    return access;
  };

  const preparedBobRow = (...cells: Record<string, string>[]) => {
    const [bobPublic] = sheet(...cells);
    if (!bobPublic) {
      throw new Error("expected a Bob row");
    }
    const [bobRow] = preparePassengerRows([bobPublic]);
    if (!bobRow) {
      throw new Error("expected a prepared Bob row");
    }
    return bobRow;
  };

  const annaConflictFixture = async (f: Harness) => {
    const rows = sheet(ANNA_WITH_EXPIRY);
    const [annaRow] = rows;
    if (!annaRow) {
      throw new Error("expected an Anna row");
    }
    const [request] = await passengerImportCommitRequests(f.jobCardId, rows);
    if (!request) {
      throw new Error("expected a commit request");
    }
    return { annaRow, request, rows };
  };

  async function commitWithInjectedRow(
    f: Harness,
    request: Parameters<typeof commitPassengerImportAction>[2],
    injectedRow: ReturnType<typeof preparePassengerRows>[number]
  ) {
    const access = await portalAccessOf(f);
    let injected = false;
    const result = await f.ops.action(async (ctx) => {
      const wrapped: ActionCtx = {
        ...ctx,
        runMutation: (reference, ...rest) => {
          if (
            !injected &&
            getFunctionAddress(reference).name === "crm/imports:commitPassengerImportRow"
          ) {
            injected = true;
            return (async () => {
              await ctx.runMutation(internal.crm.imports.commitPassengerImportRow, {
                access,
                jobCardId: f.jobCardId,
                row: injectedRow,
              });
              return ctx.runMutation(reference, ...rest);
            })();
          }
          return ctx.runMutation(reference, ...rest);
        },
      };
      return await commitPassengerImportAction(wrapped, access, request);
    });
    return { injected, result };
  }

  test.each([
    ["Bob then Anna", [BOB_WITH_EXPIRY, ANNA_WITH_EXPIRY]],
    ["Anna then Bob", [ANNA_WITH_EXPIRY, BOB_WITH_EXPIRY]],
  ] as const)(
    "two existing holders sharing a number each keep their own expiry (%s)",
    async (_order, cells) => {
      const f = await setup(
        {
          ...EXISTING_BOB,
          check: UNCHECKED_PASSPORT,
          details: { sex: "F" },
        },
        {
          ...EXISTING_ANNA,
          check: UNCHECKED_PASSPORT,
          details: { sex: "F" },
        }
      );
      const [bobId, annaId] = f.ids;
      const rows = sheet(...cells);
      const bobRow = rows.find((row) => row.fullName === "OTHER BOB");
      const annaRow = rows.find((row) => row.fullName === "ERIKSSON ANNA");
      if (!(bobRow && annaRow)) {
        throw new Error("expected Bob and Anna rows");
      }
      const preview = await previewRows(f, rows);
      expect(preview.find((row) => row.id === bobRow.id)).toMatchObject({
        action: "update",
        travellerId: bobId,
      });
      expect(preview.find((row) => row.id === annaRow.id)).toMatchObject({
        action: "update",
        travellerId: annaId,
      });

      const result = await commitRows(f, rows);
      expect(result).toMatchObject({ created: 0, failed: 0, updated: 2 });
      expect(await detailsOf(f, bobId)).toMatchObject([
        { expiryDate: "2031-04-15", passportNumberHash: hash("X0000001"), travellerId: bobId },
      ]);
      expect(await detailsOf(f, annaId)).toMatchObject([
        { expiryDate: "2032-05-20", passportNumberHash: hash("X0000001"), travellerId: annaId },
      ]);
      const guests = await travellersOf(f);
      expect(guests.find(({ _id }) => _id === bobId)?.fullName).toBe("OTHER BOB");
      expect(guests.find(({ _id }) => _id === annaId)?.fullName).toBe("ERIKSSON ANNA");
    }
  );

  test("two new guests with different names sharing a number in one batch both get their own row", async () => {
    const f = await setup();
    const rows = sheet(BOB_CELLS, ANNA_ROW);
    expect(await previewRows(f, rows)).toMatchObject([
      { action: "create", travellerId: null },
      { action: "create", travellerId: null },
    ]);
    const result = await commitRows(f, rows);
    expect(result).toMatchObject({ created: 2, failed: 0, updated: 0 });
    const guests = await travellersOf(f);
    expect(guests.map(({ fullName }) => fullName).sort()).toEqual(["ERIKSSON ANNA", "OTHER BOB"]);
    const bob = guests.find(({ fullName }) => fullName === "OTHER BOB");
    const anna = guests.find(({ fullName }) => fullName === "ERIKSSON ANNA");
    expect(bob?._id).not.toBe(anna?._id);
    expect(await detailsOf(f, bob?._id)).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: bob?._id },
    ]);
    expect(await detailsOf(f, anna?._id)).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: anna?._id },
    ]);
  });

  test("two rows of one new guest sharing a number save one guest", async () => {
    const f = await setup();
    const rows = sheet(ANNA_ROW, {
      ...ANNA_CELLS,
      "Passport Number": "X0000001",
    });
    expect(await previewRows(f, rows)).toMatchObject([
      { action: "create", travellerId: null },
      { action: "create", travellerId: null },
    ]);
    const result = await commitRows(f, rows);
    expect(result).toMatchObject({ created: 1, failed: 0, updated: 1 });
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(1);
    expect(guests[0]?.fullName).toBe("ERIKSSON ANNA");
    expect(guests[0]?.passportStatus).toBe("Received");
    expect(await detailsOf(f, guests[0]?._id)).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001") },
    ]);
  });

  test("a single batch after removing the duplicate Anna updates only the intended Anna", async () => {
    const f = await twoAnnas();
    const [remainingAnna, duplicateAnna] = f.ids;
    const rows = sheet(BOB_CELLS, ANNA_ROW);
    const { annaId } = rowIds(rows);
    const first = await commitRows(f, rows);
    expect(first).toMatchObject({ created: 1, failed: 1, total: 2, updated: 0 });
    expect(first.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    const bob = await bobOf(f);
    expect(bob).toBeTruthy();
    const bobDetailsBefore = await detailsOf(f, bob?._id);
    expect(bobDetailsBefore).toHaveLength(1);

    const before = await everything(f);
    expect(before[0]).toHaveLength(3);
    const unchanged = await commitRows(f, rows);
    expect(unchanged).toMatchObject({ failed: 1, updated: 0 });
    expect(unchanged.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    expect(await everything(f)).toEqual(before);

    await f.t.run(async (ctx) => {
      await ctx.db.delete("travellers", duplicateAnna);
    });
    const retried = await commitRows(f, rows);
    expect(retried).toMatchObject({ failed: 0, updated: 1 });
    expect(retried.rowResults?.find((row) => row.id === annaId)).toMatchObject({
      disposition: "updated",
    });
    const guests = await travellersOf(f);
    expect(guests.find(({ _id }) => _id === bob?._id)).toMatchObject({
      _id: bob?._id,
      fullName: "OTHER BOB",
    });
    expect(await detailsOf(f, bob?._id)).toEqual(bobDetailsBefore);
    expect(guests.find(({ _id }) => _id === remainingAnna)?.fullName).toBe("ERIKSSON ANNA");
    expect(await detailsOf(f, remainingAnna)).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: remainingAnna },
    ]);
  });

  test("a second batch previewed as create after batch one introduced the number creates Anna separately", async () => {
    const f = await setup();
    const rows = splitRows(BOB_CELLS, ANNA_ROW);
    const { annaId } = rowIds(rows);
    const requests = await passengerImportCommitRequests(f.jobCardId, rows);
    const [firstRequest, secondRequest] = requests;
    if (!(firstRequest && secondRequest)) {
      throw new Error("expected two passenger import commit requests");
    }
    const first = await f.ops.action(api.crm.importActions.commitPassengerImport, firstRequest);
    expect(first).toMatchObject({ created: 50, failed: 0, updated: 0 });
    const bob = await bobOf(f);
    expect(bob).toBeTruthy();
    const bobDetailsBefore = await detailsOf(f, bob?._id);
    expect(bobDetailsBefore).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: bob?._id },
    ]);

    const freshPreview = await uiPreview(f, rows);
    expect(freshPreview.find((row) => row.id === annaId)).toMatchObject({
      action: "create",
      travellerId: null,
    });

    const second = await f.ops.action(api.crm.importActions.commitPassengerImport, secondRequest);
    expect(second).toMatchObject({
      created: 1,
      failed: 0,
      operationId: first.operationId,
      updated: 0,
    });
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(51);
    expect(guests.find(({ _id }) => _id === bob?._id)).toMatchObject({
      _id: bob?._id,
      fullName: "OTHER BOB",
    });
    expect(await detailsOf(f, bob?._id)).toEqual(bobDetailsBefore);
    const anna = guests.find(({ fullName }) => fullName === "ERIKSSON ANNA");
    expect(anna).toBeTruthy();
    expect(anna?._id).not.toBe(bob?._id);
    expect(await detailsOf(f, anna?._id)).toMatchObject([
      { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: anna?._id },
    ]);
  });

  test.each([
    [
      "SMITH then JORDAN",
      [
        { expiry: "15-Apr-2031", givenName: "JORDAN", number: "X0000001", surname: "SMITH" },
        { expiry: "20-May-2032", givenName: "SMITH", number: "X000 0001", surname: "JORDAN" },
      ],
    ],
    [
      "JORDAN then SMITH",
      [
        { expiry: "20-May-2032", givenName: "SMITH", number: "X000 0001", surname: "JORDAN" },
        { expiry: "15-Apr-2031", givenName: "JORDAN", number: "X0000001", surname: "SMITH" },
      ],
    ],
  ] as const)(
    "reversed structured names sharing a number create two separate guests (%s)",
    async (_order, entries) => {
      const f = await setup();
      const rows = sheet(
        ...entries.map(({ expiry, givenName, number, surname }) => ({
          "GIVEN NAME": givenName,
          "Passport expiry date": expiry,
          "Passport Number": number,
          SURNAME: surname,
        }))
      );
      expect(await previewRows(f, rows)).toMatchObject([
        { action: "create", travellerId: null },
        { action: "create", travellerId: null },
      ]);
      const result = await commitRows(f, rows);
      expect(result).toMatchObject({ created: 2, failed: 0, total: 2, updated: 0 });

      const guests = await travellersOf(f);
      expect(guests).toHaveLength(2);
      const expected = [
        {
          expiryDate: "2031-04-15",
          fullName: "SMITH JORDAN",
          givenName: "JORDAN",
          surname: "SMITH",
        },
        {
          expiryDate: "2032-05-20",
          fullName: "JORDAN SMITH",
          givenName: "SMITH",
          surname: "JORDAN",
        },
      ];
      await Promise.all(
        expected.map(async (guestExpectation) => {
          const guest = guests.find(
            ({ givenName, surname }) =>
              givenName === guestExpectation.givenName && surname === guestExpectation.surname
          );
          expect(guest).toMatchObject({
            fullName: guestExpectation.fullName,
            givenName: guestExpectation.givenName,
            surname: guestExpectation.surname,
          });
          expect(await detailsOf(f, guest?._id)).toMatchObject([
            {
              expiryDate: guestExpectation.expiryDate,
              lastFour: "0001",
              passportNumberHash: hash("X0000001"),
              travellerId: guest?._id,
            },
          ]);
        })
      );
    }
  );

  test.each([
    [
      "SMITH then JORDAN",
      [
        { expiry: "15-Apr-2031", givenName: "JORDAN", number: "X0000001", surname: "SMITH" },
        { expiry: "20-May-2032", givenName: "SMITH", number: "X000 0001", surname: "JORDAN" },
        { expiry: "05-Jun-2033", givenName: "JORDAN", number: "X0 000001", surname: "SMITH" },
      ],
    ],
    [
      "JORDAN then SMITH",
      [
        { expiry: "20-May-2032", givenName: "SMITH", number: "X000 0001", surname: "JORDAN" },
        { expiry: "15-Apr-2031", givenName: "JORDAN", number: "X0000001", surname: "SMITH" },
        { expiry: "05-Jun-2033", givenName: "SMITH", number: "X0 000001", surname: "JORDAN" },
      ],
    ],
  ] as const)(
    "a mixed exact and reversed-name batch updates the repeated exact guest (%s)",
    async (_order, entries) => {
      const f = await setup();
      const rows = sheet(
        ...entries.map(({ expiry, givenName, number, surname }) => ({
          "GIVEN NAME": givenName,
          "Passport expiry date": expiry,
          "Passport Number": number,
          SURNAME: surname,
        }))
      );
      expect(await previewRows(f, rows)).toMatchObject([
        { action: "create", travellerId: null },
        { action: "create", travellerId: null },
        { action: "create", travellerId: null },
      ]);
      const result = await commitRows(f, rows);
      expect(result).toMatchObject({ created: 2, failed: 0, total: 3, updated: 1 });
      expect(result.rowResults?.map(({ disposition }) => disposition)).toEqual([
        "created",
        "created",
        "updated",
      ]);

      const [repeatedEntry, otherEntry] = entries;
      const guests = await travellersOf(f);
      expect(guests).toHaveLength(2);
      const repeated = guests.find(
        ({ givenName, surname }) =>
          givenName === repeatedEntry.givenName && surname === repeatedEntry.surname
      );
      const other = guests.find(
        ({ givenName, surname }) =>
          givenName === otherEntry.givenName && surname === otherEntry.surname
      );
      if (!(repeated && other)) {
        throw new Error("expected both structured guests");
      }
      expect(repeated._id).not.toBe(other._id);
      expect(repeated).toMatchObject({
        fullName: `${repeatedEntry.surname} ${repeatedEntry.givenName}`,
        givenName: repeatedEntry.givenName,
        surname: repeatedEntry.surname,
      });
      expect(other).toMatchObject({
        fullName: `${otherEntry.surname} ${otherEntry.givenName}`,
        givenName: otherEntry.givenName,
        surname: otherEntry.surname,
      });
      const repeatedId = repeated._id;
      const otherId = other._id;
      expect(await detailsOf(f, repeatedId)).toMatchObject([
        {
          expiryDate: "2033-06-05",
          lastFour: "0001",
          passportNumberHash: hash("X0000001"),
          travellerId: repeatedId,
        },
      ]);
      const otherExpiry = otherEntry.expiry === "20-May-2032" ? "2032-05-20" : "2031-04-15";
      expect(await detailsOf(f, otherId)).toMatchObject([
        {
          expiryDate: otherExpiry,
          lastFour: "0001",
          passportNumberHash: hash("X0000001"),
          travellerId: otherId,
        },
      ]);
    }
  );

  test.each([
    ["no passport number", ""],
    ["a non-matching passport number", "Y7654321"],
  ])("a same-name third row with %s remains refused as ambiguous", async (_label, number) => {
    const f = await setup();
    const rows = sheet(
      {
        "GIVEN NAME": "JORDAN",
        "Passport expiry date": "15-Apr-2031",
        "Passport Number": "X0000001",
        SURNAME: "SMITH",
      },
      {
        "GIVEN NAME": "SMITH",
        "Passport expiry date": "20-May-2032",
        "Passport Number": "X000 0001",
        SURNAME: "JORDAN",
      },
      {
        "GIVEN NAME": "JORDAN",
        "Passport expiry date": "05-Jun-2033",
        "Passport Number": number,
        SURNAME: "SMITH",
      }
    );
    const result = await commitRows(f, rows);
    expect(result).toMatchObject({ created: 2, failed: 1, total: 3, updated: 0 });
    expect(result.rowResults?.map(({ disposition }) => disposition)).toEqual([
      "created",
      "created",
      "failed",
    ]);
    expect(result.rowResults?.[2]).toMatchObject({
      disposition: "failed",
      message: REASON,
    });
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(2);
    expect(guests.filter(({ fullName }) => fullName === "SMITH JORDAN")).toHaveLength(1);
    expect(guests.filter(({ fullName }) => fullName === "JORDAN SMITH")).toHaveLength(1);
  });

  test("an explicit create becomes a retryable conflict when a same-card holder arrives after preview", async () => {
    const f = await setup();
    const rows = sheet(ANNA_WITH_EXPIRY);
    const [request] = await passengerImportCommitRequests(f.jobCardId, rows);
    const [bobPublic] = sheet(BOB_WITH_EXPIRY);
    if (!(request && bobPublic)) {
      throw new Error("expected a commit request and a Bob row");
    }
    const [bobRow] = preparePassengerRows([bobPublic]);
    if (!bobRow) {
      throw new Error("expected a prepared Bob row");
    }
    const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
    if (!access) {
      throw new Error("expected portal access");
    }
    let injected = false;
    const result = await f.ops.action(async (ctx) => {
      const wrapped: ActionCtx = {
        ...ctx,
        runMutation: (reference, ...rest) => {
          if (
            !injected &&
            getFunctionAddress(reference).name === "crm/imports:commitPassengerImportRow"
          ) {
            injected = true;
            return (async () => {
              await ctx.runMutation(internal.crm.imports.commitPassengerImportRow, {
                access,
                jobCardId: f.jobCardId,
                row: bobRow,
              });
              return ctx.runMutation(reference, ...rest);
            })();
          }
          return ctx.runMutation(reference, ...rest);
        },
      };
      return await commitPassengerImportAction(wrapped, access, request);
    });
    expect(injected).toBe(true);
    expect(result).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(result.batches[0]).toMatchObject({ status: "retryable" });
    expect(result.batches[0]?.errors).toEqual([expect.objectContaining({ kind: "retryable" })]);
    expect(result.batches[0]?.errors[0]?.message).toBe(IMPORT_CONFLICT_MESSAGE);
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(1);
    const [bob] = guests;
    expect(bob).toMatchObject({
      fullName: "OTHER BOB",
      givenName: "BOB",
      surname: "OTHER",
    });
    expect(await detailsOf(f, bob?._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: bob?._id,
      },
    ]);
  });

  test("a legacy hashless holder is refused when another row has their saved number", async () => {
    const f = await setup(
      {
        ...EXISTING_ANNA,
        check: UNCHECKED_PASSPORT,
        details: { expiryDate: "2032-04-15", sex: "F" },
      },
      {
        ...EXISTING_BOB,
        check: UNCHECKED_PASSPORT,
        details: { expiryDate: "2031-04-15", sex: "F" },
      }
    );
    const [annaId, bobId] = f.ids;
    await f.t.run(async (ctx) => {
      const bobPassport = (await ctx.db.query("passportDetails").collect()).find(
        (details) => details.travellerId === bobId
      );
      if (!bobPassport) {
        throw new Error("expected Bob's saved passport");
      }
      await ctx.db.patch("passportDetails", bobPassport._id, { passportNumberHash: undefined });
    });
    const bobDetailsBefore = await detailsOf(f, bobId);
    expect(bobDetailsBefore).toMatchObject([
      { expiryDate: "2031-04-15", lastFour: "0001", travellerId: bobId },
    ]);
    expect(bobDetailsBefore[0]?.passportNumberHash).toBeUndefined();
    const rows = sheet(
      {
        "GIVEN NAME": "ANNA",
        "Passport expiry date": "15-Apr-2032",
        "Passport Number": "X0000001",
        SURNAME: "ERIKSSON",
      },
      {
        "GIVEN NAME": "BOB",
        "Passport expiry date": "01-Jan-2034",
        "Passport Number": "Y0000002",
        SURNAME: "OTHER",
      }
    );
    const annaRow = rows.find((row) => row.fullName === "ERIKSSON ANNA");
    const bobRow = rows.find((row) => row.fullName === "OTHER BOB");
    if (!(annaRow && bobRow)) {
      throw new Error("expected the Anna and Bob rows");
    }
    const preview = await previewRows(f, rows);
    expect(preview.find((row) => row.id === annaRow.id)).toMatchObject({
      action: "update",
      travellerId: annaId,
    });
    expect(preview.find((row) => row.id === bobRow.id)).toMatchObject({
      action: "refuse",
      message: ON_ANOTHER_ROW,
    });

    const result = await commitRows(f, rows);
    expect(result).toMatchObject({ created: 0, failed: 1, total: 2, updated: 1 });
    expect(result.rowResults?.find((row) => row.fullName === "ERIKSSON ANNA")).toMatchObject({
      disposition: "updated",
    });
    expect(result.rowResults?.find((row) => row.fullName === "OTHER BOB")).toMatchObject({
      disposition: "failed",
      message: ON_ANOTHER_ROW,
    });
    expect(await detailsOf(f, bobId)).toEqual(bobDetailsBefore);
    const guests = await travellersOf(f);
    expect(guests.find(({ _id }) => _id === bobId)).toMatchObject({
      fullName: "OTHER BOB",
      givenName: "BOB",
      surname: "OTHER",
    });
    expect(guests.find(({ _id }) => _id === annaId)?.fullName).toBe("ERIKSSON ANNA");
    expect(guests).toHaveLength(2);
  });

  test("a legacy hashless holder is refused when the saved number is only in otherPassportNumbers", async () => {
    const f = await setup(
      {
        ...EXISTING_ANNA,
        check: UNCHECKED_PASSPORT,
        details: { expiryDate: "2032-04-15", sex: "F" },
      },
      {
        ...EXISTING_BOB,
        check: UNCHECKED_PASSPORT,
        details: { expiryDate: "2031-04-15", sex: "F" },
      }
    );
    const [, bobId] = f.ids;
    await f.t.run(async (ctx) => {
      const bobPassport = (await ctx.db.query("passportDetails").collect()).find(
        (details) => details.travellerId === bobId
      );
      if (!bobPassport) {
        throw new Error("expected Bob's saved passport");
      }
      await ctx.db.patch("passportDetails", bobPassport._id, { passportNumberHash: undefined });
    });
    const bobDetailsBefore = await detailsOf(f, bobId);
    const [bobRow] = sheet({
      "GIVEN NAME": "BOB",
      "Passport expiry date": "01-Jan-2034",
      "Passport Number": "Y0000002",
      SURNAME: "OTHER",
    });
    if (!bobRow) {
      throw new Error("expected a Bob row");
    }
    const request = {
      jobCardId: f.jobCardId,
      otherPassportNumbers: ["X0000001"],
      rows: [bobRow],
    };
    const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, request);
    expect(preview.rows).toMatchObject([{ action: "refuse", message: ON_ANOTHER_ROW }]);
    const refused = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect(refused).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(refused.rowResults).toMatchObject([{ disposition: "failed", message: ON_ANOTHER_ROW }]);
    expect(await detailsOf(f, bobId)).toEqual(bobDetailsBefore);
  });

  test.each([
    ["missing batch provenance", false],
    ["pre-patch receipt missing batch and operation provenance", true],
  ] as const)(
    "an old stalled receipt refuses Anna without renaming Bob (%s)",
    async (_label, stripOperation) => {
      const f = await twoAnnas();
      const rows = splitRows(BOB_CELLS, ANNA_ROW);
      const { annaId } = rowIds(rows);
      await expect(commitFirstBatchWithFailure(f, rows, FINALIZE_BATCH_MUTATION)).rejects.toThrow(
        `simulated failure before ${FINALIZE_BATCH_MUTATION}`
      );
      const bob = await bobOf(f);
      if (!bob) {
        throw new Error("expected Bob to be created by the first batch");
      }
      const [bobBefore, bobDetailsBefore] = await Promise.all([
        f.t.run((ctx) => ctx.db.get("travellers", bob._id)),
        detailsOf(f, bob._id),
      ]);
      expect(bobDetailsBefore).toMatchObject([
        { lastFour: "0001", passportNumberHash: hash("X0000001"), travellerId: bob._id },
      ]);

      await f.t.run(async (ctx) => {
        const [operation] = await ctx.db.query("passengerImportOperations").collect();
        if (!operation) {
          throw new Error("expected the passenger import operation");
        }
        const batches = await ctx.db.query("passengerImportOperationBatches").collect();
        await Promise.all(
          batches.map((batch) =>
            ctx.db.patch("passengerImportOperationBatches", batch._id, {
              introducedPassports: undefined,
            })
          )
        );
        if (stripOperation && "provenanceTracked" in operation) {
          await ctx.db.patch("passengerImportOperations", operation._id, {
            provenanceTracked: undefined,
          });
        }
        await ctx.db.patch("passengerImportOperations", operation._id, {
          updatedAt: Date.now() - OPERATION_STALL_THRESHOLD_MS - 1,
        });
      });

      const reopened = await uiPreview(f, rows);
      const annaPreview = reopened.find((row) => row.id === annaId);
      expect(annaPreview).toMatchObject({
        action: "refuse",
        message: IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
      });
      expect(annaPreview?.travellerId).not.toBe(bob._id);

      const retried = await uiCommitBatches(f, rows);
      expect(retried.batches[1]).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
      expect(retried.batches[1]?.rowResults?.find((row) => row.id === annaId)).toMatchObject({
        disposition: "failed",
        message: IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
      });
      expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toMatchObject({
        _id: bobBefore?._id,
        fullName: "OTHER BOB",
        givenName: "BOB",
        surname: "OTHER",
      });
      expect(await detailsOf(f, bob._id)).toEqual(bobDetailsBefore);
      const guests = await travellersOf(f);
      expect(guests.filter(({ fullName }) => fullName === "OTHER BOB")).toHaveLength(1);
      expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(2);
    }
  );

  test("a create conflict by passport number keeps refusing on preview and retries until resolved", async () => {
    const f = await setup();
    const { annaRow, request, rows } = await annaConflictFixture(f);
    const { injected, result } = await commitWithInjectedRow(
      f,
      request,
      preparedBobRow(BOB_WITH_EXPIRY)
    );
    expect(injected).toBe(true);
    expect(result).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(result.batches[0]).toMatchObject({ status: "retryable" });
    expect(result.batches[0]?.errors).toEqual([
      expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
    ]);
    expect(result.rowResults).toMatchObject([
      { disposition: "failed", message: IMPORT_CONFLICT_MESSAGE },
    ]);
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to exist");
    }
    const bobBefore = await f.t.run((ctx) => ctx.db.get("travellers", bob._id));
    expect(bobBefore).toMatchObject({
      _id: bob._id,
      fullName: "OTHER BOB",
      givenName: "BOB",
      surname: "OTHER",
    });
    expect(await detailsOf(f, bob._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: bob._id,
      },
    ]);
    expect(await travellersOf(f)).toHaveLength(1);

    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "refuse", id: annaRow.id, message: IMPORT_CONFLICT_MESSAGE, travellerId: null },
    ]);
    const batchesAfterConflict = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batchesAfterConflict).toMatchObject([{ conflictedRowIds: [annaRow.id] }]);

    const expectConflictRetry = async () => {
      const retried = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
      expect(retried).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
      expect(retried.batches[0]).toMatchObject({ status: "retryable" });
      expect(retried.batches[0]?.errors).toEqual([
        expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
      ]);
      expect(retried.rowResults).toMatchObject([
        { disposition: "failed", message: IMPORT_CONFLICT_MESSAGE },
      ]);
      expect(retried.operationId).toBe(result.operationId);
      expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobBefore);
      expect(await detailsOf(f, bob._id)).toMatchObject([
        { expiryDate: "2031-04-15", travellerId: bob._id },
      ]);
      expect(await travellersOf(f)).toHaveLength(1);
    };
    await expectConflictRetry();
    await expectConflictRetry();

    await f.t.run(async (ctx) => {
      const bobPassport = (await ctx.db.query("passportDetails").collect()).find(
        (details) => details.travellerId === bob._id
      );
      if (!bobPassport) {
        throw new Error("expected Bob's saved passport");
      }
      await ctx.db.patch("passportDetails", bobPassport._id, {
        encryptedPayload: encryptPassportFields({ expiryDate: "2031-04-15", number: "W8888888" }),
        expiryDate: "2031-04-15",
        lastFour: "8888",
        passportNumberHash: hash("W8888888"),
      });
    });
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "create", id: annaRow.id, travellerId: null },
    ]);
    const resolved = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect(resolved).toMatchObject({ created: 1, failed: 0, total: 1, updated: 0 });
    expect(resolved.rowResults).toMatchObject([{ disposition: "created" }]);
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(2);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobBefore);
    expect(await detailsOf(f, bob._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "8888",
        passportNumberHash: hash("W8888888"),
        travellerId: bob._id,
      },
    ]);
    const anna = guests.find(({ fullName }) => fullName === "ERIKSSON ANNA");
    if (!anna) {
      throw new Error("expected Anna to be created");
    }
    expect(anna._id).not.toBe(bob._id);
    expect(await detailsOf(f, anna._id)).toMatchObject([
      {
        expiryDate: "2032-05-20",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: anna._id,
      },
    ]);
    const batchesAfterResolution = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batchesAfterResolution).toMatchObject([{ conflictedRowIds: [] }]);
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "update", id: annaRow.id, travellerId: anna._id },
    ]);
  });

  test("a receipt that saved the clash in the words of before still leaves the other guest as they are", async () => {
    const f = await setup();
    const { request } = await annaConflictFixture(f);
    const { result } = await commitWithInjectedRow(f, request, preparedBobRow(BOB_WITH_EXPIRY));
    expect(result.rowResults).toMatchObject([{ disposition: "failed" }]);
    await f.t.run(async (ctx) => {
      const [receipts, batches] = await Promise.all([
        ctx.db.query("crmImportBatches").collect(),
        ctx.db.query("passengerImportOperationBatches").collect(),
      ]);
      await Promise.all([
        ...receipts.map(({ _id, errors }) =>
          ctx.db.patch("crmImportBatches", _id, {
            errors: errors.map((error) => ({ ...error, message: CLASH_SAVED_UNTIL_2027 })),
          })
        ),
        ...batches.map(({ _id }) =>
          ctx.db.patch("passengerImportOperationBatches", _id, { conflictedRowIds: undefined })
        ),
      ]);
    });
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to exist");
    }
    const detailsBefore = await detailsOf(f, bob._id);
    expect(detailsBefore).toMatchObject([{ lastFour: "0001", travellerId: bob._id }]);

    const again = await f.ops.action(api.crm.importActions.commitPassengerImport, request);

    expect(again).toMatchObject({ created: 0, failed: 1, updated: 0 });
    expect(again.rowResults).toMatchObject([{ message: IMPORT_CONFLICT_MESSAGE }]);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bob);
    expect(await detailsOf(f, bob._id)).toEqual(detailsBefore);
    expect(await travellersOf(f)).toHaveLength(1);
  });

  test("a create conflict by import key keeps refusing on preview and retries until resolved", async () => {
    const f = await setup();
    const { annaRow, request, rows } = await annaConflictFixture(f);
    const bobRow = {
      ...preparedBobRow({
        "GIVEN NAME": "BOB",
        "Passport expiry date": "15-Apr-2031",
        "Passport Number": "Y7654321",
        SURNAME: "OTHER",
      }),
      importKey: hash(annaRow.importKey),
    };
    const { injected, result } = await commitWithInjectedRow(f, request, bobRow);
    expect(injected).toBe(true);
    expect(result).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(result.batches[0]).toMatchObject({ status: "retryable" });
    expect(result.batches[0]?.errors).toEqual([
      expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
    ]);
    expect(result.rowResults).toMatchObject([
      { disposition: "failed", message: IMPORT_CONFLICT_MESSAGE },
    ]);
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to exist");
    }
    const bobBefore = await f.t.run((ctx) => ctx.db.get("travellers", bob._id));
    expect(bobBefore).toMatchObject({
      _id: bob._id,
      fullName: "OTHER BOB",
      givenName: "BOB",
      importKey: hash(annaRow.importKey),
      surname: "OTHER",
    });
    const bobDetailsBefore = await detailsOf(f, bob._id);
    expect(bobDetailsBefore).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "4321",
        passportNumberHash: hash("Y7654321"),
        travellerId: bob._id,
      },
    ]);
    expect(await travellersOf(f)).toHaveLength(1);

    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "refuse", id: annaRow.id, message: IMPORT_CONFLICT_MESSAGE, travellerId: null },
    ]);
    const batchesAfterConflict = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batchesAfterConflict).toMatchObject([{ conflictedRowIds: [annaRow.id] }]);

    const expectConflictRetry = async () => {
      const retried = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
      expect(retried).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
      expect(retried.batches[0]).toMatchObject({ status: "retryable" });
      expect(retried.batches[0]?.errors).toEqual([
        expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
      ]);
      expect(retried.rowResults).toMatchObject([
        { disposition: "failed", message: IMPORT_CONFLICT_MESSAGE },
      ]);
      expect(retried.operationId).toBe(result.operationId);
      expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobBefore);
      expect(await detailsOf(f, bob._id)).toEqual(bobDetailsBefore);
      expect(await travellersOf(f)).toHaveLength(1);
    };
    await expectConflictRetry();
    await expectConflictRetry();

    await f.t.run((ctx) =>
      ctx.db.patch("travellers", bob._id, { importKey: "resolved-import-key" })
    );
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "create", id: annaRow.id, travellerId: null },
    ]);
    const resolved = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect(resolved).toMatchObject({ created: 1, failed: 0, total: 1, updated: 0 });
    expect(resolved.rowResults).toMatchObject([{ disposition: "created" }]);
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(2);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual({
      ...bobBefore,
      importKey: "resolved-import-key",
    });
    expect(await detailsOf(f, bob._id)).toEqual(bobDetailsBefore);
    const anna = guests.find(({ fullName }) => fullName === "ERIKSSON ANNA");
    if (!anna) {
      throw new Error("expected Anna to be created");
    }
    expect(anna._id).not.toBe(bob._id);
    expect(await detailsOf(f, anna._id)).toMatchObject([
      {
        expiryDate: "2032-05-20",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: anna._id,
      },
    ]);
    const batchesAfterResolution = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batchesAfterResolution).toMatchObject([{ conflictedRowIds: [] }]);
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "update", id: annaRow.id, travellerId: anna._id },
    ]);
  });

  test("a refused row that is saved after all is not refused again when the import crashes there", async () => {
    const f = await setup();
    const [{ annaRow, request, rows }, access] = await Promise.all([
      annaConflictFixture(f),
      portalAccessOf(f),
    ]);
    const batchesNow = () =>
      f.t.run((ctx) => ctx.db.query("passengerImportOperationBatches").collect());
    const stall = () =>
      f.t.run(async (ctx) => {
        const [operation] = await ctx.db.query("passengerImportOperations").collect();
        await ctx.db.patch("passengerImportOperations", operation._id, {
          updatedAt: Date.now() - OPERATION_STALL_THRESHOLD_MS - 1,
        });
      });
    const { result } = await commitWithInjectedRow(f, request, preparedBobRow(BOB_WITH_EXPIRY));
    expect(result).toMatchObject({ created: 0, failed: 1 });
    expect(await batchesNow()).toMatchObject([{ conflictedRowIds: [annaRow.id] }]);
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to exist");
    }
    // Staff settle the conflict: the number was never Bob's.
    await f.t.run(async (ctx) => {
      const passports = await ctx.db.query("passportDetails").collect();
      await Promise.all(passports.map(({ _id }) => ctx.db.delete("passportDetails", _id)));
      await ctx.db.delete("travellers", bob._id);
    });

    await stall();
    await expect(
      f.ops.action(
        async (ctx) =>
          await commitPassengerImportAction(
            {
              ...ctx,
              runMutation: (reference, ...rest) =>
                getFunctionAddress(reference).name === "crm/imports:finalizePassengerImportBatch"
                  ? Promise.reject(new Error("simulated crash after the row"))
                  : ctx.runMutation(reference, ...rest),
            },
            access,
            request
          )
      )
    ).rejects.toThrow("simulated crash after the row");
    expect(await travellersOf(f)).toHaveLength(1);
    expect(await batchesNow()).toMatchObject([{ conflictedRowIds: [] }]);

    expect(await uiPreview(f, rows)).toMatchObject([{ action: "update", id: annaRow.id }]);
    await stall();
    const retried = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect(retried).toMatchObject({ failed: 0, total: 1 });
    expect(await travellersOf(f)).toHaveLength(1);
  });

  test("a create conflict whose operation batch was not recorded still refuses on retry", async () => {
    const f = await setup();
    const [{ annaRow, request, rows }, access] = await Promise.all([
      annaConflictFixture(f),
      portalAccessOf(f),
    ]);
    const bobRow = preparedBobRow(BOB_WITH_EXPIRY);
    let injected = false;
    await expect(
      f.ops.action(async (ctx) => {
        const wrapped: ActionCtx = {
          ...ctx,
          runMutation: (reference, ...rest) => {
            const { name } = getFunctionAddress(reference);
            if (!injected && name === "crm/imports:commitPassengerImportRow") {
              injected = true;
              return (async () => {
                await ctx.runMutation(internal.crm.imports.commitPassengerImportRow, {
                  access,
                  jobCardId: f.jobCardId,
                  row: bobRow,
                });
                return ctx.runMutation(reference, ...rest);
              })();
            }
            if (name === RECORD_OPERATION_BATCH_MUTATION) {
              return Promise.reject(
                new Error(`simulated failure before ${RECORD_OPERATION_BATCH_MUTATION}`)
              );
            }
            return ctx.runMutation(reference, ...rest);
          },
        };
        return await commitPassengerImportAction(wrapped, access, request);
      })
    ).rejects.toThrow(`simulated failure before ${RECORD_OPERATION_BATCH_MUTATION}`);
    expect(injected).toBe(true);
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to exist");
    }
    const [bobBefore, receipts] = await Promise.all([
      f.t.run((ctx) => ctx.db.get("travellers", bob._id)),
      receiptsOf(f),
    ]);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ failed: 1, status: "retryable" });
    expect(receipts[0]?.errors).toEqual([
      expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
    ]);
    const batches = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batches).toMatchObject([{ conflictedRowIds: [annaRow.id] }]);
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "refuse", id: annaRow.id, message: IMPORT_CONFLICT_MESSAGE, travellerId: null },
    ]);

    await f.t.run(async (ctx) => {
      const [operation] = await ctx.db.query("passengerImportOperations").collect();
      if (!operation) {
        throw new Error("expected the passenger import operation");
      }
      await ctx.db.patch("passengerImportOperations", operation._id, {
        updatedAt: Date.now() - OPERATION_STALL_THRESHOLD_MS - 1,
      });
    });
    const retried = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect(retried).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(retried.batches[0]).toMatchObject({ status: "retryable" });
    expect(retried.batches[0]?.errors).toEqual([
      expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
    ]);
    expect(retried.rowResults).toMatchObject([
      { disposition: "failed", message: IMPORT_CONFLICT_MESSAGE },
    ]);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobBefore);
    expect(await detailsOf(f, bob._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: bob._id,
      },
    ]);
    expect(await travellersOf(f)).toHaveLength(1);
    const batchesAfterRetry = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batchesAfterRetry).toMatchObject([{ conflictedRowIds: [annaRow.id] }]);
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "refuse", id: annaRow.id, message: IMPORT_CONFLICT_MESSAGE, travellerId: null },
    ]);
  });

  test.each([
    ["1-row", [ANNA_WITH_EXPIRY]],
    ["2-row", [ANNA_WITH_EXPIRY, FILLER(0)]],
  ] as const)(
    "a crash before finalization keeps the create conflict persisted and Bob intact (%s)",
    async (_label, cells) => {
      const f = await setup();
      const rows = sheet(...cells);
      const anna = rows.find((row) => row.fullName === "ERIKSSON ANNA");
      const filler = rows.find((row) => row.fullName.startsWith("FILLER "));
      if (!anna) {
        throw new Error("expected an Anna row");
      }
      const [request] = await passengerImportCommitRequests(f.jobCardId, rows);
      if (!request) {
        throw new Error("expected a commit request");
      }
      const previewBefore = await uiPreview(f, rows);
      expect(previewBefore).toHaveLength(rows.length);
      expect(previewBefore.every(({ action }) => action === "create")).toBe(true);

      const access = await portalAccessOf(f);
      const bobRow = preparedBobRow(BOB_WITH_EXPIRY);
      let injected = false;
      await expect(
        f.ops.action(async (ctx) => {
          const wrapped: ActionCtx = {
            ...ctx,
            runMutation: (reference, ...rest) => {
              const { name } = getFunctionAddress(reference);
              if (!injected && name === "crm/imports:commitPassengerImportRow") {
                injected = true;
                return (async () => {
                  await ctx.runMutation(internal.crm.imports.commitPassengerImportRow, {
                    access,
                    jobCardId: f.jobCardId,
                    row: bobRow,
                  });
                  return ctx.runMutation(reference, ...rest);
                })();
              }
              if (name === FINALIZE_BATCH_MUTATION) {
                return Promise.reject(
                  new Error(`simulated failure before ${FINALIZE_BATCH_MUTATION}`)
                );
              }
              return ctx.runMutation(reference, ...rest);
            },
          };
          return await commitPassengerImportAction(wrapped, access, request);
        })
      ).rejects.toThrow(`simulated failure before ${FINALIZE_BATCH_MUTATION}`);
      expect(injected).toBe(true);

      const bob = await bobOf(f);
      if (!bob) {
        throw new Error("expected Bob to exist");
      }
      const [bobBefore, bobDetailsBefore] = await Promise.all([
        f.t.run((ctx) => ctx.db.get("travellers", bob._id)),
        detailsOf(f, bob._id),
      ]);
      expect(bobBefore).toMatchObject({
        _id: bob._id,
        fullName: "OTHER BOB",
        givenName: "BOB",
        surname: "OTHER",
      });
      expect(bobDetailsBefore).toMatchObject([
        {
          expiryDate: "2031-04-15",
          lastFour: "0001",
          passportNumberHash: hash("X0000001"),
          travellerId: bob._id,
        },
      ]);
      const batchesAfterCrash = await f.t.run((ctx) =>
        ctx.db.query("passengerImportOperationBatches").collect()
      );
      expect(batchesAfterCrash).toHaveLength(1);
      expect(batchesAfterCrash[0]).toMatchObject({ conflictedRowIds: [anna.id] });
      expect(await receiptsOf(f)).toHaveLength(0);

      const reopened = await uiPreview(f, rows);
      const annaPreview = reopened.find((row) => row.id === anna.id);
      expect(annaPreview).toMatchObject({
        action: "refuse",
        message: IMPORT_CONFLICT_MESSAGE,
        travellerId: null,
      });
      expect(annaPreview?.travellerId).not.toBe(bob._id);
      if (filler) {
        const fillerBefore = (await travellersOf(f)).find(({ fullName }) =>
          fullName.startsWith("FILLER ")
        );
        if (!fillerBefore) {
          throw new Error("expected Filler to be saved by the crashed attempt");
        }
        expect(reopened.find((row) => row.id === filler.id)).toMatchObject({
          action: "update",
          travellerId: fillerBefore._id,
        });
      }

      await f.t.run(async (ctx) => {
        const [operation] = await ctx.db.query("passengerImportOperations").collect();
        if (!operation) {
          throw new Error("expected the passenger import operation");
        }
        await ctx.db.patch("passengerImportOperations", operation._id, {
          updatedAt: Date.now() - OPERATION_STALL_THRESHOLD_MS - 1,
        });
      });

      const retried = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
      expect(retried).toMatchObject({
        created: 0,
        failed: 1,
        total: rows.length,
        updated: filler ? 1 : 0,
      });
      expect(retried.batches[0]).toMatchObject({ status: "retryable" });
      expect(retried.batches[0]?.errors).toEqual([
        expect.objectContaining({ kind: "retryable", message: IMPORT_CONFLICT_MESSAGE }),
      ]);
      expect(retried.rowResults?.find((row) => row.id === anna.id)).toMatchObject({
        disposition: "failed",
        message: IMPORT_CONFLICT_MESSAGE,
      });
      if (filler) {
        expect(retried.rowResults?.find((row) => row.id === filler.id)).toMatchObject({
          disposition: "updated",
        });
        expect(
          (await travellersOf(f)).filter(({ fullName }) => fullName.startsWith("FILLER "))
        ).toHaveLength(1);
      }
      expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobBefore);
      expect(await detailsOf(f, bob._id)).toEqual(bobDetailsBefore);
      const guests = await travellersOf(f);
      expect(guests).toHaveLength(filler ? 2 : 1);
      expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(0);
    }
  );

  test("a pre-patch batch records a conflict without touching introducedPassports or provenance", async () => {
    const f = await setup();
    const rows = sheet(ANNA_WITH_EXPIRY);
    const [annaRow] = preparePassengerRows(rows);
    if (!annaRow) {
      throw new Error("expected a prepared Anna row");
    }
    const access = await portalAccessOf(f);
    const operationId = await f.t.mutation(internal.crm.imports.beginPassengerImportOperation, {
      access,
      batchTotal: 1,
      importKinds: ["passport"],
      jobCardId: f.jobCardId,
      sourceDigest: "c".repeat(64),
      total: 1,
    });
    const batchId = `passenger:${f.jobCardId}:0:k1:${"c".repeat(16)}`;
    await f.t.mutation(internal.crm.imports.claimPassengerImportOperationBatch, {
      batchId,
      batchIndex: 0,
      operationId,
      rowCount: 1,
    });
    await f.t.run(async (ctx) => {
      const [batch] = await ctx.db.query("passengerImportOperationBatches").collect();
      if (!batch) {
        throw new Error("expected the claimed batch");
      }
      await ctx.db.patch("passengerImportOperationBatches", batch._id, {
        introducedPassports: undefined,
      });
    });
    const bobRow = {
      ...preparedBobRow({
        "GIVEN NAME": "BOB",
        "Passport expiry date": "15-Apr-2031",
        "Passport Number": "Y7654321",
        SURNAME: "OTHER",
      }),
      importKey: annaRow.importKey,
    };
    await f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
      access,
      jobCardId: f.jobCardId,
      row: bobRow,
    });
    const before = await f.t.run(async (ctx) => ({
      batches: await ctx.db.query("passengerImportOperationBatches").collect(),
      operations: await ctx.db.query("passengerImportOperations").collect(),
    }));
    expect(before.batches).toHaveLength(1);
    expect(before.batches[0]?.introducedPassports).toBeUndefined();
    expect(before.operations).toMatchObject([{ provenanceTracked: true }]);

    const commitConflict = () =>
      f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
        access,
        jobCardId: f.jobCardId,
        matchDecision: { action: "create" },
        operationBatch: { batchId, batchIndex: 0, operationId },
        row: annaRow,
      });
    expect(await commitConflict()).toEqual({ conflictMessage: IMPORT_CONFLICT_MESSAGE });
    expect(await commitConflict()).toEqual({ conflictMessage: IMPORT_CONFLICT_MESSAGE });

    const after = await f.t.run(async (ctx) => ({
      batches: await ctx.db.query("passengerImportOperationBatches").collect(),
      operations: await ctx.db.query("passengerImportOperations").collect(),
    }));
    expect(after.batches).toHaveLength(1);
    expect(after.batches[0]?.conflictedRowIds).toEqual([annaRow.id]);
    expect(after.batches[0]?.introducedPassports).toBeUndefined();
    expect(after.operations).toMatchObject([{ provenanceTracked: true }]);
    expect(await travellersOf(f)).toMatchObject([{ fullName: "OTHER BOB" }]);
  });

  test("a resolved create conflict clears conflictedRowIds and lets duplicate rows coalesce", async () => {
    const f = await setup();
    const [firstAnna] = sheet(ANNA_WITH_EXPIRY);
    const [secondAnna] = sheet(ANNA_WITH_EXPIRY);
    if (!(firstAnna && secondAnna)) {
      throw new Error("expected two Anna rows");
    }
    const secondAnnaRow: SheetRow = {
      ...secondAnna,
      id: "Passport:3",
      importKey: "passport:X000 0001#2",
      sourceRowNumber: 3,
    };
    const rows: SheetRow[] = [firstAnna, secondAnnaRow];
    const [request] = await passengerImportCommitRequests(f.jobCardId, rows);
    if (!request) {
      throw new Error("expected a commit request");
    }
    const { injected, result } = await commitWithInjectedRow(
      f,
      request,
      preparedBobRow(BOB_WITH_EXPIRY)
    );
    expect(injected).toBe(true);
    expect(result).toMatchObject({ created: 0, failed: 2, total: 2, updated: 0 });
    expect(result.batches[0]).toMatchObject({ status: "retryable" });
    expect(result.rowResults?.map(({ disposition }) => disposition)).toEqual(["failed", "failed"]);
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to exist");
    }
    const [bobBefore, batchesAfterConflict] = await Promise.all([
      f.t.run((ctx) => ctx.db.get("travellers", bob._id)),
      f.t.run((ctx) => ctx.db.query("passengerImportOperationBatches").collect()),
    ]);
    expect(batchesAfterConflict).toMatchObject([
      { conflictedRowIds: [firstAnna.id, secondAnnaRow.id] },
    ]);
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "refuse", id: firstAnna.id, message: IMPORT_CONFLICT_MESSAGE, travellerId: null },
      {
        action: "refuse",
        id: secondAnnaRow.id,
        message: IMPORT_CONFLICT_MESSAGE,
        travellerId: null,
      },
    ]);

    await f.t.run(async (ctx) => {
      const bobPassport = (await ctx.db.query("passportDetails").collect()).find(
        (details) => details.travellerId === bob._id
      );
      if (!bobPassport) {
        throw new Error("expected Bob's saved passport");
      }
      await ctx.db.patch("passportDetails", bobPassport._id, {
        encryptedPayload: encryptPassportFields({ expiryDate: "2031-04-15", number: "W8888888" }),
        expiryDate: "2031-04-15",
        lastFour: "8888",
        passportNumberHash: hash("W8888888"),
      });
    });
    expect(await uiPreview(f, rows)).toMatchObject([
      { action: "create", id: firstAnna.id, travellerId: null },
      { action: "create", id: secondAnnaRow.id, travellerId: null },
    ]);

    const retried = await f.ops.action(api.crm.importActions.commitPassengerImport, request);
    expect(retried).toMatchObject({ created: 1, failed: 0, total: 2, updated: 1 });
    expect(retried.batches[0]).toMatchObject({ status: "completed" });
    expect(retried.rowResults?.map(({ disposition }) => disposition)).toEqual([
      "created",
      "updated",
    ]);
    const batchesAfterResolution = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batchesAfterResolution).toMatchObject([{ conflictedRowIds: [] }]);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobBefore);
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(2);
    const anna = guests.find(({ fullName }) => fullName === "ERIKSSON ANNA");
    if (!anna) {
      throw new Error("expected Anna to be created");
    }
    expect(anna._id).not.toBe(bob._id);
    expect(await detailsOf(f, anna._id)).toMatchObject([
      {
        expiryDate: "2032-05-20",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: anna._id,
      },
    ]);
  });

  test("a resumed batch row keeps missing earlier provenance incomplete and refuses Anna", async () => {
    const f = await setup();
    const numberedFiller = {
      ...FILLER(0),
      "Passport expiry date": "01-Jan-2034",
      "Passport Number": "U3456789",
    };
    const rows = sheet(
      BOB_WITH_EXPIRY,
      numberedFiller,
      ...Array.from({ length: 48 }, (_, index) => FILLER(index + 1)),
      ANNA_WITH_EXPIRY
    );
    expect(rows).toHaveLength(51);
    const bobRow = rows.find((row) => row.fullName === "OTHER BOB");
    const fillerRow = rows.find((row) => row.passport.number === "U3456789");
    const annaRow = rows.find((row) => row.fullName === "ERIKSSON ANNA");
    if (!(annaRow && bobRow && fillerRow)) {
      throw new Error("expected Bob, the numbered filler and Anna rows");
    }
    const requests = await passengerImportCommitRequests(f.jobCardId, rows);
    const [firstRequest, secondRequest] = requests;
    if (!(firstRequest && secondRequest)) {
      throw new Error("expected two passenger import commit requests");
    }
    const access = await portalAccessOf(f);
    let rowAttempts = 0;
    let fillerFailed = false;
    await expect(
      f.ops.action(async (ctx) => {
        const wrapped: ActionCtx = {
          ...ctx,
          runMutation: (reference, ...rest) => {
            const { name } = getFunctionAddress(reference);
            if (name === "crm/imports:commitPassengerImportRow") {
              rowAttempts += 1;
              if (rowAttempts === 2 && !fillerFailed) {
                fillerFailed = true;
                return Promise.reject(new Error("simulated transient timeout"));
              }
            }
            if (name === FINALIZE_BATCH_MUTATION) {
              return Promise.reject(
                new Error(`simulated failure before ${FINALIZE_BATCH_MUTATION}`)
              );
            }
            return ctx.runMutation(reference, ...rest);
          },
        };
        return await commitPassengerImportAction(wrapped, access, firstRequest);
      })
    ).rejects.toThrow(`simulated failure before ${FINALIZE_BATCH_MUTATION}`);
    expect(fillerFailed).toBe(true);
    const bob = await bobOf(f);
    if (!bob) {
      throw new Error("expected Bob to be created by the first attempt");
    }
    expect(await detailsOf(f, bob._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: bob._id,
      },
    ]);
    expect(await travellersOf(f)).toHaveLength(49);
    expect(await receiptsOf(f)).toHaveLength(0);
    const beforeStrip = await f.t.run(async (ctx) => ({
      batches: await ctx.db.query("passengerImportOperationBatches").collect(),
      operations: await ctx.db.query("passengerImportOperations").collect(),
    }));
    expect(beforeStrip.operations).toMatchObject([{ provenanceTracked: true }]);
    expect(beforeStrip.batches).toMatchObject([
      { introducedPassports: [{ passportNumberHash: hash("X0000001"), travellerId: bob._id }] },
    ]);

    await f.t.run(async (ctx) => {
      const batches = await ctx.db.query("passengerImportOperationBatches").collect();
      await Promise.all(
        batches.map((batch) =>
          ctx.db.patch("passengerImportOperationBatches", batch._id, {
            introducedPassports: undefined,
          })
        )
      );
      const [operation] = await ctx.db.query("passengerImportOperations").collect();
      if (!operation) {
        throw new Error("expected the passenger import operation");
      }
      await ctx.db.patch("passengerImportOperations", operation._id, {
        updatedAt: Date.now() - OPERATION_STALL_THRESHOLD_MS - 1,
      });
    });

    const firstRetry = await f.ops.action(
      api.crm.importActions.commitPassengerImport,
      firstRequest
    );
    expect(firstRetry).toMatchObject({ created: 1, failed: 0, total: 50, updated: 49 });
    const afterFirstRetry = await f.t.run(async (ctx) => ({
      batches: await ctx.db.query("passengerImportOperationBatches").collect(),
      operations: await ctx.db.query("passengerImportOperations").collect(),
    }));
    expect(afterFirstRetry.operations).toMatchObject([{ provenanceTracked: false }]);
    expect(afterFirstRetry.batches).toMatchObject([
      { introducedPassports: [{ passportNumberHash: hash("U3456789") }] },
    ]);
    const bobAfterFirstRetry = await f.t.run((ctx) => ctx.db.get("travellers", bob._id));
    expect(bobAfterFirstRetry).toMatchObject({
      _id: bob._id,
      fullName: "OTHER BOB",
      givenName: "BOB",
      surname: "OTHER",
    });
    expect(await detailsOf(f, bob._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: bob._id,
      },
    ]);

    const reopened = await uiPreview(f, rows);
    expect(reopened).toHaveLength(51);
    expect(reopened.find((row) => row.id === annaRow.id)).toMatchObject({
      action: "refuse",
      message: IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
      travellerId: null,
    });
    const second = await f.ops.action(api.crm.importActions.commitPassengerImport, secondRequest);
    expect(second).toMatchObject({ created: 0, failed: 1, total: 1, updated: 0 });
    expect(second.batches[0]).toMatchObject({ status: "retryable" });
    expect(second.batches[0]?.errors).toEqual([
      expect.objectContaining({ kind: "retryable", message: IMPORT_PROVENANCE_INCOMPLETE_MESSAGE }),
    ]);
    expect(second.rowResults).toMatchObject([
      { disposition: "failed", id: annaRow.id, message: IMPORT_PROVENANCE_INCOMPLETE_MESSAGE },
    ]);
    expect(await f.t.run((ctx) => ctx.db.get("travellers", bob._id))).toEqual(bobAfterFirstRetry);
    expect(await detailsOf(f, bob._id)).toMatchObject([
      {
        expiryDate: "2031-04-15",
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
        travellerId: bob._id,
      },
    ]);
    const guests = await travellersOf(f);
    expect(guests).toHaveLength(50);
    expect(guests.filter(({ fullName }) => fullName === "OTHER BOB")).toHaveLength(1);
    expect(guests.filter(({ fullName }) => fullName === "ERIKSSON ANNA")).toHaveLength(0);
  });

  test("an aborted merge retry records no introduced passport", async () => {
    const f = await setup({
      ...EXISTING_BOB,
      check: UNCHECKED_PASSPORT,
      details: { sex: "F" },
    });
    const [bobId] = f.ids;
    const access = await f.ops.query(api.crm.staff.getMyPortalAccess, {});
    if (!access) {
      throw new Error("expected portal access");
    }
    const operationId = await f.t.mutation(internal.crm.imports.beginPassengerImportOperation, {
      access,
      batchTotal: 1,
      importKinds: ["passport"],
      jobCardId: f.jobCardId,
      sourceDigest: "b".repeat(64),
      total: 1,
    });
    const batchId = `passenger:${f.jobCardId}:0:k1:${"b".repeat(16)}`;
    await f.t.mutation(internal.crm.imports.claimPassengerImportOperationBatch, {
      batchId,
      batchIndex: 0,
      operationId,
      rowCount: 1,
    });
    const [parsed] = sheet(BOB_WITH_EXPIRY);
    if (!parsed) {
      throw new Error("expected a parsed Bob row");
    }
    const { passport: _passport, ...rowFields } = parsed;
    const result = await f.t.mutation(internal.crm.imports.commitPassengerImportRow, {
      access,
      jobCardId: f.jobCardId,
      matchDecision: { action: "update", travellerId: bobId },
      operationBatch: { batchId, batchIndex: 0, operationId },
      row: {
        ...rowFields,
        encryptedPassportPayload: encryptPassportFields({
          expiryDate: "2031-04-15",
          number: "X0000001",
        }),
        passportExpiryDate: "2031-04-15",
        passportLastFour: "0001",
        passportNumberHash: hash("X0000001"),
      },
    });
    expect(result).toEqual({ mergePassportWith: expect.any(String) });
    const [batch] = await f.t.run((ctx) =>
      ctx.db.query("passengerImportOperationBatches").collect()
    );
    expect(batch?.introducedPassports).toEqual([]);
  });
});
