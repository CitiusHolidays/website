import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { getAccessibleNavGroups, getPermissionsForRoles } from "../../src/lib/portal/permissions";
import { getPortalNavAreas, usesPlainSidebar } from "../../src/lib/portal/portalNavAreas";
import { PORTAL_ROUTES } from "../../src/lib/portal/portalRouteManifest";
import { type E2eRoleProfileKey, loadE2eStaffProfiles } from "../fixtures/staffProfiles";

export interface WorkspacePage {
  heading: RegExp | string;
  href: string;
  label: string;
}

/** Who manages the photo booth is a grant of its own, which the seed gives to Directors alone. */
const BOOTH = { canManageAssignments: false, canParticipateWhenClosed: false };

const GREETING = /^Good (?:morning|afternoon|evening)/;
const ERROR_TEXT =
  /could not be (?:loaded|found)|do not have access|something went wrong|try again|server error/i;

function headingOf({ label, page }: { label: string; page: string }) {
  if (page === "dashboard") {
    return GREETING;
  }
  // A page every employee reaches is not in the manifest, and is headed by its menu label.
  return Object.entries(PORTAL_ROUTES).find(([view]) => view === page)?.[1].title ?? label;
}

/** The sidebar a role must have: its areas in order, and the pages of each. */
export function workspaceOf(role: E2eRoleProfileKey) {
  const roles = loadE2eStaffProfiles().find(({ key }) => key === role)?.roles ?? [];
  const access = { allowed: true, permissions: getPermissionsForRoles(roles), roles };
  const groups = getAccessibleNavGroups(access, { ...BOOTH, canManage: role === "admin" });
  const areas = getPortalNavAreas(groups).map((area) => ({
    label: area.label,
    pages: groups
      .filter(({ label }) => label === area.id)
      .flatMap(({ items }) => items)
      .map(
        (item): WorkspacePage => ({
          heading: headingOf(item),
          href: item.href,
          label: item.label,
        })
      ),
  }));
  return { areas, plain: usesPlainSidebar(groups) };
}

/**
 * Next keeps the page a person just left in the document, hidden, so every check here looks only at
 * what is on screen.
 */
const onScreen = { visible: true };

export function workspaceMain(page: Page) {
  return page.locator("#portal-main");
}

export function recordDrawer(page: Page) {
  return page.getByTestId("portal-record-drawer").filter(onScreen);
}

/** Nothing on screen is still loading, and nothing says that it failed. */
export async function expectLoadedWithoutError(part: Locator) {
  const busy = part.locator('[aria-busy="true"]').filter(onScreen);
  await expect(async () => {
    // The photo booth draws its previews only once they are on screen, so a busy part is scrolled to.
    await busy.evaluateAll(([first]) => first?.scrollIntoView({ block: "center" }));
    await expect(busy).toHaveCount(0, { timeout: 1000 });
  }).toPass({ intervals: [50], timeout: 15_000 });
  await expect(part).not.toContainText(ERROR_TEXT, { useInnerText: true });
}

/** The page is open at its own address, under its own heading, loaded and without an error. */
export async function expectPageOpen(page: Page, { heading, href }: WorkspacePage) {
  await expect(page).toHaveURL((url) => url.pathname === href);
  const main = workspaceMain(page);
  await expect(
    main.getByRole("heading", { exact: true, level: 2, name: heading }).filter(onScreen).first()
  ).toBeVisible();
  await expectLoadedWithoutError(main);
}

/** Opens a page by its address, for a journey that does not start at the sidebar. */
export async function openPage(page: Page, target: WorkspacePage) {
  await page.goto(target.href);
  await expectPageOpen(page, target);
}

/** Lists whose records open on a page of their own instead of the drawer. */
const RECORD_PAGES = ["/portal/destination-pages", "/portal/job-cards"];

export const hasRecordPages = (href: string) => RECORD_PAGES.includes(href);

/** A record's own page is open below its list's address, loaded and without an error. */
export async function expectRecordPageOpen(page: Page, listHref: string) {
  await expect(page).toHaveURL((url) => url.pathname.startsWith(`${listHref}/`));
  const main = workspaceMain(page);
  await expect(main.getByRole("heading").filter(onScreen).first()).toBeVisible();
  await expectLoadedWithoutError(main);
}

/** A record's drawer is open, loaded and without an error. */
export async function expectRecordOpen(page: Page) {
  const drawer = recordDrawer(page);
  await expect(drawer.getByRole("heading").first()).toBeVisible();
  await expectLoadedWithoutError(drawer);
}

/**
 * A link has opened what its address names: the page under its heading and, when the address names a
 * record, that record.
 */
export async function expectLinkOpened(page: Page, href: string, pages: readonly WorkspacePage[]) {
  const { pathname, searchParams } = new URL(href, "http://localhost");
  const list = RECORD_PAGES.find((candidate) => pathname.startsWith(`${candidate}/`));
  if (list) {
    await expectRecordPageOpen(page, list);
    return;
  }
  const target = pages.find((candidate) => candidate.href === pathname);
  if (!target) {
    throw new Error(`${href} is not a page this role can open`);
  }
  await expectPageOpen(page, target);
  if (searchParams.has("open")) {
    await expectRecordOpen(page);
  }
}
