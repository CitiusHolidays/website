import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { expectFormOpen } from "../../helpers/newButtons";
import {
  expectPageOpen,
  openedPart,
  recordCodesIn,
  recordDrawer,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * Everyone's palette is built the same way, so one role with every page and one with few. `recents`
 * are the kinds of recent record it offers, as each row names its own. `create` has each form's heading.
 */
const ROLES = [
  {
    create: {
      "New expense": "Add Expense",
      "New leave request": "Record Employee Leave",
      "New proposal": "Create Proposal",
      "New query": "New Query / Enquiry",
      "New ticket": "Issue Ticket",
      "New traveller": "Add Traveller",
      "Open Job Card": "Open Job Card",
    },
    recents: ["Job Card", "Proposal", "Query", "Ticket"],
    role: "admin",
  },
  {
    create: {
      "New expense": "Add Expense",
      "New leave request": "Request Leave",
      "New query": "New Query / Enquiry",
    },
    recents: ["Query"],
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
  const { pages } = workspaceOf(role);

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
    for (const [name, heading] of Object.entries(create)) {
      await test.step(name, async () => {
        await openPalette(page);
        await commands(page, "Create").filter({ hasText: name }).click();
        const form = await expectFormOpen(page, heading);
        await page.keyboard.press("Escape");
        await expect(form).toHaveCount(0);
      });
    }
    for (const kind of recents) {
      await test.step(`a recent record of ${kind}`, async () => {
        await openPalette(page);
        const recent = commands(page, "Recent")
          .filter({ has: page.getByText(kind, { exact: true }) })
          .first();
        const codes = recordCodesIn(await recent.innerText());
        await recent.click();
        const jobCard = page
          .getByRole("heading", { level: 1, name: /^Job Card/ })
          .filter({ visible: true });
        await expect(recordDrawer(page).or(jobCard).first()).toBeVisible();
        expect(codes.length, "codes the row names").toBeGreaterThan(0);
        await expect(openedPart(page)).toContainText(codes[0], { useInnerText: true });
        await page.goBack();
        await expect(recordDrawer(page).or(jobCard)).toHaveCount(0);
      });
    }
  });
}
