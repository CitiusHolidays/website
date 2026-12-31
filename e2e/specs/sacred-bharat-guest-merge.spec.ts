import { expect, test } from "@playwright/test";
import { openCustomerAccount } from "../helpers/auth";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

const GUEST_DRAFT_KEY = "citius-sacred-bharat-draft";

test.describe("@criticaL Sacred Bharat guest progress", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("Merges one guest draft into the authenticated account and clears the local copy", async ({
    browser,
  }) => {
    const { context, page } = await openCustomerAccount(browser);
    await page.goto("/sacred-bharat/leaderboard");
    await page.evaluate(
      ({ key }) => {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            templeIds: ["kedarnath"],
            visits: [{ templeId: "somnath", visitedOn: "2019-02" }],
            wishlist: [{ itemId: "shiva-trail", itemType: "trail" }],
          })
        );
      },
      { key: GUEST_DRAFT_KEY }
    );
    await page.goto("/sacred-bharat/passport");

    await expect(page.getByText("Your passport is saved to your account.")).toBeVisible({
      timeout: 30_000,
    });
    await expect
      .poll(() => page.evaluate((key) => window.localStorage.getItem(key), GUEST_DRAFT_KEY))
      .toBeNull();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Two lamps lit");
    await expect(page.getByText("Visited February 2019, 120 points earned")).toBeVisible();
    await context.close();
  });
});
