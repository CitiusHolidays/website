import { expect, type Page, type TestInfo } from "@playwright/test";

/** A picture of the page once its windows have settled, and only if nothing is wider than the page. */
export async function screenshot(page: Page, testInfo: TestInfo, name: string) {
  await expect
    .poll(() =>
      page.evaluate(
        () => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - innerWidth
      )
    )
    .toBeLessThanOrEqual(1);
  await Promise.all(
    (await page.locator('[role="dialog"]:visible, [role="menu"]:visible').all()).map((overlay) =>
      expect(overlay).toHaveCSS("opacity", "1")
    )
  );
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}
