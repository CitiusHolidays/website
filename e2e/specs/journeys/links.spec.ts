import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import {
  expectLinkOpened,
  expectRecordOpen,
  expectRecordPageOpen,
  hasRecordPages,
  openPage,
  recordDrawer,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

const pagesOf = (role: (typeof E2E_ROLE_PROFILE_KEYS)[number]) =>
  workspaceOf(role).areas.flatMap(({ pages }) => pages);

function workspaceLinks(container: Locator) {
  return container.locator('a[href^="/portal"]').filter({ visible: true });
}

/**
 * Presses each different link and goes Back after each, as a person working down the page would.
 * A record page's link to its own list goes Back by itself, so the sidebar journey's Back covers it.
 */
async function pressEveryLink(page: Page, container: Locator, pages: readonly WorkspacePage[]) {
  await expect(workspaceLinks(container).first()).toBeVisible();
  const start = page.url();
  const hrefs = new Set(
    await workspaceLinks(container).evaluateAll((links) =>
      links.map((link) => link.getAttribute("href") ?? "")
    )
  );
  for (const href of [...hrefs].filter((candidate) => !hasRecordPages(candidate))) {
    await test.step(`${href.replace(/[a-z0-9]{32}/g, "…")} opens`, async () => {
      await container.locator(`a[href="${href}"]`).filter({ visible: true }).first().click();
      await expectLinkOpened(page, href, pages);
      await page.goBack();
      await expect(page).toHaveURL(start);
    });
  }
}

for (const role of E2E_ROLE_PROFILE_KEYS) {
  test(`${role}: every figure and link on Home opens what it names`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const pages = pagesOf(role);
    await openPage(page, pages.find(({ href }) => href === "/portal") ?? pages[0]);
    await pressEveryLink(page, workspaceMain(page), pages);
  });
}

/** Lists whose record names another record, by a role that works from it. */
const LINKED_RECORDS = [
  { href: "/portal/proposals", record: /^Open P-0001/, role: "admin" },
  { href: "/portal/approvals", record: /^Open APR-/, role: "admin" },
  { href: "/portal/queries", record: /^Open Q-0001/, role: "contracting" },
  { href: "/portal/travellers", record: /^Open Journey/, role: "operations" },
  { href: "/portal/visa", record: /^Open Journey/, role: "operations" },
  { href: "/portal/tickets", record: /^Open Journey/, role: "ticketing" },
  { href: "/portal/seat-allocation", record: /^Open seat 12A/, role: "ticketing" },
  { href: "/portal/tour-managers", record: /^Open Journey/, role: "leave-head" },
  { href: "/portal/job-cards", record: /^Open JC\/ES\//, role: "leave-head" },
] as const;

for (const { href, record, role } of LINKED_RECORDS) {
  test(`${role}: the links on a record of ${href} open what they name`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const pages = pagesOf(role);
    await openPage(page, pages.find((candidate) => candidate.href === href) ?? pages[0]);
    const main = workspaceMain(page);
    await main
      .getByRole(hasRecordPages(href) ? "link" : "button", { name: record })
      .filter({ visible: true })
      .first()
      .click({ position: { x: 3, y: 3 } });
    if (hasRecordPages(href)) {
      await expectRecordPageOpen(page, href);
      await pressEveryLink(page, main, pages);
    } else {
      await expectRecordOpen(page);
      await pressEveryLink(page, recordDrawer(page), pages);
    }
  });
}
