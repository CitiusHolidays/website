import { expect, type Page } from "@playwright/test";
import { test } from "../fixtures/portalTest";
import { expectPageOpen, recordDrawer, workspaceOf } from "../helpers/workspacePages";

/** Everyone's palette is built the same way, so one role with every page and one with few. */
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
    role: "admin",
  },
  {
    create: ["New expense", "New leave request", "New proposal", "New ticket"],
    role: "ticketing",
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

for (const { create, role } of ROLES) {
  const pages = workspaceOf(role).areas.flatMap((area) => area.pages);

  test(`${role}: search opens every page it names`, async ({ openAs }) => {
    const page = await openAs(role);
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
    const page = await openAs(role);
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
    await openPalette(page);
    await expect(commands(page, "Recent").first()).toBeVisible();
    const recents = await commands(page, "Recent").count();
    await page.keyboard.press("Escape");
    for (let index = 0; index < recents; index += 1) {
      await test.step(`recent record ${index + 1}`, async () => {
        await openPalette(page);
        await commands(page, "Recent").nth(index).click();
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
