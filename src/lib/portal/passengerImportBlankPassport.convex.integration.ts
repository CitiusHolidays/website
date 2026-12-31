import { describe, expect, test } from "vitest";
import { knownPassportFields } from "../../../convex/crm/lib/passportFields";
import { decryptPassportDetails, keyedHash as hash } from "../../../convex/lib/encryption";
import {
  commitRows,
  type Harness,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  passportsOf,
  previewRows,
  type SheetRow,
  setup,
  travellersOf,
} from "../../../test-helpers/passengerImportHarness";
import { toPassengerImportInput } from "./passengerImportRows";
import { PASSENGER_EXPORT_HEADERS, PASSPORT_EXPORT_HEADERS } from "./passengerSpreadsheetHeaders";
import { parsePassengerWorkbook, parsePassportWorkbook } from "./spreadsheetImports";

installImportEncryptionKey();

describe("parser rows whose passport cells are blank", () => {
  type Cells = Record<string, string>;
  /** The browser's parser and mapper, as the import window sends them. */
  function parsedRows(kind: "passenger" | "passport", rows: Cells[]): SheetRow[] {
    const headers = kind === "passenger" ? PASSENGER_EXPORT_HEADERS : PASSPORT_EXPORT_HEADERS;
    const parse = kind === "passenger" ? parsePassengerWorkbook : parsePassportWorkbook;
    const parsed = parse({
      SheetNames: ["Sheet"],
      Sheets: {
        Sheet: [headers, ...rows.map((cells) => headers.map((header) => cells[header] ?? ""))],
      },
    });
    expect(parsed).toMatchObject({ errors: [], skipped: [] });
    return parsed.rows.map(toPassengerImportInput);
  }

  const BLANK_CELLS = {
    passenger: [
      { "Name As per Govt. ID Proof": "PAT", SURNAME: "PENDING" },
      { "Name As per Govt. ID Proof": "RHYS", SURNAME: "RECEIVED" },
      { "Name As per Govt. ID Proof": "UNA", SURNAME: "UNVERIFIED" },
    ],
    passport: [
      { "GIVEN NAME": "PAT", SURNAME: "PENDING" },
      { "GIVEN NAME": "RHYS", SURNAME: "RECEIVED" },
      { "GIVEN NAME": "UNA", SURNAME: "UNVERIFIED" },
    ],
  };

  const passportState = (f: Harness, ids: Harness["ids"]) =>
    f.t.run(async (ctx) => ({
      passports: await ctx.db.query("passportDetails").collect(),
      travellers: await Promise.all(
        ids.map(async (id) => {
          const traveller = await ctx.db.get("travellers", id);
          return traveller
            ? {
                hasPassportScan: traveller.hasPassportScan,
                passportCheckStatus: traveller.passportCheckStatus,
                passportExpiryDate: traveller.passportExpiryDate,
                passportStatus: traveller.passportStatus,
              }
            : null;
        })
      ),
    }));

  test.each(["passenger", "passport"] as const)(
    "the %s sheet leaves prior statuses and stored details alone, and adds no check or record",
    async (kind) => {
      const f = await setup(
        { fullName: "PAT PENDING", givenName: "PAT", surname: "PENDING" },
        { fullName: "RHYS RECEIVED", givenName: "RHYS", surname: "RECEIVED" },
        {
          details: {
            dateOfBirth: "1988-02-03",
            expiryDate: "2034-05-06",
            nationality: "IND",
            number: KNOWN_NUMBER,
            placeOfIssue: "SPECIMEN PUR",
          },
          fullName: "UNA UNVERIFIED",
          givenName: "UNA",
          number: KNOWN_NUMBER,
          surname: "UNVERIFIED",
        }
      );
      const [pat, rhys, una] = f.ids;
      await f.t.run(async (ctx) => {
        await ctx.db.patch("travellers", rhys, { passportStatus: "Received" });
        await ctx.db.patch("travellers", una, {
          passportCheckStatus: "pending",
          passportStatus: "Pending",
        });
        const unaPassport = await ctx.db
          .query("passportDetails")
          .withIndex("by_travellerId", (q) => q.eq("travellerId", una))
          .unique();
        expect(unaPassport).not.toBeNull();
        if (unaPassport) {
          await ctx.db.patch("passportDetails", unaPassport._id, {
            checkedAt: undefined,
            checkedBy: undefined,
            checkedByName: undefined,
            checkReason: undefined,
            checkStatus: undefined,
            checkWarnings: undefined,
          });
        }
      });
      const before = await passportState(f, [pat, rhys, una]);
      expect(before.passports.filter((row) => row.travellerId === una)).toHaveLength(1);
      const [beforePat, beforeRhys, beforeUna] = before.travellers;
      expect(beforePat).toMatchObject({ hasPassportScan: false, passportStatus: "Pending" });
      expect(beforePat?.passportCheckStatus).toBeUndefined();
      expect(beforeRhys).toMatchObject({ hasPassportScan: false, passportStatus: "Received" });
      expect(beforeRhys?.passportCheckStatus).toBeUndefined();
      expect(beforeUna).toMatchObject({
        hasPassportScan: true,
        passportCheckStatus: "pending",
        passportStatus: "Pending",
      });

      const rows = parsedRows(kind, BLANK_CELLS[kind]);
      const preview = await previewRows(f, rows);
      expect(preview.map(({ action }) => action)).toEqual(["update", "update", "update"]);
      expect(preview.map(({ message }) => message)).toEqual([undefined, undefined, undefined]);
      expect(await commitRows(f, rows)).toMatchObject({ created: 0, failed: 0, updated: 3 });
      expect(await passportState(f, [pat, rhys, una])).toEqual(before);
    }
  );

  test("a blank parser row adds a new guest without details or a check to do", async () => {
    const f = await setup();
    const rows = parsedRows("passport", [{ "GIVEN NAME": "NORA", SURNAME: "NEWCOME" }]);
    const [previewed] = await previewRows(f, rows);
    expect(previewed).toMatchObject({ action: "create" });
    expect(previewed?.message).toBeUndefined();
    expect(await commitRows(f, rows)).toMatchObject({ created: 1, failed: 0, updated: 0 });
    const [guest] = await travellersOf(f);
    expect(guest).toMatchObject({
      fullName: "NEWCOME NORA",
      hasPassportScan: false,
      passportStatus: "Pending",
    });
    expect(guest?.passportCheckStatus).toBeUndefined();
    expect(await passportsOf(f)).toEqual([]);
  });

  test.each(["passenger", "passport"] as const)(
    "a %s row that brings real passport fields still saves them and opens the check",
    async (kind) => {
      const f = await setup(
        kind === "passenger"
          ? { fullName: "DEV EMPTY", givenName: "DEV", surname: "EMPTY" }
          : { fullName: "EMPTY DEV", givenName: "DEV", surname: "EMPTY" }
      );
      const cells: Record<string, string> =
        kind === "passenger"
          ? {
              "Contact No.": "9000000001",
              "Date of Birth": "12-Aug-1974",
              "Name As per Govt. ID Proof": "DEV",
              "Passport Exp": "15-Apr-2032",
              "Passport Issus date": "16-Apr-2022",
              "Passport no ": "X0000001",
              SURNAME: "EMPTY",
            }
          : {
              "Date of Birth As per passport": "12-Aug-1974",
              "GIVEN NAME": "DEV",
              "Passport expiry date": "15-Apr-2032",
              "Passport Issue date": "16-Apr-2022",
              "Passport Number": "X0000001",
              SURNAME: "EMPTY",
            };
      const rows = parsedRows(kind, [cells]);
      expect(await previewRows(f, rows)).toMatchObject([{ action: "update" }]);
      expect(await commitRows(f, rows)).toMatchObject({ created: 0, failed: 0, updated: 1 });
      const [guest] = await travellersOf(f);
      expect(guest).toMatchObject({
        hasPassportScan: false,
        passportCheckStatus: "pending",
        passportExpiryDate: "2032-04-15",
        passportStatus: "Received",
      });
      const [record] = await passportsOf(f);
      expect(record?.checkStatus).toBeUndefined();
      expect(record).toMatchObject({
        lastFour: "0001",
        passportNumberHash: hash("X0000001"),
      });
      expect(knownPassportFields({ ...decryptPassportDetails(record.encryptedPayload) })).toEqual({
        dateOfBirth: "1974-08-12",
        expiryDate: "2032-04-15",
        issueDate: "2022-04-16",
        number: "X0000001",
      });
    }
  );
});
