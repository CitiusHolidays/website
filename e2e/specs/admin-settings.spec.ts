import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { expectEntityModalOpen, modalTextbox } from "../helpers/modal";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

test.describe("@smoke Admin settings staff modal", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("[admin-settings-open-create] Admin opens staff modal and cancels", async ({ browser }) => {
    const { context, page } = await openPortalAs(browser, "admin");
    await page.goto("/portal/settings");
    await page
      .getByTestId("portal-list-toolbar-actions")
      .getByRole("button", { name: "Add Staff" })
      .click();
    await expectEntityModalOpen(page);
    await modalTextbox(page, /^Name/).fill(uniqueE2eLabel("E2E Staff"));
    await modalTextbox(page, /^Email/).fill(`e2e-staff-${Date.now()}@citius-e2e.test`);
    // Cancel asks first, because the form holds unsaved details.
    await page.getByTestId("portal-entity-modal-cancel").click();
    await page.getByRole("button", { exact: true, name: "Discard changes" }).click();
    await expect(page.getByTestId("portal-entity-modal")).toBeHidden();
    await context.close();
  });
});
