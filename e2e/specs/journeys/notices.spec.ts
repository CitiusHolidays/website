import { expect } from "@playwright/test";
import { hasOwnKey } from "../../../src/lib/runtimeValues";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { inbox, openInbox, openRuns } from "../../helpers/inbox";
import {
  expectLoadedWithoutError,
  recordDrawer,
  workspaceMain,
} from "../../helpers/workspacePages";

/** Roles the made-up company sends notices to. The two Cement roles have no part in its one order. */
const NOTIFIED_ROLES = E2E_ROLE_PROFILE_KEYS.filter((role) => !role.endsWith("-cement"));

/** About a record this role may not open: such a notice shows no arrow, and a press marks it read. */
const READ_ONLY_NOTICES = {
  finance: /Order confirmed/,
  sales: /Job Card opened/,
} satisfies Partial<Record<E2eRoleProfileKey, RegExp>>;

for (const role of NOTIFIED_ROLES) {
  test(`${role}: every notice opens the record it is about`, async ({ openAs }) => {
    const page = await openAs(role, { saveData: true });
    await openInbox(page);
    await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
    await openRuns(page);
    const notices = inbox(page).locator("li button:not([aria-expanded])");
    await expect(notices.first()).toBeVisible();
    const count = await notices.count();
    for (let index = 0; index < count; index += 1) {
      const notice = notices.nth(index);
      const text = (await notice.innerText()).replace(/\s+/g, " ");
      await test.step(text.slice(0, 80), async () => {
        await notice.click();
        if (hasOwnKey(READ_ONLY_NOTICES, role) && READ_ONLY_NOTICES[role].test(text)) {
          await expect(notice.getByText("Read", { exact: true })).toBeAttached();
          return;
        }
        await expect(page).not.toHaveURL(/\/portal\/activity/);
        const form = page.getByRole("dialog").filter({ visible: true });
        const jobCard = page.getByRole("heading", { level: 1, name: /^Job Card/ });
        await expect(recordDrawer(page).or(form).or(jobCard).first()).toBeVisible();
        await expectLoadedWithoutError(workspaceMain(page));
      });
      await openInbox(page);
      await inbox(page).getByRole("button", { exact: true, name: "All" }).click();
      await openRuns(page);
    }
  });
}
