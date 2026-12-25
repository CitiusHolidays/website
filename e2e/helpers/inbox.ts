import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

export function inbox(page: Page) {
  return page.getByRole("region", { name: "Your notifications" });
}

/** The same notice several times in a row is one closed row. Opens each, so every update is in reach. */
export async function openRuns(page: Page) {
  const closed = inbox(page).locator('li > button[aria-expanded="false"]');
  while ((await closed.count()) > 0) {
    await closed.first().click();
  }
}

export async function openInbox(page: Page) {
  await page.goto("/portal/activity");
  await expect(inbox(page).getByRole("button", { name: /^Unread(?: · \d+)?$/ })).toBeVisible();
  await expect(inbox(page).getByRole("status", { name: "Loading notifications" })).toBeHidden();
  await expect(page.getByText(/^0 authorized records loaded; all available records/)).toHaveCount(
    0
  );
}
