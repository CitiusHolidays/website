export interface PortalNavItem {
  href: string;
  label: string;
  shortcutKey?: string;
}

export interface PortalNavGroup {
  items: PortalNavItem[];
  label: string;
}

/** One entry in the sidebar's icon rail: a PORTAL_NAV_GROUPS group under its short name. */
export interface PortalNavArea extends PortalNavGroup {
  /** The group's label in PORTAL_NAV_GROUPS. */
  id: string;
}

/** Rail order, and the short name of each PORTAL_NAV_GROUPS group. */
const PORTAL_NAV_AREAS = [
  { group: "Overview", name: "Home" },
  { group: "Enquiries", name: "Enquiries" },
  { group: "Proposals", name: "Proposals" },
  { group: "Job Cards", name: "Job Cards" },
  { group: "Ticketing", name: "Ticketing" },
  { group: "Operations", name: "Operations" },
  { group: "Finance", name: "Finance" },
  { group: "Me", name: "Me" },
  { group: "Administration", name: "Admin" },
] as const;

/** A person who can see this many pages or fewer gets one plain sidebar instead of rail and panel. */
const PLAIN_SIDEBAR_PAGE_LIMIT = 10;

/** The groups this person can see, in rail order. A group missing from the table keeps its own name. */
export function getPortalNavAreas(groups: readonly PortalNavGroup[]): PortalNavArea[] {
  const known = PORTAL_NAV_AREAS.flatMap(({ group: id, name }) => {
    const group = groups.find((candidate) => candidate.label === id);
    return group ? [{ id, items: group.items, label: name }] : [];
  });
  const knownIds = new Set<string>(PORTAL_NAV_AREAS.map((area) => area.group));
  const others = groups
    .filter((group) => !knownIds.has(group.label))
    .map((group) => ({ id: group.label, items: group.items, label: group.label }));
  return [...known, ...others];
}

export function usesPlainSidebar(groups: readonly PortalNavGroup[]): boolean {
  return groups.reduce((pages, group) => pages + group.items.length, 0) <= PLAIN_SIDEBAR_PAGE_LIMIT;
}

/** Pages of the Operations area that stand in the menu by themselves, apart from Trips. */
const OWN_OPERATIONS_PAGES = [
  "/portal/operations/people",
  "/portal/operations/hotels",
  "/portal/operations/managers",
];

/** The dashboard matches only itself; every other page also covers the records below it. */
export function isPortalNavItemActive(href: string, pathname: string | null): boolean {
  if (href === "/portal/operations" && OWN_OPERATIONS_PAGES.some((page) => page === pathname)) {
    return false;
  }
  return pathname === href || (href !== "/portal" && Boolean(pathname?.startsWith(`${href}/`)));
}

export function isPortalNavGroupActive(group: PortalNavGroup, pathname: string | null): boolean {
  return group.items.some((item) => isPortalNavItemActive(item.href, pathname));
}
