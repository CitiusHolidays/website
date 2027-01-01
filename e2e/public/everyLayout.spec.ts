import { expect, test } from "@playwright/test";
import { expectSoundLayout, SIZES } from "../helpers/layout";
import { PUBLIC_PAGES } from "./publicPages";

/**
 * Every page that needs no sign-in, drawn by a real browser on a phone and on a computer. The pages are
 * read from the folders, so a new one is looked at without a line here. `bun run test:layout` serves
 * them with a made-up blog.
 */
const DID_NOT_LOAD = /didn[’']t load/i;

test.describe.configure({ mode: "parallel" });
test.use({ video: "off" });

test("there are public pages to look at", () => {
  expect(PUBLIC_PAGES.length).toBeGreaterThan(25);
});

for (const { height, name: size, width } of SIZES) {
  test.describe(size, () => {
    test.use({
      hasTouch: size === "phone",
      isMobile: size === "phone",
      reducedMotion: "reduce",
      viewport: { height, width },
    });

    for (const { path, url } of PUBLIC_PAGES) {
      test(`@layout ${size}: ${path}`, async ({ page }) => {
        // Some only send on to another page, which is then the one a person sees.
        await page.goto(url, { waitUntil: "networkidle" });
        await expect(page.locator("body")).not.toBeEmpty();
        // An error page is drawn well too, and says nothing about the page itself.
        await expect(page.locator("body")).not.toContainText(DID_NOT_LOAD, { useInnerText: true });
        // It lies over the foot of the page until a person closes it.
        const message = page.getByRole("button", { exact: true, name: "Close message" });
        if (await message.isVisible()) {
          await message.click();
        }
        await expectSoundLayout(page, path);
      });
    }

    if (size === "phone") {
      test("@layout phone: the open menu", async ({ page }) => {
        await page.goto("/about");
        await page.getByRole("button", { name: /menu/i }).first().tap();
        await expectSoundLayout(page, "the open menu");
      });
    }
  });
}
