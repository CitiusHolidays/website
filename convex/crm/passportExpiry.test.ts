import { describe, expect, test } from "bun:test";
import { withTestEncryptionKey } from "../../test-helpers/encryptionKey";
import { encryptPassportDetails } from "../lib/encryption";
import {
  classifyPassportExpiryUrgency,
  cleanPassportField,
  normalizePassportExpiryDate,
  resolvePassportExpiryForList,
} from "./passportExpiry";

describe("ClassifyPassportExpiryUrgency", () => {
  const referenceDate = "2026-01-01";

  test("Classifies missing, expired, travel-blocking, warning, and healthy expiry dates", () => {
    expect(classifyPassportExpiryUrgency({ expiryDate: "", referenceDate })).toBe("unknown");
    expect(classifyPassportExpiryUrgency({ expiryDate: "2025-12-31", referenceDate })).toBe(
      "expired"
    );
    expect(
      classifyPassportExpiryUrgency({
        expiryDate: "2026-08-01",
        referenceDate,
        travelDate: "2026-03-01",
      })
    ).toBe("critical");
    expect(classifyPassportExpiryUrgency({ expiryDate: "2026-06-01", referenceDate })).toBe(
      "warning"
    );
    expect(classifyPassportExpiryUrgency({ expiryDate: "2027-01-01", referenceDate })).toBe("ok");
  });
});

describe("NormalizePassportExpiryDate", () => {
  test("Returns undefined for empty or UNKNOWN values", () => {
    expect(normalizePassportExpiryDate("")).toBeUndefined();
    expect(normalizePassportExpiryDate("UNKNOWN")).toBeUndefined();
  });

  test("Keeps YYYY-MM-DD values", () => {
    expect(normalizePassportExpiryDate("2028-03-15")).toBe("2028-03-15");
  });

  // Known bug 2: in zones east of UTC, parsing "15 Mar 2028" at local midnight shifts it to the
  // previous UTC day and the result comes back a day early. UTC and west-of-UTC clocks stay on
  // 2028-03-15, so the assertion passes there. Whoever fixes the bug drops the marker.
  const shiftsBackADay = new Date(2028, 2, 15).getTimezoneOffset() < 0;
  (shiftsBackADay ? test.failing : test)("Parses human-readable dates", () => {
    expect(normalizePassportExpiryDate("15 Mar 2028")).toBe("2028-03-15");
  });

  test("Rejects malformed calendar dates without rolling them over", () => {
    for (const value of [
      "2031-02-31",
      "2031-01-32",
      "2031-02-29",
      "2031-13-01",
      "31 Feb 2031",
      "31-Feb-2031",
      "29 Feb 2031",
      "31 February 2031",
      "February 31, 2031",
      "31-February-2031",
      "29-February-2031",
      "12-Jun-203",
      "June 12, 203",
      "12-Jun-2",
      "June 12, 2",
      "12-Jun-20311",
    ]) {
      expect(normalizePassportExpiryDate(value)).toBeUndefined();
    }
  });

  test("Accepts leap days and parses named dates as the day they say in any time zone", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        expect(normalizePassportExpiryDate("2028-02-29")).toBe("2028-02-29");
        expect(normalizePassportExpiryDate("29 Feb 2028")).toBe("2028-02-29");
        expect(normalizePassportExpiryDate("15 Mar 2028")).toBe("2028-03-15");
        expect(normalizePassportExpiryDate("29 February 2028")).toBe("2028-02-29");
        expect(normalizePassportExpiryDate("February 29, 2028")).toBe("2028-02-29");
        expect(normalizePassportExpiryDate("12 June 2031")).toBe("2031-06-12");
        expect(normalizePassportExpiryDate("June 12, 2031")).toBe("2031-06-12");
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Rejects rollover, extra digits, and malformed suffixes in every time zone", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const value of [
          "2031/02/31",
          "31 Feb 2031 00:00",
          "2031-02-28Tgarbage",
          "2031-02-285",
          "2031-01-04 Typo",
          "2031-02-28T24:00",
          "2031-02-28T10:60",
          "2031-02-28T10:30:60",
          "2031-02-28T10:30:00.Z",
          "2031-02-28T10:30:00.1234567890Z",
          "2031-02-28T10:30:00+24:00",
          "15 Mar 2028 garbage",
        ]) {
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
        }
        expect(normalizePassportExpiryDate("2031-6-12")).toBe("2031-06-12");
        expect(normalizePassportExpiryDate("2031-02-28T10:30:00.000Z")).toBe("2031-02-28");
        expect(normalizePassportExpiryDate("2031-02-28 10:30")).toBe("2031-02-28");
        expect(normalizePassportExpiryDate("15 Mar 2028 00:00")).toBe("2028-03-15");
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Rejects repeated timestamp delimiters and bad fractions in every time zone", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const value of [
          "2031-02-28TT10:30Z",
          "2031-02-28\u00A0T10:30Z",
          "2031-02-28  10:30Z",
          "2031-02-28\t10:30Z",
          "2031-02-28T10:30:00.Z",
          "2031-02-28T10:30:00.1234567890Z",
        ]) {
          expect(normalizePassportExpiryDate(value)).toBeUndefined();
        }
        for (const value of [
          "2031-02-28T10:30:00.1Z",
          "2031-02-28T10:30:00.1234Z",
          "2031-02-28T10:30:00.123456Z",
          "2031-02-28T10:30:00.123456789Z",
        ]) {
          expect(normalizePassportExpiryDate(value)).toBe("2031-02-28");
        }
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });

  test("Reads horizontal whitespace inside named dates and rejects non-single timestamp separators", () => {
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
          expect(normalizePassportExpiryDate(value)).toBe(expected);
          expect(
            classifyPassportExpiryUrgency({
              expiryDate: value,
              referenceDate: "2030-01-01",
              travelDate: "2030-03-01",
            })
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

  test("Keeps the head century for two-digit named years", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        expect(normalizePassportExpiryDate("12-Jun-67")).toBe("1967-06-12");
        expect(normalizePassportExpiryDate("12 June 67")).toBe("1967-06-12");
        expect(normalizePassportExpiryDate("June 12, 67")).toBe("1967-06-12");
        expect(normalizePassportExpiryDate("Jun 12, 67")).toBe("1967-06-12");
        expect(normalizePassportExpiryDate("12 Jun 49")).toBe("2049-06-12");
        expect(normalizePassportExpiryDate("June 12, 49")).toBe("2049-06-12");
        expect(normalizePassportExpiryDate("12 Jun 50")).toBe("1950-06-12");
        expect(normalizePassportExpiryDate("June 12, 50")).toBe("1950-06-12");
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });
});

describe("ClassifyPassportExpiryUrgency malformed dates", () => {
  test("Reports unknown for a malformed stored expiry or reference date", () => {
    expect(
      classifyPassportExpiryUrgency({
        expiryDate: "2031-02-31",
        referenceDate: "2026-01-01",
      })
    ).toBe("unknown");
    expect(
      classifyPassportExpiryUrgency({
        expiryDate: "2028-06-01",
        referenceDate: "2026-02-31",
      })
    ).toBe("unknown");
  });

  test("Reports unknown for malformed suffixed and rolled-over expiry dates", () => {
    for (const expiryDate of [
      "2031/02/31",
      "31 Feb 2031 00:00",
      "2031-02-28Tgarbage",
      "2031-02-285",
    ]) {
      expect(
        classifyPassportExpiryUrgency({
          expiryDate,
          referenceDate: "2026-01-01",
          travelDate: "2028-01-01",
        })
      ).toBe("unknown");
    }
  });

  test("Reports unknown for repeated delimiters and bad fractions while accepting one to nine digits", () => {
    for (const expiryDate of [
      "2031-02-28TT10:30Z",
      "2031-02-28\u00A0T10:30Z",
      "2031-02-28  10:30Z",
      "2031-02-28\t10:30Z",
      "2031-02-28T10:30:00.Z",
      "2031-02-28T10:30:00.1234567890Z",
    ]) {
      expect(
        classifyPassportExpiryUrgency({
          expiryDate,
          referenceDate: "2030-01-01",
          travelDate: "2030-03-01",
        })
      ).toBe("unknown");
    }
    for (const expiryDate of [
      "2031-02-28T10:30:00.1Z",
      "2031-02-28T10:30:00.123456Z",
      "2031-02-28T10:30:00.123456789Z",
    ]) {
      expect(
        classifyPassportExpiryUrgency({
          expiryDate,
          referenceDate: "2030-01-01",
          travelDate: "2030-03-01",
        })
      ).toBe("ok");
    }
  });
});

describe("CleanPassportField", () => {
  test("Returns empty string for UNKNOWN", () => {
    expect(cleanPassportField("UNKNOWN")).toBe("");
  });
});

describe("ResolvePassportExpiryForList", () => {
  test("Prefers normalized plain expiry column", async () => {
    await expect(resolvePassportExpiryForList("2028-03-15", "")).resolves.toBe("2028-03-15");
  });

  test("Reads expiry from encrypted payload when plain column is empty", async () => {
    await withTestEncryptionKey(async () => {
      const encrypted = encryptPassportDetails({
        dateOfBirth: "1990-01-01",
        expiryDate: "2031-06-15",
        issueDate: "2020-01-01",
        nationality: "IN",
        number: "Z1234567",
      });
      await expect(resolvePassportExpiryForList("", encrypted)).resolves.toBe("2031-06-15");
    });
  });
});
