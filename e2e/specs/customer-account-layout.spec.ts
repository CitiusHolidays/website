import { expect, test } from "@playwright/test";
import { openCustomerAccount } from "../helpers/auth";
import { expectSoundLayout, SIZES } from "../helpers/layout";
import { expectLoadedWithoutError } from "../helpers/workspacePages";

/** Every part of the Customer Account as a customer has it on a phone and on a computer. */
for (const { height, name: size, width } of SIZES) {
  test(`@layout ${size}: every part of the Customer Account`, async ({ browser }) => {
    const { context, page } = await openCustomerAccount(browser);
    await page.setViewportSize({ height, width });
    await page.goto("/account");
    const menu = page
      .getByRole("navigation", { name: "Account navigation" })
      .filter({ visible: true })
      .getByRole("button");
    await expect(menu.first()).toBeVisible();
    const names = await menu.allInnerTexts();
    expect(names.length).toBeGreaterThan(2);
    for (const name of names) {
      await menu.filter({ hasText: name }).click();
      await expectLoadedWithoutError(page.locator("main").first());
      await expectSoundLayout(page, `Customer Account, ${name}`);
    }
    await context.close();
  });
}
