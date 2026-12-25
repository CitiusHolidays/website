import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import { expectPageOpen, workspaceOf } from "../../helpers/workspacePages";

for (const role of E2E_ROLE_PROFILE_KEYS) {
  test(`${role}: every phone menu button opens its page`, async ({ openAs }) => {
    test.setTimeout(120_000);
    const page = await openAs(role, { phone: true });
    await page.goto("/portal");
    const more = page
      .getByRole("navigation", { name: "Main pages" })
      .getByRole("button", { name: /^More/ });
    const menu = page.getByRole("dialog", { name: "Menu" });
    for (const area of workspaceOf(role).areas) {
      for (const target of area.pages) {
        await test.step(`${area.label}: ${target.label}`, async () => {
          await more.tap();
          await expect(menu.getByRole("link", { name: /^Notifications/ })).toBeVisible();
          const link = menu.locator(`a[href="${target.href}"]`);
          if ((await link.count()) === 0) {
            await menu.getByRole("button", { name: new RegExp(`^${area.label}`) }).tap();
          }
          await link.tap();
          await expect(menu).toBeHidden();
          await expectPageOpen(page, target);
        });
      }
    }
  });
}
