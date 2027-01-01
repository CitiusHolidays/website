import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import { type FoundLink, followLink, linksOf, withoutIds } from "../../helpers/links";
import {
  expectLinkOpened,
  expectPageOpen,
  hasRecordPages,
  openedPart,
  openPage,
  openRow,
  recordDrawer,
  recordRowNamed,
  recordRows,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/** Home's list of the five newest changes. Whoever works beside this journey moves it along. */
const NEWEST_CHANGES = "What has changed";

/**
 * Presses each different link and goes Back after each, as a person working down the page would. A form
 * that a link opened is left open, so one that comes back over a later link's page fails here. The
 * links found first must all stay, except in the newest changes: there it presses what stands there by
 * then, until each was pressed.
 */
async function pressEveryLink(page: Page, container: Locator, pages: readonly WorkspacePage[]) {
  await expect(
    container.locator('a[href^="/portal"]').filter({ visible: true }).first()
  ).toBeVisible();
  const start = page.url();
  const links = (await linksOf(container)).filter(({ href }) => href.startsWith("/portal"));
  const pressed = new Set<string>();
  const press = (part: Locator, link: FoundLink) =>
    test.step(`${withoutIds(link.href)} opens`, async () => {
      await followLink(part, link, pages);
      await page.goBack();
      await expect(page).toHaveURL(start);
      pressed.add(link.href);
    });
  for (const link of links.filter(({ section }) => section !== NEWEST_CHANGES)) {
    await press(container, link);
  }
  if (links.some(({ section }) => section === NEWEST_CHANGES)) {
    const changes = container.getByRole("region", { name: NEWEST_CHANGES });
    const nextChange = async () => {
      await expect(changes.getByRole("link").first()).toBeVisible();
      return (await linksOf(changes)).find(({ href }) => !pressed.has(href));
    };
    for (let link = await nextChange(); link; link = await nextChange()) {
      await press(changes, link);
    }
  }
  return [...pressed].map(withoutIds);
}

for (const role of E2E_ROLE_PROFILE_KEYS) {
  test(`${role}: every figure and link on Home opens what it names`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const { pages } = workspaceOf(role);
    await openPage(page, pages.find(({ href }) => href === "/portal") ?? pages[0]);
    await pressEveryLink(page, workspaceMain(page), pages);
  });
}

test("admin: a form left open does not come back, and its own link opens it again", async ({
  openAs,
}) => {
  const page = await openAs("admin", { saveData: true });
  const main = workspaceMain(page);
  const form = page.getByTestId("portal-entity-modal").filter({ visible: true });
  const list = "/portal/accounts/job-cards";
  await page.goto("/portal");
  await main.getByRole("link", { name: /needs Job Card creation/ }).click();
  await expect(form).toBeVisible();
  await page.goBack();
  await main.getByRole("link", { name: /Job Cards Pending/i }).click();
  await expect(page).toHaveURL((url) => url.pathname === list && !url.searchParams.has("open"));
  await expect(main.getByText("Journey Outfitters").filter({ visible: true })).toBeVisible();
  await expect(form).toHaveCount(0);
  await page.goBack();
  await main.getByRole("link", { name: /needs Job Card creation/ }).click();
  await expect(form).toBeVisible();
  await page.goBack();
  await expect(form).toHaveCount(0);
  await page.goForward();
  await expect(form).toBeVisible();
  await page.reload();
  await expect(form).toBeVisible();
});

const JOB_CARD = "/portal/job-cards/…";
const TRIP = "/portal/operations/trip/…";
const QUERY = "/portal/queries?open=query&id=…";
/** The lists a Job Card sends its readers to, each narrowed to that Job Card. */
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
    href: "/portal/operations/people",
    reaches: [TRIP],
    role: "operations",
    row: "Open Journey Traveller",
  },
  {
    href: "/portal/tickets",
    reaches: [JOB_CARD],
    role: "ticketing",
    row: "Open Journey Traveller, JOURNEY-TICKET",
  },
  { href: "/portal/seat-allocation", reaches: [JOB_CARD], role: "ticketing", row: "Open seat 12A" },
  {
    href: "/portal/operations/hotels",
    reaches: [TRIP],
    role: "leave-head",
    row: "Open Journey Textiles",
  },
  {
    href: "/portal/job-cards",
    reaches: [
      ...jobCardLists("tickets", "finance"),
      `${TRIP}?thing=passports.…`,
      `${TRIP}?thing=visas.…`,
    ],
    role: "leave-head",
    row: "Open JC/ES/001/",
  },
] as const;

for (const { href, reaches, role, row } of LINKED_RECORDS) {
  test(`${role}: the links on a record of ${href} open what they name`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    const { pages } = workspaceOf(role);
    await openPage(page, pages.find((candidate) => candidate.href === href) ?? pages[0]);
    await openRow(page, href, recordRowNamed(page, row));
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

for (const phone of [false, true]) {
  test(`finance: an invoice's row opens the record that Due soon opens, on a ${phone ? "phone" : "computer"}`, async ({
    openAs,
  }) => {
    const page = await openAs("finance", { phone, saveData: true });
    await page.goto("/portal/finance?tab=invoices");
    const row = recordRows(page).and(page.locator('[aria-label="Open JOURNEY-INVOICE"]'));
    await openRow(page, "/portal/finance", row);
    const { search } = new URL(page.url());
    expect(search).toMatch(/open=invoice/);
    await expect(recordDrawer(page)).toContainText("Payment links");
    await page.goBack();
    await expect(recordDrawer(page)).toHaveCount(0);
    await expect(page).toHaveURL("/portal/finance?tab=invoices");
    for (const key of ["Enter", "Space"]) {
      await row.press(key);
      await expect(page).toHaveURL(`/portal/finance${search}`);
      await expect(recordDrawer(page)).toContainText("JOURNEY-INVOICE");
      await page.keyboard.press("Escape");
      await expect(recordDrawer(page)).toHaveCount(0);
      await expect(row).toBeFocused();
    }
  });
}

/** The ticket overview's figures and shortcuts, and the list that each must lead to. */
const TICKET_LINKS = [
  { leadsTo: "/portal/tickets?f_ticketStatus=Pending+Issue", words: /^Pending \d/ },
  { leadsTo: "/portal/tickets?f_ticketStatus=Issued", words: /^Issued/ },
  { leadsTo: "/portal/tickets?f_ticketType=Group+Ticket", words: /^Group tickets/ },
  { leadsTo: "/portal/tickets?f_ticketType=FIT+Ticket", words: /^FIT tickets/ },
  { leadsTo: "/portal/flights?tab=pnrs", words: /^PNRs/ },
  { leadsTo: "/portal/flights?tab=pnrs", words: /^Seats issued/ },
  { leadsTo: "/portal/tickets?f_ticketStatus=Name+Change+Required", words: /^Name change$/ },
  { leadsTo: "/portal/tickets?f_ticketStatus=Reissue+Required", words: /^Reissue$/ },
  { leadsTo: "/portal/tickets?f_ticketStatus=Refund+Pending", words: /^Refund pending$/ },
  { leadsTo: "/portal/tickets", words: /^All tickets$/ },
] as const;

test("ticketing: every figure and shortcut of the ticket overview opens its list", async ({
  openAs,
}) => {
  const page = await openAs("ticketing", { saveData: true });
  const { pages } = workspaceOf("ticketing");
  const overview = pages.find(({ href }) => href === "/portal/ticketing") ?? pages[0];
  await openPage(page, overview);
  const links = workspaceMain(page).locator('a[href^="/portal"]').filter({ visible: true });
  await expect(links).toHaveCount(TICKET_LINKS.length);
  for (const { leadsTo, words } of TICKET_LINKS) {
    await test.step(`${words.source} leads to ${leadsTo}`, async () => {
      await workspaceMain(page).getByRole("link", { name: words }).click();
      await expect(page).toHaveURL(leadsTo);
      await expectLinkOpened(page, leadsTo, pages);
      await page.goBack();
      await expectPageOpen(page, overview);
    });
  }
});
