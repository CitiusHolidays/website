import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { companyRecordsOn, expectCompanyRecord } from "../../helpers/companyRecords";
import { LIST_MENUS, pressListMenu } from "../../helpers/listMenus";
import { NEW_BUTTONS, openNewForm } from "../../helpers/newButtons";
import {
  expectLoadedWithoutError,
  expectPageOpen,
  hasRecordPages,
  openRow,
  recordDrawer,
  recordRows,
  type WorkspacePage,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/** Opens the last row, so that a list which always opens its first one is caught, and goes back. */
async function openLastRowAndReturn(page: Page, target: WorkspacePage) {
  const listAddress = page.url();
  await openRow(page, target.href, recordRows(page).last());
  if (hasRecordPages(target.href)) {
    await pressEveryTab(page);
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
  const { href } = target;
  await page
    .getByRole("complementary", { name: "Sidebar" })
    .locator(`a.portal-nav-link[href="${href}"]`)
    .click();
  await expectPageOpen(page, target);
  const newButton = NEW_BUTTONS.find((entry) => entry.href === href && entry.roles.includes(role));
  if (newButton) {
    await test.step(`${newButton.button} opens its form`, async () => {
      const form = await openNewForm(page, newButton);
      await page.keyboard.press("Escape");
      await expect(form).toHaveCount(0);
    });
  }
  const menu = LIST_MENUS.find((entry) => entry.href === href && entry.roles.includes(role));
  if (menu) {
    await test.step("every line of More opens its form", () => pressListMenu(page, menu));
  }
  for (const { opens, tab, text } of companyRecordsOn(href, role)) {
    await test.step(`${tab ?? "the list"} shows ${text}${opens ? ", and a row opens" : ""}`, async () => {
      if (tab) {
        await workspaceMain(page).getByRole("tab", { name: tab }).click();
      }
      await expectCompanyRecord(page, text);
      if (opens) {
        await openLastRowAndReturn(page, target);
      }
    });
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
