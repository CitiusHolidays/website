import { describe, expect, test } from "bun:test";
import { PORTAL_NAV_GROUPS } from "./constants";
import {
  getPortalNavAreas,
  isPortalNavItemActive,
  type PortalNavGroup,
  usesPlainSidebar,
} from "./portalNavAreas";

const pages = (count: number): PortalNavGroup[] => [
  { items: [{ href: "/portal", label: "Dashboard" }], label: "Overview" },
  {
    items: Array.from({ length: count - 1 }, (_, index) => ({
      href: `/portal/page-${index}`,
      label: `Page ${index}`,
    })),
    label: "Me",
  },
];

describe("Portal navigation areas", () => {
  test("Every navigation group has a short name, in rail order, with all its pages", () => {
    const areas = getPortalNavAreas(PORTAL_NAV_GROUPS);
    expect(areas.map((area) => area.label)).toEqual([
      "Home",
      "Enquiries",
      "Proposals",
      "Job Cards",
      "Ticketing",
      "Operations",
      "Finance",
      "Me",
      "Admin",
    ]);
    expect(areas.flatMap((area) => area.items)).toHaveLength(
      PORTAL_NAV_GROUPS.flatMap((group) => group.items).length
    );
  });

  test("A group missing from the table still shows, under its own name", () => {
    const areas = getPortalNavAreas([{ items: [{ href: "/portal/x", label: "X" }], label: "New" }]);
    expect(areas).toEqual([
      { id: "New", items: [{ href: "/portal/x", label: "X" }], label: "New" },
    ]);
  });

  test("Ten pages use the plain sidebar and eleven use the rail", () => {
    expect(usesPlainSidebar(pages(10))).toBe(true);
    expect(usesPlainSidebar(pages(11))).toBe(false);
  });

  test("A page covers the records below it, and the dashboard covers only itself", () => {
    expect(isPortalNavItemActive("/portal/job-cards", "/portal/job-cards/abc")).toBe(true);
    expect(isPortalNavItemActive("/portal/job-cards", "/portal/job-cards-archive")).toBe(false);
    expect(isPortalNavItemActive("/portal", "/portal")).toBe(true);
    expect(isPortalNavItemActive("/portal", "/portal/queries")).toBe(false);
    expect(isPortalNavItemActive("/portal/queries", null)).toBe(false);
  });
});
