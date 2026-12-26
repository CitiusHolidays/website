import { instant } from "@next/playwright";
import { expect, test } from "@playwright/test";

const CASES = [
  {
    finalHeading: /we plan the whole trip/i,
    instantHeading: /we plan the whole trip/i,
    path: "/",
  },
  {
    finalHeading: "Kailash Mansarovar Yatra 2026",
    instantHeading: /Spiritual Trail|Kailash Mansarovar Yatra 2026/i,
    path: "/pilgrimage/kailash-mansarovar-14day",
  },
] as const;

test.describe("Credential-free public instant navigation", () => {
  for (const route of CASES) {
    test(`${route.path} Exposes useful instant and final content`, async ({ page, baseURL }) => {
      await instant(
        page,
        async () => {
          await page.goto(route.path);
          await expect(page.getByRole("link", { exact: true, name: "Citius" })).toBeVisible();
          await expect(page.getByRole("heading", { name: route.instantHeading })).toBeVisible();
        },
        { baseURL }
      );
      await expect(page.getByRole("heading", { name: route.finalHeading })).toBeVisible();
    });
  }

  test("A retired Sacred Bharat trail address opens Sacred Bharat", async ({ page }) => {
    await page.goto("/sacred-bharat/trails/shiva-trail");
    await expect(page).toHaveURL(/\/sacred-bharat$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
