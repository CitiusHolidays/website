import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import {
  expectLinkOpened,
  hasRecordPages,
  openedPart,
  openPage,
  openRow,
  recordCodesIn,
  recordDrawer,
  recordRows,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

const withoutIds = (href: string) => href.replace(/[a-z0-9]{32}/g, "…");

function workspaceLinks(container: Locator) {
  return container.locator('a[href^="/portal"]').filter({ visible: true });
}

/**
 * Closes a form that a link opened. Left open, it shows again over its page the next time a plain link
 * leads there.
 */
async function closeForm(page: Page) {
  const form = page.getByTestId("portal-entity-modal").filter({ visible: true });
  if (await form.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  }
}

/**
 * Presses each different link and goes Back after each, as a person working down the page would.
 * A record page's link to its own list goes Back by itself, so the sidebar journey's Back covers it.
 */
async function pressEveryLink(page: Page, container: Locator, pages: readonly WorkspacePage[]) {
  await expect(workspaceLinks(container).first()).toBeVisible();
  const start = page.url();
  const links = new Map(
    await workspaceLinks(container).evaluateAll((found: HTMLElement[]) =>
      found.map((link) => [link.getAttribute("href") ?? "", link.innerText] as const)
    )
  );
  for (const [href, words] of [...links].filter(([candidate]) => !hasRecordPages(candidate))) {
    await test.step(`${withoutIds(href)} opens`, async () => {
      await container.locator(`a[href="${href}"]`).filter({ visible: true }).first().click();
      await expectLinkOpened(page, href, pages);
      // A link that names a record by its code must show that record.
      for (const code of recordCodesIn(words)) {
        await expect(openedPart(page)).toContainText(code, { useInnerText: true });
      }
      await closeForm(page);
      await page.goBack();
      await expect(page).toHaveURL(start);
    });
  }
  return [...links.keys()].map(withoutIds);
}

for (const role of E2E_ROLE_PROFILE_KEYS) {
  test(`${role}: every figure and link on Home opens what it names`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const { pages } = workspaceOf(role);
    await openPage(page, pages.find(({ href }) => href === "/portal") ?? pages[0]);
    await pressEveryLink(page, workspaceMain(page), pages);
  });
}

const JOB_CARD = "/portal/job-cards/…";
const QUERY = "/portal/queries?open=query&id=…";
/** What a Job Card sends its readers to, each narrowed to that Job Card. */
const jobCardLists = (...lists: readonly string[]) =>
  lists.map((list) => `/portal/${list}${list.includes("?") ? "&" : "?"}jc=…`);

/**
 * Lists whose record names another record, by a role that works from it: the row of the made-up
 * order, and every address its record must lead to.
 */
const LINKED_RECORDS = [
  { href: "/portal/proposals", reaches: [QUERY], role: "admin", row: "Open P-0001" },
  {
    href: "/portal/approvals",
    reaches: ["/portal/expenses?open=expense&id=…"],
    role: "admin",
    row: "Open APR-0001",
  },
  { href: "/portal/queries", reaches: [JOB_CARD], role: "contracting", row: "Open Q-0001" },
  {
    href: "/portal/travellers",
    reaches: [JOB_CARD],
    role: "operations",
    row: "Open Journey Traveller",
  },
  { href: "/portal/visa", reaches: [JOB_CARD], role: "operations", row: "Open Journey Traveller" },
  {
    href: "/portal/tickets",
    reaches: [JOB_CARD],
    role: "ticketing",
    row: "Open Journey Traveller, JOURNEY-TICKET",
  },
  { href: "/portal/seat-allocation", reaches: [JOB_CARD], role: "ticketing", row: "Open seat 12A" },
  {
    href: "/portal/tour-managers",
    reaches: [JOB_CARD],
    role: "leave-head",
    row: "Open Journey Tour Manager",
  },
  {
    href: "/portal/job-cards",
    reaches: jobCardLists("passport", "visa", "tickets", "finance"),
    role: "leave-head",
    row: "Open JC/ES/001/",
  },
] as const;

for (const { href, reaches, role, row } of LINKED_RECORDS) {
  test(`${role}: the links on a record of ${href} open what they name`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const { pages } = workspaceOf(role);
    await openPage(page, pages.find((candidate) => candidate.href === href) ?? pages[0]);
    await openRow(
      page,
      href,
      recordRows(page)
        .and(page.locator(`[aria-label^="${row}"]`))
        .first()
    );
    const record = hasRecordPages(href) ? workspaceMain(page) : recordDrawer(page);
    const pressed = await pressEveryLink(page, record, pages);
    expect(pressed, "where its links lead").toEqual(expect.arrayContaining([...reaches]));
  });
}

/** The sidebar's list of coming departures and unpaid invoices, for roles that work from either. */
for (const role of ["admin", "finance", "operations"] as const) {
  test(`${role}: every row of Due soon opens what it names`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const { pages } = workspaceOf(role);
    await openPage(page, pages[0]);
    const sidebar = page.getByRole("complementary", { name: "Sidebar" });
    const toggle = sidebar.getByRole("button", { name: /^Due soon/ });
    if ((await toggle.getAttribute("aria-expanded")) === "false") {
      await toggle.click();
    }
    const rows = sidebar.locator(`#${await toggle.getAttribute("aria-controls")}`);
    await expect(rows.getByRole("link").first()).toBeVisible();
    for (const row of await rows.getByRole("link").all()) {
      const [client = "", what = ""] = (await row.innerText()).split("\n");
      await test.step(`${client}, ${what}`, async () => {
        const href = (await row.getAttribute("href")) ?? "";
        expect(href).toMatch(
          what.startsWith("Invoice") ? /open=invoice/ : /job-cards\/|open=query/
        );
        await row.click();
        await expectLinkOpened(page, href, pages);
        await expect(openedPart(page)).toContainText(client, { useInnerText: true });
        await page.goBack();
      });
    }
  });
}
