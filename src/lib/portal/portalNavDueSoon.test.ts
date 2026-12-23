import { describe, expect, test } from "bun:test";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "./constants";
import { dueDay, mayHaveDueSoon, shortInr } from "./portalNavDueSoon";

describe("Due soon wording", () => {
  test("Names the near days, then gives the date", () => {
    const today = "2026-12-29";
    expect(dueDay("2026-12-29", today)).toBe("Today");
    expect(dueDay("2026-12-30", today)).toBe("Tomorrow");
    expect(dueDay("2027-01-04", today)).toBe("Mon");
    expect(dueDay("2027-01-05", today)).toBe("5 Jan");
    expect(dueDay("2028-01-05", today)).toBe("5 Jan 2028");
    expect(dueDay("2026-12-28", today)).toBe("28 Dec");
    expect(dueDay("2025-11-02", today)).toBe("2 Nov 2025");
  });

  test("Shortens rupees to lakh and crore without rounding up into the next unit", () => {
    expect(shortInr(0)).toBe("INR 0");
    expect(shortInr(81_500)).toBe("INR 81,500");
    expect(shortInr(99_999.6)).toBe("INR 1 L");
    expect(shortInr(3_562_000)).toBe("INR 35.62 L");
    expect(shortInr(9_999_999)).toBe("INR 1 Cr");
    expect(shortInr(356_200_000)).toBe("INR 35.62 Cr");
  });
});

describe("Due soon sources", () => {
  test("Asks only for a person the server may show something to", () => {
    expect(mayHaveDueSoon({ permissions: ROLE_PERMISSIONS.HR })).toBe(false);
    expect(mayHaveDueSoon({})).toBe(false);
    for (const permission of [
      P.VIEW_JOB_CARDS,
      P.MANAGE_QUERIES,
      P.VIEW_CONTRACTING,
      P.VIEW_FINANCE,
    ]) {
      expect(mayHaveDueSoon({ permissions: [permission] })).toBe(true);
    }
  });
});
