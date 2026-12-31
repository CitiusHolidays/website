import { expect, test } from "@playwright/test";
import { vercelProtectionBrowserHeaders } from "../../config/e2e/vercel-protection";
import { E2E_ROLE_PROFILE_KEYS, e2eStaffEmail } from "../fixtures/staffProfiles";
import { storageStatePath } from "../helpers/auth";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

test.describe("@critical @smoke Portal auth", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  for (const role of E2E_ROLE_PROFILE_KEYS) {
    test(`${role} Storage loads portal shell`, async ({ browser }) => {
      const context = await browser.newContext({
        extraHTTPHeaders: vercelProtectionBrowserHeaders(),
        storageState: storageStatePath(role),
      });
      const page = await context.newPage();
      await page.goto("/portal");
      await expect(page.getByRole("navigation").first()).toBeVisible({ timeout: 15_000 });
      await context.close();
    });
  }

  // On a sign-in of its own: signing out ends the session that the other specs share.
  test("hr signs in, signs out, and is asked to sign in again", async ({ browser }) => {
    const context = await browser.newContext({
      extraHTTPHeaders: vercelProtectionBrowserHeaders(),
    });
    const page = await context.newPage();
    await page.goto("/portal/approvals");
    await expect(page).toHaveURL(/\/auth\/connect/);
    await page.getByLabel(/email/i).fill(e2eStaffEmail("hr"));
    await page.getByLabel(/^password$/i).fill(process.env.E2E_STAFF_PASSWORD ?? "");
    await page.getByRole("button", { name: /sign in/i }).click();
    // Back to the page that was asked for.
    await expect(page).toHaveURL(/\/portal\/approvals/);
    await page.getByRole("button", { name: /Open account menu for/ }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).not.toHaveURL(/\/portal/);
    await page.goto("/portal/approvals");
    await expect(page).toHaveURL(/\/auth\/connect/);
    await context.close();
  });
});
