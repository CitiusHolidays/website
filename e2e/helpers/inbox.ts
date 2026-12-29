import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import {
  expectLoadedWithoutError,
  openedPart,
  recordCodesIn,
  recordDrawer,
  workspaceMain,
} from "./workspacePages";

export function inbox(page: Page) {
  return page.getByRole("region", { name: "Your notifications" });
}

/**
 * The same notice several times in a row is one closed row. Opens each, so every update is in reach.
 * Waits for the notices, or the words that there are none: a count taken while they load finds no row.
 */
export async function openRuns(page: Page) {
  const notices = inbox(page).locator("li button").first();
  const none = inbox(page).getByText(/^(?:You're all caught up|No notifications yet)$/);
  await expect(notices.or(none)).toBeVisible();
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

/**
 * A notice has opened the record or the form it is about. A record shows the code the notice names
 * first. A form does not show it, so there no two notices about different records may open the same
 * one: `opened` keeps, for one person, which address each code led to.
 */
export async function expectNoticeOpened(page: Page, notice: string, opened: Map<string, string>) {
  await expect(page).not.toHaveURL(/\/portal\/activity/);
  const form = page.getByTestId("portal-entity-modal").filter({ visible: true });
  const record = recordDrawer(page).or(page.getByRole("heading", { level: 1, name: /^Job Card/ }));
  await expect(record.or(form).first()).toBeVisible();
  await expectLoadedWithoutError(workspaceMain(page));
  const [code] = recordCodesIn(notice);
  if (!code) {
    return;
  }
  if (await form.isVisible()) {
    const { pathname, search } = new URL(page.url());
    const address = `${pathname}${search}`;
    expect(opened.get(address) ?? code, `the record of ${address}`).toBe(code);
    opened.set(address, code);
    return;
  }
  await expect(openedPart(page)).toContainText(code, { useInnerText: true });
}
