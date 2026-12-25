import { expect, type Page } from "@playwright/test";
import { hasOwnKey } from "../../../src/lib/runtimeValues";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { NEW_BUTTONS, openNewForm } from "../../helpers/newButtons";
import {
  expectLoadedWithoutError,
  expectPageOpen,
  expectRecordOpen,
  expectRecordPageOpen,
  hasRecordPages,
  recordDrawer,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * Lists the made-up company gives a record, with the roles that see none of them there: they own
 * nothing on that list, or only Cement work, which the company has none of past the query.
 */
const RECORD_LISTS = {
  "/portal/approvals": [],
  "/portal/contracting": [],
  "/portal/destination-pages": [],
  "/portal/expenses": [
    "sales",
    "contracting",
    "operations",
    "ticketing",
    "ticketing-head",
    "accounts",
    "hr",
    "leave-head",
    "sales-cement",
    "contracting-cement",
  ],
  "/portal/external-tour-managers": [],
  "/portal/inbound-leads": [],
  "/portal/job-cards": ["contracting-cement"],
  "/portal/passport": [],
  "/portal/pipeline": [],
  "/portal/post-tour-feedback": ["sales", "hr", "sales-cement", "contracting-cement"],
  "/portal/proposals": ["sales-cement", "contracting-cement"],
  "/portal/queries": [],
  "/portal/seat-allocation": [],
  "/portal/ticketing": [],
  "/portal/tickets": [],
  "/portal/tour-managers": [],
  "/portal/travel-schedule": [],
  "/portal/travellers": [],
  "/portal/visa": [],
} satisfies Record<string, readonly E2eRoleProfileKey[]>;
function firstRecord(page: Page) {
  return workspaceMain(page).locator("[data-record-opener]").filter({ visible: true }).first();
}

async function openFirstRecordAndReturn(page: Page, target: WorkspacePage) {
  const listAddress = page.url();
  const record = firstRecord(page);
  // The corner of the row: its middle can hold a button of its own, such as Copy.
  await record.click({ position: { x: 3, y: 3 } });
  if (hasRecordPages(target.href)) {
    await expectRecordPageOpen(page, target.href);
    await pressEveryTab(page);
  } else {
    await expectRecordOpen(page);
  }
  await page.goBack();
  await expect(page).toHaveURL(listAddress);
  await expect(recordDrawer(page)).toHaveCount(0);
  await expectPageOpen(page, target);
}

/** Each tab shows its own panel. The one the page opened on comes last, so every press changes it. */
async function pressEveryTab(page: Page) {
  const lists = workspaceMain(page).getByRole("tablist").filter({ visible: true });
  for (const list of await lists.all()) {
    const tabs = await list.getByRole("tab").all();
    for (const tab of [...tabs.slice(1), ...tabs.slice(0, 1)]) {
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expectLoadedWithoutError(workspaceMain(page));
    }
  }
}

async function usePage(page: Page, role: E2eRoleProfileKey, target: WorkspacePage) {
  await page
    .getByRole("complementary", { name: "Sidebar" })
    .locator(`a.portal-nav-link[href="${target.href}"]`)
    .click();
  await expectPageOpen(page, target);
  const newButton = NEW_BUTTONS.find(
    ({ href, roles }) => href === target.href && roles.includes(role)
  );
  if (newButton) {
    await test.step(`${newButton.button} opens its form`, async () => {
      const form = await openNewForm(page, newButton.button);
      await page.keyboard.press("Escape");
      await expect(form).toHaveCount(0);
    });
  }
  const list = target.href;
  if (hasOwnKey(RECORD_LISTS, list) && !RECORD_LISTS[list].some((none) => none === role)) {
    await test.step("a record opens and Back returns to the list", () =>
      openFirstRecordAndReturn(page, target));
  }
  await test.step("every tab opens", () => pressEveryTab(page));
}

for (const role of E2E_ROLE_PROFILE_KEYS) {
  const { areas, plain } = workspaceOf(role);

  test(`${role}: every sidebar button opens its page, and its form, records and tabs open`, async ({
    openAs,
  }) => {
    test.setTimeout(120_000);
    const page = await openAs(role);
    // Not Home, so that the Home button has something to open.
    await page.goto("/portal/activity");
    for (const { label, pages } of areas) {
      if (!plain) {
        await test.step(`the ${label} button opens ${pages[0].label}`, async () => {
          await page
            .getByRole("navigation", { name: "Workspace areas" })
            .getByRole("link", { name: new RegExp(`^${label}`) })
            .click();
          await expectPageOpen(page, pages[0]);
        });
      }
      for (const target of pages) {
        await test.step(`${label}, ${target.label}`, () => usePage(page, role, target));
      }
    }
  });
}
