import { describe, expect, test } from "bun:test";
import {
  getBarLabel,
  getCompactRoleLabel,
  getMobileQuickNavigation,
} from "./portalNavPresentation";

describe("Portal navigation presentation", () => {
  test("Keeps the primary role visible when a user has multiple roles", () => {
    expect(getCompactRoleLabel([])).toBe("Staff");
    expect(getCompactRoleLabel(["Sales"])).toBe("Sales");
    expect(getCompactRoleLabel(["Sales", "Ticketing", "Operations"])).toBe("Sales +2");
  });

  test("Prioritizes accessible common destinations for the phone bottom bar", () => {
    expect(
      getMobileQuickNavigation([
        {
          items: [
            { href: "/portal/job-cards", label: "Job Cards" },
            { href: "/portal/travellers", label: "Traveller Master" },
          ],
        },
        {
          items: [
            { href: "/portal", label: "Dashboard" },
            { href: "/portal/queries", label: "All Sales Queries" },
          ],
        },
      ])
    ).toEqual([
      { href: "/portal", label: "Dashboard" },
      { href: "/portal/queries", label: "All Sales Queries" },
      { href: "/portal/job-cards", label: "Job Cards" },
      { href: "/portal/travellers", label: "Traveller Master" },
    ]);
  });

  test("Shortens only the page names that do not fit a fifth of a phone", () => {
    expect(getBarLabel({ href: "/portal/queries", label: "All Sales Queries" })).toBe("Queries");
    expect(getBarLabel({ href: "/portal/finance", label: "Finance" })).toBe("Finance");
  });
});
