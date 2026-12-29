import { expect, type Page } from "@playwright/test";
import { hasOwnKey } from "../../../src/lib/runtimeValues";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { expectNoticeOpened, inbox, openInbox, openRuns } from "../../helpers/inbox";

/** Roles the made-up company sends notices to. The two Cement roles have no part in its one order. */
const NOTIFIED_ROLES = E2E_ROLE_PROFILE_KEYS.filter((role) => !role.endsWith("-cement"));

/** Who first reads every notice at once, and where. After that their notices still open the same. */
const CLEARS = { "leave-head": "bell", "ticketing-head": "page" } as const;

async function clearAll(page: Page, where: "bell" | "page") {
  await page.goto("/portal/activity");
  if (where === "bell") {
    await page.getByRole("button", { name: "Open notifications" }).click();
  }
  const list =
    where === "bell"
      ? page.getByRole("dialog", { exact: true, name: "notifications" })
      : inbox(page);
  await expect(list.getByRole("button", { name: /^Unread · \d+$/ })).toBeVisible();
  const clear = list.getByRole("button", { exact: true, name: "Clear all" });
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(list.getByRole("button", { exact: true, name: "Unread" })).toBeVisible();
}

/** About a record this role may not open: such a notice shows no arrow, and a press marks it read. */
const READ_ONLY_NOTICES = {
  // A notice of a run says only its own sentence, not the run's title.
  finance: /Order confirmed|has been confirmed by Sales/,
  sales: /Job Card opened|has been created and is ready for operations/,
} satisfies Partial<Record<E2eRoleProfileKey, RegExp>>;

for (const role of NOTIFIED_ROLES) {
  test(`${role}: every notice opens the record it is about`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    if (hasOwnKey(CLEARS, role)) {
      await test.step("Clear all reads every notice", () => clearAll(page, CLEARS[role]));
    }
    await openInbox(page);
    await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
    await openRuns(page);
    const notices = inbox(page).locator("li button:not([aria-expanded])");
    await expect(notices.first()).toBeVisible();
    const count = await notices.count();
    const opened = new Map<string, string>();
    for (let index = 0; index < count; index += 1) {
      const notice = notices.nth(index);
      const text = (await notice.innerText()).replace(/\s+/g, " ");
      await test.step(text.slice(0, 80), async () => {
        await notice.click();
        if (hasOwnKey(READ_ONLY_NOTICES, role) && READ_ONLY_NOTICES[role].test(text)) {
          await expect(notice.getByText("Read", { exact: true })).toBeAttached();
          return;
        }
        await expectNoticeOpened(page, text, opened);
      });
      await openInbox(page);
      await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
      await openRuns(page);
    }
  });
}
