import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { E2E_SKIP_REASON, hasE2eCredentials, requirePrecondition } from "../helpers/skip";
import { recordDrawer } from "../helpers/workspacePages";
import { portalPages } from "../pages";

const { TravellersPage } = portalPages;

test.describe("@smoke A person's passport in Operations", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("[passport-upload-modal] Operations opens a person without a passport and closes", async ({
    browser,
  }) => {
    const { context, page } = await openPortalAs(browser, "operations");
    const travellers = new TravellersPage(page);
    const jobCode = await travellers.firstAvailableJobCode();
    requirePrecondition(
      Boolean(jobCode),
      "No Job Card available to add a disposable traveller to."
    );
    const travellerName = uniqueE2eLabel("E2E Passport Traveller");
    await travellers.openTrip(jobCode);
    await travellers.addPerson(travellerName);

    const panel = await travellers.openPerson(travellerName);
    const scan = panel.getByRole("region", { name: "Passport scan" });
    await expect(scan).toContainText("The CRM has no picture of this passport yet.");
    await expect(scan.locator('input[type="file"]')).toBeAttached();
    await expect(panel.getByRole("button", { exact: true, name: "Compare" })).toHaveCount(0);
    await panel.getByRole("button", { exact: true, name: "Close" }).click();
    await expect(recordDrawer(page)).toHaveCount(0);
    await expect(travellers.person(travellerName)).toBeVisible();
    await context.close();
  });
});
