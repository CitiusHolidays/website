import { expect, test } from "@playwright/test";
import { e2eStaffEmail } from "../fixtures/staffProfiles";
import { openCustomerAccount } from "../helpers/auth";
import { askBackend } from "../helpers/backend";
import { screenshot } from "../helpers/picture";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

/** Pages outside the Staff Workspace that only a real sign-in or the real sign-in service reaches. */
async function refusedEmails() {
  const count = await askBackend(
    'return (await ctx.db.query("authEmailDeliveries").collect()).filter(row => row.failureCode === "provider_not_configured").length;'
  );
  if (!Number.isSafeInteger(count)) {
    throw new Error("Expected aggregate test-target auth receipt count");
  }
  return Number(count);
}

test.describe("@review customer account and password recovery", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("Customer profile draft keeps existing values and survives tab changes", async ({
    browser,
  }, testInfo) => {
    const { context, page } = await openCustomerAccount(browser);
    try {
      await page.setViewportSize({ height: 1000, width: 1440 });
      await page.goto("/account");
      await page.getByRole("button", { exact: true, name: "Profile" }).click();
      await page.getByRole("button", { exact: true, name: "Edit Details" }).click();
      const name = page.getByRole("textbox", { exact: true, name: "Full Name" });
      await expect(name).toHaveValue("E2E Customer");
      await name.fill("E2E Customer review draft");
      await screenshot(page, testInfo, "customer-profile-draft-desktop");
      await page.getByRole("button", { exact: true, name: "Settings" }).click();
      await page.getByRole("button", { exact: true, name: "Profile" }).click();
      await expect(name).toHaveValue("E2E Customer review draft");
      await page.setViewportSize({ height: 844, width: 390 });
      await screenshot(page, testInfo, "customer-profile-draft-phone");
      await page.getByRole("button", { exact: true, name: "Cancel" }).click();
      await expect(page.getByText("E2E Customer", { exact: true }).last()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("Local authentication renders the real reset email without a configured provider", async ({
    page,
  }, testInfo) => {
    const before = await refusedEmails();
    await page.goto("/auth/forgot-password");
    await page.getByRole("textbox", { name: /Email/ }).fill(e2eStaffEmail("sales"));
    await page.getByRole("button", { exact: true, name: "Send reset link" }).click();
    await expect(page.locator("#forgot-password-status")).toBeVisible();
    await expect.poll(refusedEmails).toBeGreaterThan(before);
    await screenshot(page, testInfo, "auth-recovery-generic-result");
  });
});
