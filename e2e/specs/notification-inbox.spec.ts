import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import { test as journey } from "../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../fixtures/staffProfiles";
import { showAreaPages } from "../helpers/areas";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { modalCombobox, modalField, saveEntityModal } from "../helpers/modal";
import { selectedOptionLabel, selectOptionByMatchingLabel } from "../helpers/select";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";
import { expectLoadedWithoutError, recordDrawer, workspaceMain } from "../helpers/workspacePages";
import { QueriesPage } from "../pages/queriesPage";

// In order and in one worker: the notices test reads notices, which the count before it watches.
test.describe.configure({ mode: "default" });

function inbox(page: Page) {
  return page.getByRole("region", { name: "Your notifications" });
}

/** The same notice several times in a row is one closed row. Opens each, so every update is in reach. */
async function openRuns(page: Page) {
  const closed = inbox(page).locator('li > button[aria-expanded="false"]');
  while ((await closed.count()) > 0) {
    await closed.first().click();
  }
}

/** How many updates the Unread button counts. It names no number when there are none. */
async function unreadCount(page: Page) {
  const label = await inbox(page)
    .getByRole("button", { name: /^Unread(?: · \d+)?$/ })
    .textContent();
  return Number(label?.match(/\d+/)?.[0] ?? 0);
}

function contractingLink(page: Page) {
  return page.locator('a.portal-nav-link[href="/portal/contracting"]').filter({ visible: true });
}

/** Contracting is a page of Enquiries, which opens in place in the phone's menu and beside the rail. */
async function showContractingLink(page: Page) {
  const link = contractingLink(page);
  const phoneArea = page
    .getByRole("dialog", { name: "Menu" })
    .getByRole("button", { name: /^Enquiries/ });
  if (await phoneArea.isVisible()) {
    if (!(await link.isVisible())) {
      await phoneArea.click();
    }
  } else if (!(await link.isVisible())) {
    await showAreaPages(page, "Enquiries");
  }
  await expect(link).toBeVisible();
}

function phoneMenuButton(page: Page) {
  return page.getByRole("button", { name: /^More\s?(, holds the current page)?$/ });
}

async function createQuery(page: Page, clientName: string, ticketingScope = "Not required") {
  const queries = new QueriesPage(page);
  await queries.open();
  await queries.createQuery(clientName, "E2E Contracting", ticketingScope);
  await modalField(page, "Destination").fill("Jaipur");
  await modalField(page, "Notes").pressSequentially(
    "Synthetic local acceptance enquiry. Preserve these notes."
  );
  await saveEntityModal(page);
  const row = queries.queryRow(clientName);
  await expect(row).toBeVisible();
  const code = await row.getByText(/Q-\d+/).first().textContent();
  expect(code).toMatch(/Q-\d+/);
  return code?.trim() ?? "";
}

async function expectExactAudience(browser: Browser, code: string) {
  const recipients = new Set(["admin", "contracting", "ticketing-head", "leave-head"]);
  for (const role of E2E_ROLE_PROFILE_KEYS) {
    const { context, page } = await openPortalAs(browser, role);
    try {
      await openInbox(page);
      await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
      await openRuns(page);
      const update = inbox(page).getByRole("button").filter({ hasText: code });
      await expect(update, `${role} query-intake audience`).toHaveCount(
        recipients.has(role) ? 1 : 0
      );
    } finally {
      await context.close();
    }
  }
}

async function takeTicketingWork(browser: Browser, code: string, testInfo: TestInfo) {
  const { context, page } = await openPortalAs(browser, "ticketing-head");
  try {
    await openInbox(page);
    await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
    await openRuns(page);
    await inbox(page).getByRole("button").filter({ hasText: code }).click();
    await expect(page).toHaveURL(/open=assignQueryTeams/);
    await selectOptionByMatchingLabel(modalCombobox(page, "Ticketing SPOC"), "E2E Ticketing Head");
    await page.screenshot({ path: testInfo.outputPath("head-self-assignment-desktop.png") });
    await saveEntityModal(page);
    await page.goto("/portal/queries");
    await page
      .locator("tr")
      .filter({ hasText: code })
      .getByRole("button", { exact: true, name: "Assign teams" })
      .click();
    await expect
      .poll(() => selectedOptionLabel(modalCombobox(page, "Ticketing SPOC")))
      .toBe("E2E Ticketing Head");
  } finally {
    await context.close();
  }
}

async function openInbox(page: Page) {
  await page.goto("/portal/activity");
  await expect(inbox(page).getByRole("button", { name: /^Unread(?: · \d+)?$/ })).toBeVisible();
  await expect(inbox(page).getByRole("status", { name: "Loading notifications" })).toBeHidden();
  await expect(page.getByText(/^0 authorized records loaded; all available records/)).toHaveCount(
    0
  );
}

test.describe("@workflow notification inbox and sidebar activity", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("assigned updates stay personal; visits clear activity independently of workload and inbox reads", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const sales = await openPortalAs(browser, "sales");
    const contracting = await openPortalAs(browser, "contracting");
    const hr = await openPortalAs(browser, "hr");
    const pageErrors: string[] = [];
    sales.page.on("pageerror", (error) => pageErrors.push(error.message));
    contracting.page.on("pageerror", (error) => pageErrors.push(error.message));
    try {
      await openInbox(contracting.page);
      const unreadBefore = await unreadCount(contracting.page);
      const link = contractingLink(contracting.page);
      await showContractingLink(contracting.page);

      const firstCode = await createQuery(
        sales.page,
        uniqueE2eLabel("E2E Cedar Conference"),
        "Both"
      );
      await expectExactAudience(browser, firstCode);
      await expect(link.getByText("New activity", { exact: true })).toBeVisible();
      const countBefore = await link
        .locator("[title*='work items need attention']")
        .getAttribute("title");
      expect(countBefore).toMatch(/\d+ work items need attention/);
      await link.hover();
      await expect(link.getByText("New activity", { exact: true })).toBeVisible();
      await contracting.page.reload();
      await showContractingLink(contracting.page);
      await expect(link.getByText("New activity", { exact: true })).toBeVisible();
      await contracting.page.screenshot({
        path: testInfo.outputPath("inbox-sidebar-new-desktop.png"),
      });

      await link.click();
      await expect(contracting.page).toHaveURL(/\/portal\/contracting$/);
      await expect(link).toBeHidden();
      await showContractingLink(contracting.page);
      await expect(link.getByText("New activity", { exact: true })).toHaveCount(0);
      await expect(link.locator("[title*='work items need attention']")).toHaveAttribute(
        "title",
        countBefore ?? ""
      );
      await openInbox(contracting.page);
      await expect(
        inbox(contracting.page).getByRole("button", {
          exact: true,
          name: `Unread · ${unreadBefore + 1}`,
        })
      ).toBeVisible();

      await showContractingLink(contracting.page);
      const secondCode = await createQuery(sales.page, uniqueE2eLabel("E2E Cedar Follow-up"));
      await expect(link.getByText("New activity", { exact: true })).toBeVisible();
      await expect(
        inbox(contracting.page).getByRole("button", {
          exact: true,
          name: `Unread · ${unreadBefore + 2}`,
        })
      ).toBeVisible();
      await openRuns(contracting.page);
      const firstUpdate = inbox(contracting.page)
        .getByRole("button")
        .filter({ hasText: firstCode });
      await expect(firstUpdate).toHaveCount(1);
      await contracting.page.screenshot({ path: testInfo.outputPath("inbox-unread-desktop.png") });
      await contracting.page.getByRole("button", { name: "Open notifications" }).click();
      const bell = contracting.page.getByRole("dialog", { exact: true, name: "notifications" });
      await expect(bell.getByRole("button").filter({ hasText: firstCode })).toHaveCount(1);
      await expect(bell.getByRole("button").filter({ hasText: secondCode })).toHaveCount(1);
      await expect(bell).toHaveCSS("opacity", "1");
      await contracting.page.screenshot({ path: testInfo.outputPath("inbox-bell-desktop.png") });
      await contracting.page.keyboard.press("Escape");
      await expect(
        inbox(contracting.page).getByRole("button", {
          exact: true,
          name: `Unread · ${unreadBefore + 2}`,
        })
      ).toBeVisible();

      await openInbox(hr.page);
      await inbox(hr.page).getByRole("button", { exact: true, name: "All" }).click();
      await openRuns(hr.page);
      await expect(inbox(hr.page).getByRole("button").filter({ hasText: firstCode })).toHaveCount(
        0
      );
      await expect(inbox(hr.page).getByRole("button").filter({ hasText: secondCode })).toHaveCount(
        0
      );
      // HR's sidebar lists every page HR may open, so a page missing from it is not merely folded away.
      await expect(
        hr.page.locator('a.portal-nav-link[href="/portal/approvals"]').filter({ visible: true })
      ).toBeVisible();
      await expect(hr.page.getByRole("link", { name: /^Enquiries/ })).toHaveCount(0);
      await expect(hr.page.locator('a.portal-nav-link[href="/portal/contracting"]')).toHaveCount(0);

      await firstUpdate.click();
      await expect(contracting.page).toHaveURL(/\/portal\/queries\?open=query&id=/);
      const record = contracting.page.getByTestId("portal-record-drawer");
      await expect(record).toBeVisible();
      await expect(record.getByText(firstCode, { exact: true })).toBeVisible();
      await expect(
        record.locator("dt", { hasText: /^Notes$/ }).locator("xpath=following-sibling::dd[1]")
      ).toHaveText("Synthetic local acceptance enquiry. Preserve these notes.");
      await contracting.page.screenshot({
        path: testInfo.outputPath("inbox-query-deep-link-desktop.png"),
      });
      await openInbox(contracting.page);
      await expect(
        inbox(contracting.page).getByRole("button", {
          exact: true,
          name: `Unread · ${unreadBefore + 1}`,
        })
      ).toBeVisible();
      await openRuns(contracting.page);
      await expect(
        inbox(contracting.page).getByRole("button").filter({ hasText: firstCode })
      ).toHaveCount(0);
      await expect(
        inbox(contracting.page).getByRole("button").filter({ hasText: secondCode })
      ).toHaveCount(1);
      await inbox(contracting.page).getByRole("button", { exact: true, name: "All" }).click();
      await openRuns(contracting.page);
      await expect(
        inbox(contracting.page).getByRole("button").filter({ hasText: firstCode })
      ).toContainText("Read");
      await expect(
        inbox(contracting.page).getByRole("button").filter({ hasText: secondCode })
      ).toContainText("Unread");
      await contracting.page.screenshot({ path: testInfo.outputPath("inbox-all-desktop.png") });

      await contracting.page.setViewportSize({ height: 844, width: 390 });
      await contracting.page.screenshot({ path: testInfo.outputPath("inbox-all-phone.png") });
      await phoneMenuButton(contracting.page).click();
      await expect(contracting.page.getByRole("dialog", { name: "Menu" })).toHaveCSS(
        "opacity",
        "1"
      );
      await expect(contracting.page.getByRole("dialog", { name: "Menu" })).toHaveCSS(
        "transform",
        /^(?:none|matrix\(1, 0, 0, 1, 0, 0\))$/
      );
      await showContractingLink(contracting.page);
      await expect(link.getByText("New activity", { exact: true })).toBeVisible();
      await contracting.page.screenshot({
        path: testInfo.outputPath("sidebar-count-activity-phone.png"),
      });
      await link.click();
      await expect(contracting.page).toHaveURL(/\/portal\/contracting$/);
      await phoneMenuButton(contracting.page).click();
      await showContractingLink(contracting.page);
      await expect(link.getByText("New activity", { exact: true })).toHaveCount(0);
      await expect(link.locator("[title*='work items need attention']")).toBeVisible();
      await takeTicketingWork(browser, firstCode, testInfo);
      expect(pageErrors).toEqual([]);
    } finally {
      await sales.context.close();
      await contracting.context.close();
      await hr.context.close();
    }
  });
});

/** Roles the made-up company sends notices to. The two Cement roles have no part in its one order. */
const NOTIFIED_ROLES = E2E_ROLE_PROFILE_KEYS.filter((role) => !role.endsWith("-cement"));

/** About a record this role may not open: such a notice shows no arrow, and a press marks it read. */
const READ_ONLY_NOTICES: Partial<Record<E2eRoleProfileKey, RegExp>> = {
  finance: /Order confirmed/,
  sales: /Job Card opened/,
};

for (const role of NOTIFIED_ROLES) {
  journey(`${role}: every notice opens the record it is about`, async ({ openAs }) => {
    const page = await openAs(role);
    await openInbox(page);
    await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
    await openRuns(page);
    const notices = inbox(page).locator("li button:not([aria-expanded])");
    await expect(notices.first()).toBeVisible();
    const count = await notices.count();
    for (let index = 0; index < count; index += 1) {
      const notice = notices.nth(index);
      const text = (await notice.innerText()).replace(/\s+/g, " ");
      await journey.step(text.slice(0, 80), async () => {
        await notice.click();
        if (READ_ONLY_NOTICES[role]?.test(text)) {
          await expect(notice.getByText("Read", { exact: true })).toBeAttached();
          return;
        }
        await expect(page).not.toHaveURL(/\/portal\/activity/);
        const form = page.getByRole("dialog").filter({ visible: true });
        const jobCard = page.getByRole("heading", { level: 1, name: /^Job Card/ });
        await expect(recordDrawer(page).or(form).or(jobCard).first()).toBeVisible();
        await expectLoadedWithoutError(workspaceMain(page));
      });
      await openInbox(page);
      await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
      await openRuns(page);
    }
  });
}
