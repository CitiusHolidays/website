import { describe, expect, test } from "bun:test";
import {
  classifyPassportExpiryUrgency,
  normalizePassportExpiryDate,
} from "../../../convex/crm/passportExpiry";
import {
  attachPassportExpiryUrgency,
  filterByPassportExpiryUrgency,
  getPassportExpiryInfo,
} from "./passportExpiry.js";
import { normalizeImportedDate } from "./spreadsheetImports";

const PARITY_FIXTURES = [
  {
    expiryDate: "",
    referenceDate: "2026-01-01",
    travelDate: "2026-08-01",
    urgency: "unknown",
  },
  {
    expiryDate: "2025-12-31",
    referenceDate: "2026-01-01",
    travelDate: "2026-08-01",
    urgency: "expired",
  },
  {
    expiryDate: "2026-08-01",
    referenceDate: "2026-01-01",
    travelDate: "2026-03-01",
    urgency: "critical",
  },
  {
    expiryDate: "2026-06-01",
    referenceDate: "2026-01-01",
    travelDate: "2026-02-01",
    urgency: "warning",
  },
  {
    expiryDate: "2028-06-01",
    referenceDate: "2026-01-01",
    travelDate: "2026-08-01",
    urgency: "ok",
  },
];

describe("Passport expiry parity (portal vs Convex)", () => {
  const today = new Date("2026-01-01T12:00:00.000Z");

  for (const fixture of PARITY_FIXTURES) {
    test(`${fixture.urgency} For expiry ${fixture.expiryDate || "empty"}`, () => {
      const convexUrgency = classifyPassportExpiryUrgency({
        expiryDate: fixture.expiryDate,
        referenceDate: fixture.referenceDate,
        travelDate: fixture.travelDate,
      });
      const portalInfo = getPassportExpiryInfo({
        expiryDate: fixture.expiryDate,
        today,
        travelDate: fixture.travelDate,
      });
      expect(portalInfo.level).toBe(convexUrgency);
    });
  }

  test("Filter count matches badge urgency for fixture rows", () => {
    const rows = attachPassportExpiryUrgency(
      PARITY_FIXTURES.filter((fixture) => fixture.expiryDate).map((fixture, index) => ({
        id: String(index),
        passportExpiryDate: fixture.expiryDate,
        travelStartDate: fixture.travelDate,
      })),
      today
    );
    for (const urgency of ["critical", "warning", "ok", "expired"]) {
      const filtered = filterByPassportExpiryUrgency(rows, urgency);
      expect(filtered.every((row) => row._passportExpiryUrgency === urgency)).toBe(true);
    }
  });

  test("Both treat a malformed stored expiry as unknown", () => {
    const expiryDate = "2031-02-31";
    expect(
      classifyPassportExpiryUrgency({
        expiryDate,
        referenceDate: "2026-01-01",
        travelDate: "2026-08-01",
      })
    ).toBe("unknown");
    expect(getPassportExpiryInfo({ expiryDate, today, travelDate: "2026-08-01" }).level).toBe(
      "unknown"
    );
  });

  test("Both accept a real leap day", () => {
    const expiryDate = "2028-02-29";
    const convexUrgency = classifyPassportExpiryUrgency({
      expiryDate,
      referenceDate: "2026-01-01",
      travelDate: "2026-08-01",
    });
    const portalInfo = getPassportExpiryInfo({ expiryDate, today, travelDate: "2026-08-01" });
    expect(portalInfo.level).toBe(convexUrgency);
    expect(portalInfo.level).toBe("ok");
  });

  test("Importer and expiry reject rollover, malformed suffixes and bad year digits identically", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const value of [
          "2031/02/31",
          "31 Feb 2031 00:00",
          "12/06/203",
          "2031-02-28Tgarbage",
          "2031-02-285",
        ]) {
          expect(normalizeImportedDate(value)).toBe(value);
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: normalizeImportedDate(value),
              referenceDate: "2031-01-01",
              travelDate: "2031-03-01",
            })
          ).toBe("unknown");
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: normalizePassportExpiryDate(value),
              referenceDate: "2031-01-01",
              travelDate: "2031-03-01",
            })
          ).toBe("unknown");
        }
        for (const [value, expected] of [
          ["2031-6-12", "2031-06-12"],
          ["2031-02-28T10:30:00.000Z", "2031-02-28"],
          ["15 Mar 2028 00:00", "2028-03-15"],
        ]) {
          expect(normalizeImportedDate(value)).toBe(expected);
          expect(normalizePassportExpiryDate(value)).toBe(expected);
          const referenceDate = "2031-01-01";
          const travelDate = "2031-03-01";
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: normalizeImportedDate(value),
              referenceDate,
              travelDate,
            })
          ).toBe(
            classifyPassportExpiryUrgency({
              expiryDate: normalizePassportExpiryDate(value),
              referenceDate,
              travelDate,
            })
          );
        }
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Importer and expiry normalize named dates the same way in every time zone", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const [value, expected] of [
          ["12-Jun-2031", "2031-06-12"],
          ["12 June 2031", "2031-06-12"],
          ["June 12, 2031", "2031-06-12"],
          ["29-Feb-2028", "2028-02-29"],
          ["February 29, 2028", "2028-02-29"],
          ["12-Jun-67", "1967-06-12"],
          ["June 12, 67", "1967-06-12"],
        ]) {
          expect(normalizeImportedDate(value)).toBe(expected);
          expect(normalizePassportExpiryDate(value)).toBe(expected);
        }
        for (const value of ["31-February-2031", "February 31, 2031", "12-Jun-203"]) {
          expect(normalizeImportedDate(value)).toBe(value);
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
        }
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Rejects repeated or mixed timestamp delimiters across importer, expiry and urgency", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const value of [
          "2031-02-28TT10:30Z",
          "2031-02-28\u00A0T10:30Z",
          "2031-02-28  10:30Z",
          "2031-02-28\t10:30Z",
        ]) {
          expect(normalizeImportedDate(value)).toBe(value);
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
          expect(
            getPassportExpiryInfo({
              expiryDate: normalizeImportedDate(value),
              today,
              travelDate: "2031-03-01",
            }).level
          ).toBe("unknown");
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: value,
              referenceDate: "2030-01-01",
              travelDate: "2030-03-01",
            })
          ).toBe("unknown");
        }
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Both accept horizontal whitespace inside named dates and reject non-single timestamp separators", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const [value, expected] of [
          ["28\u00A0February 2031", "2031-02-28"],
          ["February\u202F28, 2031", "2031-02-28"],
          ["28\tFebruary 2031", "2031-02-28"],
          ["28\u00A0February 2031 10:30Z", "2031-02-28"],
          ["February\u202F28, 2031 10:30Z", "2031-02-28"],
          ["28\tFebruary 2031 10:30Z", "2031-02-28"],
        ]) {
          expect(normalizeImportedDate(value)).toBe(expected);
          expect(normalizePassportExpiryDate(value)).toBe(expected);
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: normalizeImportedDate(value),
              referenceDate: "2030-01-01",
              travelDate: "2030-03-01",
            })
          ).toBe("ok");
          expect(
            getPassportExpiryInfo({ expiryDate: expected, today, travelDate: "2030-03-01" }).level
          ).toBe("ok");
        }
        for (const value of [
          "2031-02-28TT10:30Z",
          "2031-02-28\u00A0T10:30Z",
          "2031-02-28  10:30Z",
          "2031-02-28\t10:30Z",
          "28\u00A0February 2031\u00A0T10:30Z",
          "28 February 2031TT10:30Z",
          "2031-02-28\u2003T10:30Z",
          "2031-02-28\r\n10:30Z",
          "28\nFebruary 2031",
        ]) {
          expect(normalizeImportedDate(value)).toBe(value);
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
          expect(
            getPassportExpiryInfo({
              expiryDate: normalizeImportedDate(value),
              today,
              travelDate: "2030-03-01",
            }).level
          ).toBe("unknown");
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: value,
              referenceDate: "2030-01-01",
              travelDate: "2030-03-01",
            })
          ).toBe("unknown");
        }
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Accepts one to nine fractional ISO second digits and rejects zero or ten in every time zone", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const [value, expected] of [
          ["2031-02-28T10:30:00.1Z", "2031-02-28"],
          ["2031-02-28T10:30:00.1234Z", "2031-02-28"],
          ["2031-02-28T10:30:00.123456Z", "2031-02-28"],
          ["2031-02-28T10:30:00.123456789Z", "2031-02-28"],
        ]) {
          expect(normalizeImportedDate(value)).toBe(expected);
          expect(normalizePassportExpiryDate(value)).toBe(expected);
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: value,
              referenceDate: "2030-01-01",
              travelDate: "2030-03-01",
            })
          ).toBe("ok");
          expect(
            getPassportExpiryInfo({ expiryDate: expected, today, travelDate: "2030-03-01" }).level
          ).toBe("ok");
        }
        for (const value of ["2031-02-28T10:30:00.Z", "2031-02-28T10:30:00.1234567890Z"]) {
          expect(normalizeImportedDate(value)).toBe(value);
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: value,
              referenceDate: "2030-01-01",
              travelDate: "2030-03-01",
            })
          ).toBe("unknown");
        }
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });
});
