import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { expectPageOpen, openPage, workspaceOf } from "../../helpers/workspacePages";

/**
 * In Operations the menu says where somebody is: one name is marked, it is the name of the page on
 * screen, and it stands there whole. The layout check draws each picture asked for here, and fails on a
 * name that is cut off. The pages come from the menu, so a new one is looked at without a line here.
 */
const ROLES = ["admin", "operations"] as const;

/** Asked for by name, so it is drawn even when another flow has been on the same screen. */
const draw = (page: Page, name: string) => page.screenshot({ path: `menu ${name}.png` });

/** The one name that is marked as the page on screen. What waits there can stand after it. */
async function expectMarked(menu: Locator, label: string) {
  const marked = menu.locator('[aria-current="page"]');
  await expect(marked).toHaveCount(1);
  await expect(marked.locator("[data-nav-label]")).toHaveText(label);
}

for (const role of ROLES) {
  const area = workspaceOf(role).areas.find(({ label }) => label === "Operations");
  const pages = area?.pages ?? [];

  test(`${role}: the menu on a computer marks the page of Operations that is open`, async ({
    openAs,
  }) => {
    expect(pages.length, "pages of Operations in the menu").toBeGreaterThan(1);
    const page = await openAs(role);
    const areas = page.getByRole("navigation", { name: "Workspace areas" });
    const list = page.getByRole("complementary", { name: "Sidebar" }).locator(".portal-nav-link");
    for (const target of pages) {
      await test.step(target.label, async () => {
        await openPage(page, target);
        await expect(areas.locator("a[aria-current]")).toHaveText(/^Operations/);
        const marked = list.and(page.locator('[aria-current="page"]'));
        await expect(marked).toHaveCount(1);
        await expect(marked.locator("[data-nav-label]")).toHaveText(target.label);
        await draw(page, `computer ${role} ${target.label}`);
      });
    }
  });

  test(`${role}: the menu on a phone marks the page of Operations that is open`, async ({
    openAs,
  }) => {
    const page = await openAs(role, { phone: true });
    await openPage(page, pages[0]);
    const more = page
      .getByRole("navigation", { name: "Main pages" })
      .getByRole("button", { name: /^More/ });
    const menu = page.getByRole("dialog", { name: "Menu" });
    for (const target of pages) {
      await test.step(target.label, async () => {
        await more.tap();
        await menu.locator(`a[href="${target.href}"]`).tap();
        await expect(menu).toBeHidden();
        await expectPageOpen(page, target);
        await more.tap();
        // The area of the page on screen stands open by itself.
        await expectMarked(menu.getByRole("navigation", { name: "Workspace" }), target.label);
        await draw(page, `phone ${role} ${target.label}`);
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
      });
    }
  });
}
