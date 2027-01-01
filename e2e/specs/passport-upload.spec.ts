import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { expectConfirmDialog, holdToConfirmDelete } from "../helpers/confirm";
import { E2E_SKIP_REASON, hasE2eCredentials, requirePrecondition } from "../helpers/skip";
import { portalPages } from "../pages";

const { TravellersPage } = portalPages;

// Made up: an empty one-page PDF, never a real passport.
const MADE_UP_SCAN = {
  buffer: Buffer.from(
    "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
  ),
  mimeType: "application/pdf",
  name: "e2e-made-up-scan.pdf",
};

test.describe("@smoke Passport upload", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  // Needs a real backend: convex-test accepts the untyped file that Convex storage refuses.
  test("Operations uploads a passport, downloads the same file and deletes it", async ({
    browser,
  }) => {
    const { context, page } = await openPortalAs(browser, "operations");
    const travellers = new TravellersPage(page);
    const jobCode = await travellers.firstAvailableJobCode();
    requirePrecondition(
      Boolean(jobCode),
      "No Job Card available to add a disposable traveller to."
    );
    const travellerName = uniqueE2eLabel("E2E Passport Scan");
    await travellers.openTrip(jobCode);
    await travellers.addPerson(travellerName);

    const panel = await travellers.openPerson(travellerName);
    const scan = panel.getByRole("region", { name: "Passport scan" });
    // The page itself is drawn, which takes a browser: a flow only knows that the file is a PDF.
    const drawn = scan.locator("canvas").filter({ visible: true }).first();
    await scan.locator('input[type="file"]').setInputFiles(MADE_UP_SCAN);
    await expect(drawn).toBeVisible({ timeout: 20_000 });

    // Opened again it comes from the server, and not from what this page still holds.
    await page.reload();
    await expect(drawn).toBeVisible({ timeout: 20_000 });
    await expect(scan).not.toContainText("could not be drawn");
    const downloadPromise = page.waitForEvent("download");
    await scan.getByRole("link", { exact: true, name: "Download" }).click();
    const download = await downloadPromise;
    expect((await readFile(await download.path())).equals(MADE_UP_SCAN.buffer)).toBe(true);

    // Run cleanup removes the traveller but does not own passport files, so the picture goes here.
    await panel.getByRole("button", { exact: true, name: "Delete the passport" }).click();
    await expectConfirmDialog(page);
    await holdToConfirmDelete(page);
    await expect(page.getByText(`The passport of ${travellerName} is deleted.`)).toBeVisible({
      timeout: 15_000,
    });
    await page.reload();
    await expect(scan).toContainText("The CRM has no picture of this passport yet.");
    await context.close();
  });
});
