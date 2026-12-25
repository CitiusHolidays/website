import type { Page } from "@playwright/test";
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

/** The page is open at its own address, under its own heading, loaded and without an error. */
export async function expectPageOpen(page: Page, { heading, href }: WorkspacePage) {
  await expect(page).toHaveURL((url) => url.pathname === href);
  const main = page.locator("#portal-main");
  await expect(
    main.getByRole("heading", { exact: true, level: 2, name: heading }).first()
  ).toBeVisible();
  // The photo booth draws its previews only once they are on screen, so a busy part is scrolled to.
  const busy = main.locator('[aria-busy="true"]').last();
  await expect(async () => {
    if (await busy.isVisible()) {
      await busy.scrollIntoViewIfNeeded({ timeout: 1000 });
    }
    await expect(busy).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
  await expect(main).not.toContainText(ERROR_TEXT);
}
