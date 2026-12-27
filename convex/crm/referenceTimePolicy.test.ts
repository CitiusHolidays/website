import { describe, expect, test } from "bun:test";
import {
  assertReferenceDate,
  assertReferenceNow,
  parseIsoCalendarDate,
  parseNamedCalendarDate,
  parseNumericDmyCalendarDate,
  parseNumericYmdCalendarDate,
} from "./referenceTimePolicy";

describe("Reference time policy", () => {
  test("Accepts deterministic date-only and millisecond inputs", () => {
    expect(assertReferenceDate("2026-08-13")).toBe("2026-08-13");
    expect(assertReferenceNow(1_765_497_600_000)).toBe(1_765_497_600_000);
  });

  test("Rejects malformed, rolled-over, and non-finite inputs", () => {
    for (const referenceDate of ["2026-8-13", "2026-02-29", "2026-13-01", "not-a-date"]) {
      expect(() => assertReferenceDate(referenceDate)).toThrow(
        "A valid reference date is required"
      );
    }
    for (const referenceNow of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
      expect(() => assertReferenceNow(referenceNow)).toThrow("A valid reference time is required");
    }
  });
});

describe("Named calendar dates", () => {
  test("Parses day-first and month-first abbreviated or full month names", () => {
    expect(parseNamedCalendarDate("12-Jun-2031")).toEqual({ date: "2031-06-12", matched: true });
    expect(parseNamedCalendarDate("12 June 2031")).toEqual({ date: "2031-06-12", matched: true });
    expect(parseNamedCalendarDate("June 12, 2031")).toEqual({ date: "2031-06-12", matched: true });
    expect(parseNamedCalendarDate("29-February-2028")).toEqual({
      date: "2028-02-29",
      matched: true,
    });
  });

  test("Accepts horizontal whitespace between named date fields and single-space time suffixes", () => {
    for (const [value, expected] of [
      ["28\u00A0February 2031", "2031-02-28"],
      ["February\u202F28, 2031", "2031-02-28"],
      ["28\tFebruary 2031", "2031-02-28"],
      ["28\u1680February\u20032031", "2031-02-28"],
      ["February\u205F28,\u30002031", "2031-02-28"],
      ["28\u00A0February 2031 10:30Z", "2031-02-28"],
      ["February\u202F28, 2031 10:30Z", "2031-02-28"],
      ["28\tFebruary 2031 10:30Z", "2031-02-28"],
    ]) {
      expect(parseNamedCalendarDate(value)).toEqual({ date: expected, matched: true });
    }
  });

  test("Uses the two-digit year century policy and rejects malformed years", () => {
    expect(parseNamedCalendarDate("12-Jun-67")).toEqual({ date: "1967-06-12", matched: true });
    expect(parseNamedCalendarDate("June 12, 49")).toEqual({ date: "2049-06-12", matched: true });
    expect(parseNamedCalendarDate("12-Jun-50")).toEqual({ date: "1950-06-12", matched: true });
    expect(parseNamedCalendarDate("12-Jun-203")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("June 12, 203")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("12-Jun-2")).toEqual({ date: null, matched: true });
  });

  test("Rejects impossible named dates and leaves other shapes unmatched", () => {
    expect(parseNamedCalendarDate("31-February-2031")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("February 31, 2031")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("05-Foo-2031")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("2031-06-12")).toEqual({ date: null, matched: false });
  });

  test("Accepts valid time suffixes and rejects garbage or impossible suffixes as matched", () => {
    expect(parseNamedCalendarDate("15 Mar 2028 00:00")).toEqual({
      date: "2028-03-15",
      matched: true,
    });
    expect(parseNamedCalendarDate("15 March 2028 10:30:00")).toEqual({
      date: "2028-03-15",
      matched: true,
    });
    expect(parseNamedCalendarDate("June 12, 2031 10:30")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
    for (const value of [
      "31 Feb 2031 00:00",
      "15 Mar 2028 garbage",
      "15 Mar 2028 25:00",
      "15 Mar 2028 10:60",
    ]) {
      expect(parseNamedCalendarDate(value)).toEqual({ date: null, matched: true });
    }
  });
});

describe("Strict calendar date shapes", () => {
  test("Reads ISO dates and valid ISO timestamps", () => {
    expect(parseIsoCalendarDate("2031-02-28")).toEqual({ date: "2031-02-28", matched: true });
    expect(parseIsoCalendarDate("2031-02-28T10:30:00.000Z")).toEqual({
      date: "2031-02-28",
      matched: true,
    });
    expect(parseIsoCalendarDate("2031-06-12 23:59:59+05:30")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
    expect(parseIsoCalendarDate("2031-06-12T00:00")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
    expect(parseIsoCalendarDate("2031-06-12T10:30:00+14:00")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
  });

  test("Reads one to nine fractional second digits with a single date-time delimiter", () => {
    for (const value of [
      "2031-02-28T10:30:00.1Z",
      "2031-02-28T10:30:00.1234Z",
      "2031-02-28T10:30:00.123456Z",
      "2031-02-28T10:30:00.123456789Z",
    ]) {
      expect(parseIsoCalendarDate(value)).toEqual({ date: "2031-02-28", matched: true });
    }
    expect(parseIsoCalendarDate("2031-02-28 10:30Z")).toEqual({
      date: "2031-02-28",
      matched: true,
    });
  });

  test("Rejects repeated or mixed date-time delimiters in ISO and shared date shapes", () => {
    for (const value of [
      "2031-02-28TT10:30Z",
      "2031-02-28\u00A0T10:30Z",
      "2031-02-28  10:30Z",
      "2031-02-28\t10:30Z",
      "2031-02-28\u2003T10:30Z",
    ]) {
      expect(parseIsoCalendarDate(value)).toEqual({ date: null, matched: true });
      expect(parseNumericYmdCalendarDate(value)).toEqual({ date: null, matched: true });
    }
    expect(parseIsoCalendarDate("2031-02-28\r\n10:30Z")).toEqual({
      date: null,
      matched: false,
    });
    expect(parseNamedCalendarDate("15 Mar 2028  00:00")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("15 Mar 2028\t00:00")).toEqual({ date: null, matched: true });
    expect(parseNamedCalendarDate("28\u00A0February 2031\u00A0T10:30Z")).toEqual({
      date: null,
      matched: true,
    });
    expect(parseNamedCalendarDate("28 February 2031TT10:30Z")).toEqual({
      date: null,
      matched: true,
    });
    expect(parseNamedCalendarDate("28\nFebruary 2031")).toEqual({ date: null, matched: false });
  });

  test("Rejects malformed ISO suffixes, extra digits, bad times and impossible days", () => {
    for (const value of [
      "2031-02-28Tgarbage",
      "2031-02-285",
      "2031-01-04 Typo",
      "2031-02-31",
      "2031-02-29",
      "2031-06-12T24:00",
      "2031-06-12T10:60",
      "2031-06-12T10:30:60",
      "2031-06-12T10:30:00.Z",
      "2031-06-12T10:30:00.1234567890Z",
      "2031-06-12T10:30:00+24:00",
      "2031-06-12T10:30:00+14:30",
      "2031-06-12T10:30:00+15:00",
      "2031-06-12T10:30:00+05:60",
      "2031-06-12T10",
    ]) {
      expect(parseIsoCalendarDate(value)).toEqual({ date: null, matched: true });
    }
  });

  test("Reads numeric YMD dates with optional valid time suffixes", () => {
    expect(parseNumericYmdCalendarDate("2031-6-12")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
    expect(parseNumericYmdCalendarDate("2031/02/28 10:30")).toEqual({
      date: "2031-02-28",
      matched: true,
    });
    expect(parseNumericYmdCalendarDate("2031.2.28")).toEqual({
      date: "2031-02-28",
      matched: true,
    });
    for (const value of ["2031/02/31", "2031-02-28Tgarbage", "2031-02-285"]) {
      expect(parseNumericYmdCalendarDate(value)).toEqual({ date: null, matched: true });
    }
    expect(parseNumericYmdCalendarDate("12/06/2031")).toEqual({ date: null, matched: false });
  });

  test("Reads numeric DMY dates with 2-digit 20xx and 4-digit years only", () => {
    expect(parseNumericDmyCalendarDate("12/06/2031")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
    expect(parseNumericDmyCalendarDate("12/06/67")).toEqual({ date: "2067-06-12", matched: true });
    expect(parseNumericDmyCalendarDate("05-01-31")).toEqual({ date: "2031-01-05", matched: true });
    expect(parseNumericDmyCalendarDate("29/02/2028")).toEqual({
      date: "2028-02-29",
      matched: true,
    });
    expect(parseNumericDmyCalendarDate("12-06-2031 00:00")).toEqual({
      date: "2031-06-12",
      matched: true,
    });
    for (const value of [
      "12/06/203",
      "12/06/2",
      "12/06/20311",
      "31/02/2031",
      "12/06/2031Tgarbage",
    ]) {
      expect(parseNumericDmyCalendarDate(value)).toEqual({ date: null, matched: true });
    }
  });

  test("Gives the same strict results in every supported time zone", () => {
    const previousTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        expect(parseIsoCalendarDate("2031-02-28Tgarbage")).toEqual({
          date: null,
          matched: true,
        });
        expect(parseIsoCalendarDate("2031-02-285")).toEqual({ date: null, matched: true });
        expect(parseIsoCalendarDate("2031-02-28T10:30:00.000Z")).toEqual({
          date: "2031-02-28",
          matched: true,
        });
        for (const value of [
          "2031-02-28TT10:30Z",
          "2031-02-28\u00A0T10:30Z",
          "2031-02-28  10:30Z",
          "2031-02-28\t10:30Z",
          "2031-02-28\u2003T10:30Z",
          "2031-02-28T10:30:00.Z",
          "2031-02-28T10:30:00.1234567890Z",
        ]) {
          expect(parseIsoCalendarDate(value)).toEqual({ date: null, matched: true });
        }
        expect(parseIsoCalendarDate("2031-02-28\r\n10:30Z")).toEqual({
          date: null,
          matched: false,
        });
        for (const [value, expected] of [
          ["28\u00A0February 2031", "2031-02-28"],
          ["February\u202F28, 2031", "2031-02-28"],
          ["28\tFebruary 2031", "2031-02-28"],
          ["28\u00A0February 2031 10:30Z", "2031-02-28"],
          ["February\u202F28, 2031 10:30Z", "2031-02-28"],
          ["28\tFebruary 2031 10:30Z", "2031-02-28"],
        ]) {
          expect(parseNamedCalendarDate(value)).toEqual({ date: expected, matched: true });
        }
        expect(parseIsoCalendarDate("2031-02-28\u2003T10:30Z")).toEqual({
          date: null,
          matched: true,
        });
        for (const value of ["28\u00A0February 2031\u00A0T10:30Z", "28 February 2031TT10:30Z"]) {
          expect(parseNamedCalendarDate(value)).toEqual({ date: null, matched: true });
        }
        expect(parseNamedCalendarDate("28\nFebruary 2031")).toEqual({
          date: null,
          matched: false,
        });
        for (const value of [
          "2031-02-28T10:30:00.1Z",
          "2031-02-28T10:30:00.123456Z",
          "2031-02-28T10:30:00.123456789Z",
        ]) {
          expect(parseIsoCalendarDate(value)).toEqual({ date: "2031-02-28", matched: true });
        }
        expect(parseNumericYmdCalendarDate("2031/02/31")).toEqual({
          date: null,
          matched: true,
        });
        expect(parseNumericYmdCalendarDate("2031-6-12")).toEqual({
          date: "2031-06-12",
          matched: true,
        });
        expect(parseNumericDmyCalendarDate("12/06/203")).toEqual({
          date: null,
          matched: true,
        });
        expect(parseNamedCalendarDate("31 Feb 2031 00:00")).toEqual({
          date: null,
          matched: true,
        });
        expect(parseNamedCalendarDate("15 Mar 2028 00:00")).toEqual({
          date: "2028-03-15",
          matched: true,
        });
      }
    } finally {
      process.env.TZ = previousTimeZone ?? "UTC";
    }
  });
});
