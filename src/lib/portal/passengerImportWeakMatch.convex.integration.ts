import { describe, expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import { hash } from "../../../convex/lib/encryption";
import {
  commitRows,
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
import { toPassengerImportInput } from "./passengerImportRows";
import { PASSENGER_EXPORT_HEADERS, PASSPORT_EXPORT_HEADERS } from "./passengerSpreadsheetHeaders";
import { parsePassengerWorkbook, parsePassportWorkbook } from "./spreadsheetImports";

installImportEncryptionKey();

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
