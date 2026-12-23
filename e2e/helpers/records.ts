import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";

/** Turn on an optional list column. Lists keep most facts behind the Columns menu. */
export async function showListColumn(page: Page, label: string) {
  await page.getByRole("button", { exact: true, name: "Columns" }).click();
  const toggle = page.getByRole("checkbox", { exact: true, name: `${label} column` });
  await expect(toggle).toBeVisible();
  if (!(await toggle.isChecked())) {
    await toggle.click();
  }
  await expect(toggle).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeHidden();
}

/** The cell of a desktop list row under the named column heading. */
export async function listCell(row: Locator, label: string) {
  await expect(row).toBeVisible({ timeout: 15_000 });
  const table = row.locator("xpath=ancestor::table[1]");
  const heading = table.getByRole("columnheader", { exact: true, name: label });
  await expect(heading).toBeVisible();
  const index = await heading.evaluate((element) =>
    [...(element.parentElement?.children ?? [])].indexOf(element)
  );
  return row.locator("td").nth(index);
}

/** Open the row's More menu. `label` is the record the menu is named after. */
export async function openRowMenu(row: Locator, label: string) {
  await row.getByRole("button", { exact: true, name: `More actions for ${label}` }).click();
  const menu = row.page().getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}
