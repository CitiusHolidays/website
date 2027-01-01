import { expect, test } from "@playwright/test";
import { FAULTS, SOUND } from "../helpers/layoutRuleCases";
import { findLayoutFaults } from "../helpers/layoutRules";
import known from "../layout/known-faults.json";

/** Only ever lower this. */
const KNOWN_TODAY = 15;

/** The rules themselves: each planted fault is named, and a sound page has none. */
test.use({ hasTouch: true, isMobile: true, video: "off", viewport: { height: 844, width: 390 } });

async function faultsOf(page: import("@playwright/test").Page, body: string) {
  await page.setContent(
    `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0">${body}</body></html>`
  );
  const found = await page.evaluate(findLayoutFaults, { isPhone: true, smallestTarget: 24 });
  return found.map(({ part, rule }) => `${rule}: ${part}`);
}

test("@layout the list of known faults only gets shorter", () => {
  expect(known.length).toBeLessThanOrEqual(KNOWN_TODAY);
  expect(known.filter(({ why }) => why.length < 20)).toEqual([]);
});

test("@layout a sound page has no fault", async ({ page }) => {
  expect(await faultsOf(page, SOUND)).toEqual([]);
});

for (const [name, [body, fault]] of Object.entries(FAULTS)) {
  test(`@layout the rules find ${name}`, async ({ page }) => {
    const found = await faultsOf(page, body);
    expect(found.some((each) => each.startsWith(fault))).toBe(true);
  });
}
