// @vitest-environment node
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../../convex/_generated/api";
import { buildPassengerExportRows } from "../../../convex/crm/passengerExportWorkbook";
import {
  classifyPassportExpiryUrgency,
  cleanPassportField,
  normalizePassportExpiryDate,
} from "../../../convex/crm/passportExpiry";
import { decryptPassportDetails } from "../../../convex/lib/encryption";
import schema from "../../../convex/schema";
import { modules } from "../../../convex/test.setup";
import { withTestEncryptionKey } from "../../../test-helpers/encryptionKey";
import { toPassengerImportInput } from "./passengerImportRows";
import { PASSPORT_EXPORT_HEADERS } from "./passengerSpreadsheetHeaders";
import { parsePassportWorkbook } from "./spreadsheetImports";
import { workbookFromSheets } from "./workbookAdapter";

// Synthetic data only: the passport sheet parser feeds the real public import action.
const ISSUER = "https://passport-date-import.test";
const NOW = Date.parse("2026-12-27T06:00:00Z");
const REFERENCE_DATE = "2030-01-01";
const TRAVEL_DATE = "2030-03-01";
const TIME_ZONES = ["UTC", "America/New_York", "Asia/Kolkata"] as const;
const VALID_FOR_TRAVEL_COLUMN = PASSPORT_EXPORT_HEADERS.indexOf("PP Valid for Travel Yes /No");

interface ImportCase {
  decryptedExpiry: string;
  exportCell: string;
  input: string;
  name: string;
  parsedExpiry: string;
  storedExpiry: string | undefined;
  urgency: "ok" | "unknown";
}

const CASES: ImportCase[] = [
  {
    decryptedExpiry: "2031/02/31",
    exportCell: "",
    input: "2031/02/31",
    name: "bad numeric YMD",
    parsedExpiry: "2031/02/31",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "31 Feb 2031 00:00",
    exportCell: "",
    input: "31 Feb 2031 00:00",
    name: "impossible named date with a time suffix",
    parsedExpiry: "31 Feb 2031 00:00",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28Tgarbage",
    exportCell: "",
    input: "2031-02-28Tgarbage",
    name: "malformed ISO suffix",
    parsedExpiry: "2031-02-28Tgarbage",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-06-12",
    exportCell: "Yes",
    input: "2031-6-12",
    name: "valid unpadded numeric YMD",
    parsedExpiry: "2031-06-12",
    storedExpiry: "2031-06-12",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "2031-02-28T10:30:00.000Z",
    name: "valid ISO timestamp",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28TT10:30Z",
    exportCell: "",
    input: "2031-02-28TT10:30Z",
    name: "repeated T timestamp delimiter",
    parsedExpiry: "2031-02-28TT10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28\u00A0T10:30Z",
    exportCell: "",
    input: "2031-02-28\u00A0T10:30Z",
    name: "nonbreaking space and T timestamp delimiter",
    parsedExpiry: "2031-02-28\u00A0T10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28  10:30Z",
    exportCell: "",
    input: "2031-02-28  10:30Z",
    name: "repeated space timestamp delimiter",
    parsedExpiry: "2031-02-28  10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28\t10:30Z",
    exportCell: "",
    input: "2031-02-28\t10:30Z",
    name: "tab timestamp delimiter",
    parsedExpiry: "2031-02-28\t10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "28\u00A0February 2031",
    name: "named day-first date with nonbreaking space",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "February\u202F28, 2031",
    name: "named month-first date with narrow nonbreaking space",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "28\tFebruary 2031",
    name: "named day-first date with tab separator",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "28\u00A0February 2031 10:30Z",
    name: "named date with nonbreaking space and single-space time suffix",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "February\u202F28, 2031 10:30Z",
    name: "named month-first date with narrow nonbreaking space and time suffix",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "28\tFebruary 2031 10:30Z",
    name: "named date with tab separator and single-space time suffix",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "28\u00A0February 2031\u00A0T10:30Z",
    exportCell: "",
    input: "28\u00A0February 2031\u00A0T10:30Z",
    name: "named date with nonbreaking space before T timestamp delimiter",
    parsedExpiry: "28\u00A0February 2031\u00A0T10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "28 February 2031TT10:30Z",
    exportCell: "",
    input: "28 February 2031TT10:30Z",
    name: "named date with repeated T timestamp delimiter",
    parsedExpiry: "28 February 2031TT10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28\u2003T10:30Z",
    exportCell: "",
    input: "2031-02-28\u2003T10:30Z",
    name: "em space and T timestamp delimiter",
    parsedExpiry: "2031-02-28\u2003T10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28\r\n10:30Z",
    exportCell: "",
    input: "2031-02-28\r\n10:30Z",
    name: "CRLF timestamp delimiter",
    parsedExpiry: "2031-02-28\r\n10:30Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "28\nFebruary 2031",
    exportCell: "",
    input: "28\nFebruary 2031",
    name: "line feed inside a named date",
    parsedExpiry: "28\nFebruary 2031",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "2031-02-28T10:30:00.1Z",
    name: "valid ISO timestamp with one fractional second digit",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "2031-02-28T10:30:00.123456Z",
    name: "valid ISO timestamp with six fractional second digits",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28",
    exportCell: "Yes",
    input: "2031-02-28T10:30:00.123456789Z",
    name: "valid ISO timestamp with nine fractional second digits",
    parsedExpiry: "2031-02-28",
    storedExpiry: "2031-02-28",
    urgency: "ok",
  },
  {
    decryptedExpiry: "2031-02-28T10:30:00.Z",
    exportCell: "",
    input: "2031-02-28T10:30:00.Z",
    name: "ISO timestamp with empty fractional seconds",
    parsedExpiry: "2031-02-28T10:30:00.Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
  {
    decryptedExpiry: "2031-02-28T10:30:00.1234567890Z",
    exportCell: "",
    input: "2031-02-28T10:30:00.1234567890Z",
    name: "ISO timestamp with ten fractional second digits",
    parsedExpiry: "2031-02-28T10:30:00.1234567890Z",
    storedExpiry: undefined,
    urgency: "unknown",
  },
];

async function setup() {
  const t = convexTest({ modules, schema });
  const jobCardId = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|ops`,
      createdAt: NOW,
      email: "ops@passport-date-import.test",
      emailNormalized: "ops@passport-date-import.test",
      name: "Synthetic Ops Lead",
      roles: ["Operations Head"],
      updatedAt: NOW,
    });
    return await ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: `${ISSUER}|ops`,
      jobCode: "JC/DATE/001/26-27",
      operationsOwnerId: staffId,
      status: "Open",
      travelStartDate: "2030-03-01",
      updatedAt: NOW,
    });
  });
  const ops = t.withIdentity({
    email: "ops@passport-date-import.test",
    issuer: ISSUER,
    subject: "ops",
    tokenIdentifier: `${ISSUER}|ops`,
  });
  return { jobCardId, ops, t };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(TIME_ZONES)("passport expiry import in %s", (timeZone) => {
  test.each(CASES)("$name never becomes a valid-looking stored expiry", async (testCase) => {
    vi.stubEnv("TZ", timeZone);
    await withTestEncryptionKey(async () => {
      const f = await setup();
      const parsed = parsePassportWorkbook(
        workbookFromSheets({
          Passport: [
            ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
            ["ERIKSSON", "ANNA", "X0000001", testCase.input],
          ],
        })
      );
      expect(parsed.errors).toEqual([]);
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0]?.passport.expiryDate).toBe(testCase.parsedExpiry);

      const result = await f.ops.action(api.crm.importActions.commitPassengerImport, {
        jobCardId: f.jobCardId,
        rows: parsed.rows.map(toPassengerImportInput),
      });
      expect(result).toMatchObject({ created: 1, failed: 0, updated: 0 });

      const { passportRecord, traveller } = await f.t.run(async (ctx) => ({
        passportRecord: await ctx.db.query("passportDetails").first(),
        traveller: await ctx.db.query("travellers").first(),
      }));
      expect(traveller?.fullName).toBe("ERIKSSON ANNA");
      expect(traveller?.passportExpiryDate).toBe(testCase.storedExpiry);
      expect(passportRecord?.expiryDate).toBe(testCase.storedExpiry);

      const decrypted = decryptPassportDetails(passportRecord?.encryptedPayload ?? "");
      expect(decrypted.expiryDate).toBe(testCase.decryptedExpiry);
      expect(normalizePassportExpiryDate(decrypted.expiryDate)).toBe(testCase.storedExpiry);
      expect(
        classifyPassportExpiryUrgency({
          expiryDate: decrypted.expiryDate,
          referenceDate: REFERENCE_DATE,
          travelDate: TRAVEL_DATE,
        })
      ).toBe(testCase.urgency);

      const exported = buildPassengerExportRows(
        "passport",
        [
          {
            fullName: traveller?.fullName,
            passport: {
              dateOfBirth: cleanPassportField(decrypted.dateOfBirth),
              expiryDate: cleanPassportField(decrypted.expiryDate),
              issueDate: cleanPassportField(decrypted.issueDate),
              number: cleanPassportField(decrypted.number),
            },
            travelDate: TRAVEL_DATE,
          },
        ],
        REFERENCE_DATE
      );
      expect(exported[1]?.[VALID_FOR_TRAVEL_COLUMN]).toBe(testCase.exportCell);
    });
  });
});
