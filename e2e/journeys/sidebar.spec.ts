import { expect, type Page } from "@playwright/test";
import { test } from "../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../fixtures/staffProfiles";
import { expectPageOpen, type WorkspacePage, workspaceOf } from "../helpers/workspacePages";

const NOTIFICATIONS = "/portal/activity";

function sidebarLink(page: Page, { href }: WorkspacePage) {
  return page
    .getByRole("complementary", { name: "Sidebar" })
    .locator(`a.portal-nav-link[href="${href}"]`);
}

for (const role of E2E_ROLE_PROFILE_KEYS) {
  const { areas, plain } = workspaceOf(role);

  test(`${role}: every sidebar button opens its page`, async ({ openAs }) => {
    const page = await openAs(role);
    await page.goto("/portal");
    const rail = page.getByRole("navigation", { name: "Workspace areas" });
    for (const { label, pages } of areas) {
      if (!plain) {
        await test.step(`${label} opens its first page`, async () => {
          await rail.getByRole("link", { name: new RegExp(`^${label}`) }).click();
          await expectPageOpen(page, pages[0]);
        });
      }
      for (const target of pages) {
        await test.step(`${label}: ${target.label}`, async () => {
          await sidebarLink(page, target).click();
          await expectPageOpen(page, target);
        });
      }
    }
  });

  test(`${role}: every phone menu button opens its page`, async ({ openAs }) => {
    const page = await openAs(role, { phone: true });
    await page.goto("/portal");
    const menu = page.getByRole("dialog", { name: "Menu" });
    for (const { label, pages } of areas) {
      for (const target of pages) {
        await test.step(`${label}: ${target.label}`, async () => {
          await page
            .getByRole("navigation", { name: "Main pages" })
            .getByRole("button", { name: /^More/ })
            .tap();
          const link = menu.locator(`a[href="${target.href}"]`);
          const area = menu.getByRole("button", { exact: true, name: label });
          await expect(menu.getByRole("link", { name: /^Notifications/ })).toBeVisible();
          if (target.href !== NOTIFICATIONS && (await link.count()) === 0) {
            await area.tap();
          }
          await link.tap();
          await expect(menu).toBeHidden();
          await expectPageOpen(page, target);
        });
      }
    }
  });
}
