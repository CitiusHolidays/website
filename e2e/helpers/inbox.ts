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
 * The notices are there, or the words that there are none. That the loading sign is gone proves nothing:
 * as the page starts, the whole list is away for a moment, sign included.
 */
async function expectInboxLoaded(page: Page) {
  const notices = inbox(page).locator("li button").first();
  const none = inbox(page).getByText(/^(?:You're all caught up|No notifications yet)$/);
  await expect(notices.or(none)).toBeVisible();
}

/** The same notice several times in a row is one closed row. Opens each, so every update is in reach. */
export async function openRuns(page: Page) {
  await expectInboxLoaded(page);
  const closed = inbox(page).locator('li > button[aria-expanded="false"]');
  while ((await closed.count()) > 0) {
    await closed.first().click();
  }
}

export async function openInbox(page: Page) {
  await page.goto("/portal/activity");
  await expectInboxLoaded(page);
  // The inbox pages by itself: the activity log behind it must not offer its own records here.
  await expect(page.getByRole("button", { name: "Load more records" })).toHaveCount(0);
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
