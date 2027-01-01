import { expect, test } from "@playwright/test";
import { openCustomerAccount } from "../helpers/auth";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

test.describe("@criticaL Customer Account entitlement", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("Shows the explicit read-only confirmed trip without Staff or payment data", async ({
    browser,
  }) => {
    const { context, page } = await openCustomerAccount(browser);
    await page.goto("/account");

    await expect(
      page.getByRole("heading", { exact: true, level: 2, name: "Your confirmed trip" })
    ).toBeVisible({ timeout: 30_000 });
    const packet = page.locator("article").filter({ hasText: "Q-E2E-CUSTOMER-ACCOUNT" });
    await expect(packet).toBeVisible();
    await expect(packet.getByRole("heading", { name: "E2E Customer Journey" })).toBeVisible();
    await expect(packet.getByText("You organise this trip")).toBeVisible();
    await expect(packet.getByText("In preparation")).toBeVisible();
    await expect(packet.getByText("We have your booking")).toBeVisible();
    await expect(packet.getByText(/You cannot change it here/)).toBeVisible();
    await expect(packet.getByText(/selling price|tax rate|created by|payment id/i)).toHaveCount(0);

    await page.getByRole("button", { exact: true, name: "Profile" }).click();
    await expect(page.getByText("e2e-customer@citius-e2e.test", { exact: true })).toBeVisible();
    await context.close();
  });
});
