import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import { expectFormOpen, NEW_BUTTONS } from "../../helpers/newButtons";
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

const NEW_QUERY = NEW_BUTTONS.find(({ button }) => button === "New Query");

for (const role of E2E_ROLE_PROFILE_KEYS) {
  test(`${role}: the phone's bar, Search and New open what they name`, async ({ openAs }) => {
    const page = await openAs(role, { phone: true });
    // On no page of the bar, so that every one of its links has something to open.
    await page.goto("/portal/travel-schedule");
    const bar = page.getByRole("navigation", { name: "Main pages" });
    const { bar: pages } = workspaceOf(role);
    await expect(bar.getByRole("link")).toHaveCount(pages.length);
    for (const target of pages) {
      await test.step(`the bar's ${target.label}`, async () => {
        await bar.locator(`a[href="${target.href}"]`).tap();
        await expectPageOpen(page, target);
      });
    }
    const more = bar.getByRole("button", { name: /^More/ });
    const menu = page.getByRole("dialog", { name: "Menu" });
    await test.step("Search", async () => {
      await more.tap();
      await menu.getByRole("button", { exact: true, name: "Search" }).tap();
      await expect(page.getByRole("option").first()).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("option")).toHaveCount(0);
    });
    await more.tap();
    await expect(menu.getByRole("link", { name: "Back to site" })).toHaveAttribute("href", "/");
    const newQuery = menu.getByRole("button", { exact: true, name: "New query" });
    if (NEW_QUERY?.roles.includes(role)) {
      await test.step("New query", async () => {
        await newQuery.tap();
        await expectFormOpen(page, NEW_QUERY.form);
      });
    } else {
      await expect(newQuery).toHaveCount(0);
    }
  });
}
