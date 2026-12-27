import { describe, expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import { PASSENGER_KINDS, type PassengerKind } from "../../../convex/crm/passengerKindPolicy";
import {
  addGuests,
  type CheckStatus,
  exportSheet,
  type Guest,
  type Harness,
  installExportEnvironment,
  SPECIMEN,
  setup,
} from "../../../test-helpers/passengerExportHarness";
import { toPassengerImportInput } from "./passengerImportRows";
import {
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseVisaWorkbook,
} from "./spreadsheetImports";

installExportEnvironment();

describe("importing a verified-only sheet back", () => {
  const parsers = {
    passenger: parsePassengerWorkbook,
    passport: parsePassportWorkbook,
    rooming: parseRoomingWorkbook,
    traveller: parseTravellerMasterWorkbook,
    visa: parseVisaWorkbook,
  } satisfies Record<PassengerKind, typeof parsePassengerWorkbook>;

  /** The browser's parser and mapper, then the public action the import dialog commits with. */
  async function importBack(f: Harness, kind: PassengerKind) {
    const sheet = await exportSheet(f, kind);
    const parsed = parsers[kind](sheet.asWorkbook);
    expect(parsed.errors).toEqual([]);
    const result = await f.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: f.jobCardId,
      rows: parsed.rows.map(toPassengerImportInput),
    });
    return { result, sheet };
  }

  /** Everything the CRM keeps about each guest's passport, on its own record and in the list. */
  const stored = (f: Harness) =>
    f.t.run(async (ctx) => {
      const travellers = await ctx.db.query("travellers").collect();
      return {
        passports: (await ctx.db.query("passportDetails").collect()).sort((left, right) =>
          String(left.travellerId).localeCompare(String(right.travellerId))
        ),
        travellers: travellers
          .map((traveller) => ({
            hasPassportScan: traveller.hasPassportScan,
            id: traveller._id,
            passportCheckStatus: traveller.passportCheckStatus,
            passportExpiryDate: traveller.passportExpiryDate,
            passportStatus: traveller.passportStatus,
          }))
          .sort((left, right) => String(left.id).localeCompare(String(right.id))),
      };
    });

  const GUESTS: [surname: string, givenName: string, number: string, checkStatus: CheckStatus][] = [
    ["ERIKSSON", "ANNA MARIA", "L898902C3", "verified"],
    ["PENDING", "PAT", "L898902C4", undefined],
    ["WRONG", "WILL", "L898902C5", "correction_required"],
  ];
  const guests = (surnameFirst: boolean) =>
    Object.fromEntries(
      GUESTS.map(([surname, givenName, number, checkStatus]): [string, Guest] => [
        `${surname} ${givenName}`,
        {
          checkReason: checkStatus === "correction_required" ? "scan_unclear" : undefined,
          checkStatus,
          fields: { ...SPECIMEN, number },
          scan: true,
          traveller: {
            fullName: surnameFirst ? `${surname} ${givenName}` : `${givenName} ${surname}`,
            hasPassportScan: true,
            passportCheckStatus: checkStatus,
            passportExpiryDate: SPECIMEN.expiryDate,
            passportStatus: "Received",
          },
        },
      ])
    );

  test("the insurance sheet, taken for a passport sheet, ends no check of a full name only", async () => {
    const f = await setup();
    await addGuests(f, {
      "full name only": {
        checkStatus: "verified",
        fields: SPECIMEN,
        scan: true,
        traveller: {
          fullName: "Anna Maria Eriksson",
          givenName: undefined,
          hasPassportScan: true,
          passportCheckStatus: "verified",
          passportExpiryDate: SPECIMEN.expiryDate,
          passportStatus: "Received",
          surname: undefined,
        },
      },
    });
    const before = await stored(f);
    expect(before.passports).toHaveLength(1);
    const sheet = await exportSheet(f, "insurance");
    const parsed = parsePassportWorkbook(sheet.asWorkbook);
    expect(parsed.rows).toHaveLength(1);
    const result = await f.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: f.jobCardId,
      rows: parsed.rows.map(toPassengerImportInput),
    });
    expect(result).toMatchObject({ created: 0, failed: 0, updated: 1 });
    expect(await stored(f)).toEqual(before);
  });

  for (const kind of PASSENGER_KINDS) {
    test(`the ${kind} sheet changes no stored passport`, async () => {
      const f = await setup();
      // The ticketing sheet reads names given name first, the others surname first.
      await addGuests(f, guests(kind !== "passenger"));
      const before = await stored(f);
      expect(before.passports).toHaveLength(3);

      const { result, sheet } = await importBack(f, kind);
      // The sheet really was the verified-only one, and really was imported.
      expect(JSON.stringify(sheet.rows)).toContain("L898902C3");
      expect(JSON.stringify(sheet.rows)).not.toContain("L898902C4");
      expect(JSON.stringify(sheet.rows)).not.toContain("L898902C5");
      expect(result).toMatchObject({ created: 0, failed: 0, updated: 3 });

      expect(await stored(f)).toEqual(before);
    });

    test(`the ${kind} sheet leaves both Pending guests' passports unchanged`, async () => {
      const f = await setup();
      // One Pending guest has no passport record; the other has unverified details and a scan.
      await addGuests(f, {
        "MISSING MIRA": {
          traveller: {
            fullName: kind === "passenger" ? "MIRA MISSING" : "MISSING MIRA",
            hasPassportScan: false,
            passportStatus: "Pending",
          },
        },
        "STORED SOREN": {
          fields: { ...SPECIMEN, number: "L898902C6" },
          scan: true,
          traveller: {
            fullName: kind === "passenger" ? "SOREN STORED" : "STORED SOREN",
            hasPassportScan: true,
            passportCheckStatus: "pending",
            passportExpiryDate: SPECIMEN.expiryDate,
            passportStatus: "Pending",
          },
        },
      });
      const before = await stored(f);
      expect(before.passports).toHaveLength(1);
      expect(before.travellers.map((traveller) => traveller.passportStatus)).toEqual([
        "Pending",
        "Pending",
      ]);

      const { result, sheet } = await importBack(f, kind);
      // Both blank rows were in the verified-only sheet, with no unverified number on it.
      expect(JSON.stringify(sheet.rows)).toContain("MISSING");
      expect(JSON.stringify(sheet.rows)).toContain("STORED");
      expect(JSON.stringify(sheet.rows)).not.toContain("L898902C6");
      expect(result).toMatchObject({ created: 0, failed: 0, updated: 2 });

      expect(await stored(f)).toEqual(before);
    });

    test(`nor when the ${kind} sheet does not find a guest by the stored name`, async () => {
      const f = await setup();
      await addGuests(f, guests(kind === "passenger"));
      const before = await stored(f);
      // A sheet that finds nobody adds a guest, so only the guests from before are compared.
      const known = new Set(before.travellers.map((traveller) => traveller.id));
      const { result } = await importBack(f, kind);
      expect(result.failed).toBe(0);

      const after = await stored(f);
      expect({
        passports: after.passports.filter((passport) => known.has(passport.travellerId)),
        travellers: after.travellers.filter((traveller) => known.has(traveller.id)),
      }).toEqual(before);
    });
  }
});
