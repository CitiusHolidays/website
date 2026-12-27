import { describe, expect, test } from "bun:test";
import {
  attachPassportExpiryUrgency,
  filterByPassportExpiryUrgency,
  formatPassportExpiryLabel,
  getPassportExpiryInfo,
  passportExpiryTone,
} from "./passportExpiry.js";

const TODAY = new Date("2026-06-01");

describe("PassportExpiry", () => {
  test("Unknown when expiry missing", () => {
    const info = getPassportExpiryInfo({ today: TODAY, travelDate: "2026-08-01" });
    expect(info.level).toBe("unknown");
    expect(formatPassportExpiryLabel(info)).toBe("—");
    expect(passportExpiryTone(info)).toBe("neutral");
  });

  test("Expired when date is before today", () => {
    const info = getPassportExpiryInfo({
      expiryDate: "2026-01-15",
      today: TODAY,
      travelDate: "2026-08-01",
    });
    expect(info.level).toBe("expired");
    expect(formatPassportExpiryLabel(info)).toContain("Expired");
  });

  test("Critical when fewer than six months validity beyond travel start", () => {
    const info = getPassportExpiryInfo({
      expiryDate: "2026-09-01",
      today: TODAY,
      travelDate: "2026-08-01",
    });
    expect(info.level).toBe("critical");
    expect(formatPassportExpiryLabel(info)).toContain("Cannot travel");
  });

  test("Warning when valid for travel but expiring within six months from today", () => {
    const info = getPassportExpiryInfo({
      expiryDate: "2026-10-01",
      today: TODAY,
      travelDate: "2026-02-01",
    });
    expect(info.level).toBe("warning");
    expect(formatPassportExpiryLabel(info)).toContain("Renew soon");
  });

  test("Ok when validity is comfortably beyond travel and today", () => {
    const info = getPassportExpiryInfo({
      expiryDate: "2028-06-01",
      today: TODAY,
      travelDate: "2026-08-01",
    });
    expect(info.level).toBe("ok");
    expect(passportExpiryTone(info)).toBe("green");
  });

  test("FilterByPassportExpiryUrgency returns matching rows", () => {
    const rows = attachPassportExpiryUrgency(
      [
        {
          id: "a",
          passportExpiryDate: "2026-09-01",
          travelStartDate: "2026-08-01",
        },
        {
          id: "b",
          passportExpiryDate: "2028-06-01",
          travelStartDate: "2026-08-01",
        },
      ],
      TODAY
    );
    expect(filterByPassportExpiryUrgency(rows, "critical").map((row) => row.id)).toEqual(["a"]);
    expect(filterByPassportExpiryUrgency(rows, "ok").map((row) => row.id)).toEqual(["b"]);
  });

  test("Rejects malformed stored expiry dates without rolling them over", () => {
    for (const expiryDate of ["2031-02-31", "2031-01-32", "2031-02-29", "2031-13-01"]) {
      const info = getPassportExpiryInfo({
        expiryDate,
        today: TODAY,
        travelDate: "2026-08-01",
      });
      expect(info).toEqual({ daysLeft: null, daysPast: null, level: "unknown" });
    }
  });

  test("Accepts a real leap day", () => {
    const info = getPassportExpiryInfo({
      expiryDate: "2028-02-29",
      today: TODAY,
      travelDate: "2026-08-01",
    });
    expect(info.level).toBe("ok");
  });

  test("Uses India's calendar day for the expiry badge and filter", () => {
    const beforeIndiaMidnight = new Date("2026-12-26T18:29:59.999Z");
    const atIndiaMidnight = new Date("2026-12-26T18:30:00.000Z");
    expect(
      getPassportExpiryInfo({ expiryDate: "2026-12-26", today: beforeIndiaMidnight }).level
    ).toBe("warning");
    const atMidnight = getPassportExpiryInfo({
      expiryDate: "2026-12-26",
      today: atIndiaMidnight,
    });
    expect(atMidnight).toMatchObject({ daysPast: 1, level: "expired" });

    const rows = attachPassportExpiryUrgency(
      [{ id: "expired-today", passportExpiryDate: "2026-12-26" }],
      atIndiaMidnight
    );
    expect(rows[0]._passportExpiryUrgency).toBe("expired");
    expect(filterByPassportExpiryUrgency(rows, "expired").map((row) => row.id)).toEqual([
      "expired-today",
    ]);
    expect(filterByPassportExpiryUrgency(rows, "warning")).toEqual([]);
  });
});
