import { expect, type Page, test } from "@playwright/test";
import { SIZES } from "../helpers/layout";

/**
 * Somebody types before the page's scripts are there. Their words have to be readable at once, and the
 * label has to stand where it stands afterwards. What is sent is held by src/lib/earlyTyping.mounted.test.jsx.
 */
const PAGES = ["/contact", "/auth/guest?mode=signup"];
const TYPED = "asha@example.test";
const TEXT_FIELDS =
  "form :is(input:not([type=checkbox], [type=hidden], [tabindex='-1']), textarea):visible";
/** The label comes to rest in 160 ms. */
const RESTING_MS = 400;

test.use({ video: "off" });

/** Where every label is, beside its field. */
const labelsOf = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>("form input, form textarea")].flatMap(
      (field) => {
        const label = field.labels?.[0];
        if (!(label && field.value) || label.contains(field)) {
          return [];
        }
        const [above, box] = [label.getBoundingClientRect(), field.getBoundingClientRect()];
        const firstLine = box.top + Number.parseFloat(getComputedStyle(field).paddingTop);
        const isOnWords = above.bottom > firstLine && above.top < box.bottom;
        return [{ isOnWords, name: field.name, place: Math.round(above.top - box.top) }];
      }
    )
  );

for (const { height, name: size, width } of SIZES) {
  for (const path of PAGES) {
    test(`@layout ${size}: words typed early on ${path} are not under their label`, async ({
      page,
    }) => {
      await page.setViewportSize({ height, width });
      const { promise: held, resolve: letThrough } = Promise.withResolvers<void>();
      await page.route("**/_next/static/**/*.js", async (route) => {
        await held;
        await route.continue();
      });
      await page.goto(path, { waitUntil: "commit" });
      const fields = page.locator(TEXT_FIELDS);
      await expect(fields.first()).toBeVisible();
      for (const field of await fields.all()) {
        await field.click();
        await page.keyboard.type(TYPED);
      }
      await page.waitForTimeout(RESTING_MS);
      const early = await labelsOf(page);
      expect(early.length).toBeGreaterThan(2);
      expect(early.filter(({ isOnWords }) => isOnWords)).toEqual([]);
      letThrough();
      await page.waitForFunction(() =>
        Object.keys(document.querySelector("form") ?? {}).some((key) => key.startsWith("__react"))
      );
      await page.waitForTimeout(RESTING_MS);
      const ready = await labelsOf(page);
      expect(ready.map(({ name }) => name)).toEqual(early.map(({ name }) => name));
      // A font that comes late can move a line by a pixel.
      const moved = ready.filter(
        ({ place }, index) => Math.abs(place - (early[index]?.place ?? 0)) > 1
      );
      expect(moved).toEqual([]);
    });
  }
}

test("@layout Contact has every field again after Back, when the page is loaded again", async ({
  page,
}) => {
  const typed = {
    email: TYPED,
    message: "Two people",
    name: "Asha Rao",
    phone: "+91 98000 00000",
    subject: "Kashmir in May",
  };
  const isReady = () =>
    page.waitForFunction(
      () => document.querySelector('[name="subject"]')?.getAttribute("autocomplete") === "off"
    );
  await page.goto("/contact");
  await isReady();
  for (const [name, text] of Object.entries(typed)) {
    await page.locator(`form [name="${name}"]`).fill(text);
  }
  await page.locator('form [name="consent"]').check();
  await page.goto("/policies");
  await page.goBack();
  await isReady();
  for (const [name, text] of Object.entries(typed)) {
    await expect(page.locator(`form [name="${name}"]`)).toHaveValue(text);
  }
  await expect(page.locator('form [name="consent"]')).toBeChecked();
});
