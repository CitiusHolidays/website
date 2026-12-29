import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { expectNoticeOpened } from "../../helpers/inbox";
import { expectPageOpen, workspaceOf } from "../../helpers/workspacePages";

/** The bell sits in three places: beside the icon rail, in the plain sidebar and in a phone's header. */
const PLACES = [
  { name: "beside the rail", phone: false, role: "contracting" },
  { name: "in the plain sidebar", phone: false, role: "hr" },
  { name: "on a phone", phone: true, role: "admin" },
] as const;

for (const { name, phone, role } of PLACES) {
  test(`${role}: the bell ${name} opens a notice and all notifications`, async ({ openAs }) => {
    const page = await openAs(role, { phone, saveData: true });
    await page.goto("/portal/travel-schedule");
    const bell = page.getByRole("button", { name: "Open notifications" }).filter({ visible: true });
    const list = page.getByRole("dialog", { exact: true, name: "notifications" });

    await test.step("a notice opens its record", async () => {
      await bell.click();
      await list.getByRole("button", { exact: true, name: "All" }).click();
      const notice = list.locator("li button:not([aria-expanded])").first();
      const text = await notice.innerText();
      await notice.click();
      await expectNoticeOpened(page, text, new Map());
      await expect(list).toHaveCount(0);
    });

    await test.step("View all notifications opens its page", async () => {
      await page.goto("/portal/travel-schedule");
      await bell.click();
      await list.getByRole("link", { name: "View all notifications" }).click();
      const activity = workspaceOf(role).pages.find(({ href }) => href === "/portal/activity");
      await expectPageOpen(page, activity ?? workspaceOf(role).pages[0]);
      await expect(list).toHaveCount(0);
    });
  });
}
