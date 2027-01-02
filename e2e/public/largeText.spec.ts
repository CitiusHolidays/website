import { expect, test } from "@playwright/test";
import { findLargeTextFaults } from "../helpers/largeTextRules";
import { comeToRest } from "../helpers/layout";
import { PUBLIC_PAGES } from "./publicPages";

/** Every page that needs no sign-in, for somebody who has their text at twice the usual size. */
const WIDTHS = [320, 390, 1440];
const GROWING_MS = 600;
const TWICE = "html { font-size: 200% }";

test.describe.configure({ mode: "parallel" });
test.use({ reducedMotion: "reduce", video: "off" });

for (const width of WIDTHS) {
  for (const { path, url } of PUBLIC_PAGES) {
    test(`@layout large text, ${width}: ${path}`, async ({ page }) => {
      await page.setViewportSize({ height: 844, width });
      await page.goto(url, { waitUntil: "networkidle" });
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await page.addStyleTag({ content: TWICE });
      // The text grows a moment after the style is there, and until then nothing is wrong.
      await expect(page.locator("html")).toHaveCSS("font-size", "32px");
      await page.waitForTimeout(GROWING_MS);
      await comeToRest(page);
      expect(await page.evaluate(findLargeTextFaults)).toEqual([]);
    });
  }
}

const drawn = (body: string) =>
  `<!doctype html><html lang="en"><body style="margin:0;font:40px sans-serif">${body}</body></html>`;

for (const [name, body, fault] of [
  [
    "a word parted without a hyphen",
    '<h2 style="width:5ch;overflow-wrap:break-word">Conferences</h2>',
    "parted without a hyphen",
  ],
  [
    "a word that is left to the browser's own hyphens",
    '<h2 style="width:5ch;hyphens:auto;overflow-wrap:break-word">conferences</h2>',
    "parted without a hyphen",
  ],
  [
    "a heading past the window",
    '<h1 style="white-space:nowrap">Conferences, meetings and incentives</h1>',
    "out of its box",
  ],
  [
    "a price past its box",
    '<p style="width:3ch;background:#eee">₹98,000</p><p>In all</p>',
    "out of its box",
  ],
  [
    "a price that a box cuts off",
    '<div style="width:3ch;overflow:hidden"><p>₹98,000</p></div>',
    "out of its box",
  ],
]) {
  test(`@layout the large-text rules find ${name}`, async ({ page }) => {
    await page.setContent(drawn(body ?? ""));
    expect((await page.evaluate(findLargeTextFaults)).join()).toContain(fault);
  });
}

test("@layout the large-text rules let sound words pass", async ({ page }) => {
  await page.setContent(
    drawn(`<h2 style="width:12ch;overflow-wrap:break-word">Conferences</h2>
      <h2 style="width:7ch">Con&shy;ferences</h2><h3>Two words</h3>
      <div style="width:3ch;overflow:auto"><p>₹98,000</p></div><p style="background:#eee">₹98,000</p>`)
  );
  expect(await page.evaluate(findLargeTextFaults)).toEqual([]);
});

/** Wide scrollbars take room from the page, and the window still counts as that wide. */
const SCROLLBAR = 15;
for (const width of [768, 1024, 1440]) {
  test(`@layout the values on /about stand four across at the usual text size, ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ height: 844, width });
    await page.goto("/about", { waitUntil: "networkidle" });
    const values = page.locator("ul", {
      has: page.getByRole("heading", { name: "Sustainability" }),
    });
    for (const room of [width, width - SCROLLBAR]) {
      await page.addStyleTag({ content: `body { width: ${room}px }` });
      await page.waitForFunction((px) => document.body.clientWidth === px, room);
      const columns = await values.evaluate((list) => getComputedStyle(list).gridTemplateColumns);
      expect(columns.split(" ")).toHaveLength(4);
    }
  });
}
