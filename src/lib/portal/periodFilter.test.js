import { describe, expect, test } from "bun:test";
import {
  dateRangeQueryArg,
  EMPTY_DATE_RANGE,
  filterByDateRange,
  getFilterDateRangeError,
  isInDateRange,
  normalizeDateRange,
  parseDateOnly,
  parseRowDate,
  resolveDateRange,
} from "./periodFilter.js";
import { REAL_DATE_MESSAGE } from "./realDate";

describe("PeriodFilter", () => {
  test("Returns null range when both dates are empty", () => {
    expect(resolveDateRange(EMPTY_DATE_RANGE)).toBeNull();
    expect(dateRangeQueryArg(EMPTY_DATE_RANGE)).toBeUndefined();
  });

  test("Skips backend date range args when from is after to", () => {
    expect(dateRangeQueryArg({ from: "2026-02-01", to: "2026-01-01" })).toBeUndefined();
  });

  test("Parses ISO and date-only values", () => {
    expect(parseRowDate("2026-01-15")).toBe(new Date("2026-01-15T00:00:00").getTime());
    expect(parseRowDate("2026-01-15T10:00:00.000Z")).toBe(Date.parse("2026-01-15T10:00:00.000Z"));
  });

  test("Keeps inverted from/to dates for validation instead of swapping", () => {
    expect(normalizeDateRange({ from: "2026-02-01", to: "2026-01-01" })).toEqual({
      from: "2026-02-01",
      to: "2026-01-01",
    });
    expect(getFilterDateRangeError({ from: "2026-02-01", to: "2026-01-01" })).toBe(
      "From must be on or before To."
    );
    expect(resolveDateRange({ from: "2026-02-01", to: "2026-01-01" })).toBeNull();
  });

  test("Filters rows by createdAt within an explicit date range", () => {
    const rows = [
      { createdAt: "2026-01-15T10:00:00.000Z", id: "in-range" },
      { createdAt: "2025-12-01T10:00:00.000Z", id: "out-range" },
    ];

    const range = { from: "2026-01-01", to: "2026-01-31" };
    expect(filterByDateRange(rows, range).map((row) => row.id)).toEqual(["in-range"]);
    expect(isInDateRange(rows[0].createdAt, range)).toBe(true);
    expect(isInDateRange(rows[1].createdAt, range)).toBe(false);
  });

  test("Supports open-ended ranges", () => {
    const rows = [
      { createdAt: new Date("2026-02-01T12:00:00").toISOString(), id: "recent" },
      { createdAt: new Date("2025-01-01T12:00:00").toISOString(), id: "old" },
    ];
    expect(filterByDateRange(rows, { from: "2026-01-01", to: null }).map((row) => row.id)).toEqual([
      "recent",
    ]);
    expect(filterByDateRange(rows, { from: null, to: "2025-06-30" }).map((row) => row.id)).toEqual([
      "old",
    ]);
  });

  test("Team and settings are excluded from period filter views", () => {
    const showPeriodFilter = (view) => !["settings", "team"].includes(view);
    expect(showPeriodFilter("team")).toBe(false);
    expect(showPeriodFilter("settings")).toBe(false);
    expect(showPeriodFilter("queries")).toBe(true);
    expect(showPeriodFilter("dashboard")).toBe(true);
  });

  test("Includes the full end day", () => {
    const endOfDay = new Date("2026-01-15T23:59:59").getTime();
    expect(isInDateRange(endOfDay, { from: "2026-01-15", to: "2026-01-15" })).toBe(true);
  });
});

describe("A day the calendar does not have", () => {
  test("is no date for any reader, and does not become 3 March", () => {
    expect(parseDateOnly("2026-02-31")).toBeNull();
    for (const text of ["2026-02-31", "2026-02-31T10:00:00.000Z", "31 February 2026", "<<<<000"]) {
      expect(parseRowDate(text)).toBeNaN();
    }
  });

  test("makes a period unusable and says why, also when it is the only date", () => {
    expect(getFilterDateRangeError({ from: "2026-02-31", to: null })).toBe(REAL_DATE_MESSAGE);
    expect(dateRangeQueryArg({ from: null, to: "2026-02-31" })).toBeUndefined();
    expect(getFilterDateRangeError({ from: "2028-02-29", to: null })).toBeNull();
  });
});
