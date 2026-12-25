import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { expectPageOpen, recordDrawer, workspaceOf } from "../../helpers/workspacePages";

/**
 * Everyone's palette is built the same way, so one role with every page and one with few. `recents`
 * are the kinds of recent record it offers, as each row names its own.
 */
const ROLES = [
  {
    create: [
      "New expense",
      "New leave request",
      "New proposal",
      "New query",
      "New ticket",
      "New traveller",
      "Open Job Card",
    ],
    recents: ["jobCards", "proposals", "queries", "tickets"],
    role: "admin",
  },
  {
    create: ["New expense", "New leave request", "New query"],
    recents: ["queries"],
    role: "sales-cement",
  },
] as const;

function commands(page: Page, group: string) {
  return page.getByRole("dialog").getByRole("group", { name: group }).getByRole("option");
}

async function openPalette(page: Page) {
  await page
    .getByRole("complementary", { name: "Sidebar" })
    .getByRole("button", { name: /search/i })
    .click();
  await expect(page.getByRole("option").first()).toBeVisible();
}

for (const { create, recents, role } of ROLES) {
  const pages = workspaceOf(role).areas.flatMap((area) => area.pages);

  test(`${role}: search opens every page it names`, async ({ openAs }) => {
    test.setTimeout(120_000);
    const page = await openAs(role, { saveData: true });
    await page.goto("/portal");
    await openPalette(page);
    await expect(commands(page, "Navigate")).toHaveCount(pages.length);
    await page.keyboard.press("Escape");
    for (const target of pages) {
      await test.step(target.label, async () => {
        await openPalette(page);
        await commands(page, "Navigate")
          .filter({ has: page.locator("span", { hasText: new RegExp(`^${target.label}$`) }) })
          .first()
          .click();
        await expectPageOpen(page, target);
      });
    }
  });

  test(`${role}: search opens every form and recent record it names`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    await page.goto("/portal/queries");
    for (const name of create) {
      await test.step(name, async () => {
        await openPalette(page);
        await commands(page, "Create").filter({ hasText: name }).click();
        const form = page.getByTestId("portal-entity-modal");
        await expect(form).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(form).toBeHidden();
      });
    }
    for (const kind of recents) {
      await test.step(`a recent record of ${kind}`, async () => {
        await openPalette(page);
        await commands(page, "Recent").filter({ hasText: kind }).first().click();
        const jobCard = page
          .getByRole("heading", { level: 1, name: /^Job Card/ })
          .filter({ visible: true });
        await expect(recordDrawer(page).or(jobCard).first()).toBeVisible();
        await page.goBack();
        await expect(recordDrawer(page).or(jobCard)).toHaveCount(0);
      });
    }
  });
}
