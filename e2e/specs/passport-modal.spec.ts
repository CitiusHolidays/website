import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { expectConfirmDialog, holdToConfirmDelete } from "../helpers/confirm";
import { expectEntityModalOpen, saveEntityModal } from "../helpers/modal";
import { openRowMenu } from "../helpers/records";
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

test.describe("@smoke Passport upload modal shell", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("[passport-upload-modal] Operations opens passport upload modal and cancels", async ({
    browser,
  }) => {
    const { context, page } = await openPortalAs(browser, "operations");
    const travellers = new TravellersPage(page);
    let travellerName = "";

    await page.goto("/portal/passport");
    const uploadRows = page.locator("tr").filter({
      has: page.getByRole("button", { name: /upload passport scan|upload scan/i }),
    });

    if ((await uploadRows.count()) === 0) {
      await travellers.open();
      const jobCode = await travellers.firstAvailableJobCardLabel();
      requirePrecondition(
        Boolean(jobCode),
        "No Job Card options available for disposable traveller precondition."
      );

      travellerName = uniqueE2eLabel("E2E Passport Traveller");
      if (!jobCode) {
        throw new Error("Passport E2E setup did not create a Job Card");
      }
      await travellers.createTraveller(jobCode, travellerName);
      await expectEntityModalOpen(page);
      await saveEntityModal(page);
      await expect(travellers.travellerRow(travellerName)).toBeVisible({ timeout: 15_000 });
      await page.goto("/portal/passport");
    }

    const row = travellerName
      ? page.locator("tr").filter({ hasText: travellerName })
      : uploadRows.first();
    if (!travellerName) {
      travellerName = ((await row.locator('td[data-kind="identity"]').textContent()) || "").trim();
      expect(travellerName).not.toBe("");
    }

    await row.getByRole("button", { name: /upload passport scan|upload scan/i }).click();

    await expect(
      page.getByRole("heading", { name: `Upload & Encrypt Passport: ${travellerName}` })
    ).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#passport-file-input")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: /upload & encrypt passport/i })).toBeHidden();
    await context.close();
  });

  // Needs a real backend: convex-test accepts the untyped file that Convex storage refuses.
  test("Operations uploads a scan, downloads the same file and deletes it", async ({ browser }) => {
    const { context, page } = await openPortalAs(browser, "operations");
    const travellers = new TravellersPage(page);
    await travellers.open();
    const jobCode = await travellers.firstAvailableJobCardLabel();
    requirePrecondition(
      Boolean(jobCode),
      "No Job Card options available for disposable traveller precondition."
    );
    const travellerName = uniqueE2eLabel("E2E Passport Scan");
    await travellers.createTraveller(jobCode ?? "", travellerName);
    await expectEntityModalOpen(page);
    await saveEntityModal(page);
    await expect(travellers.travellerRow(travellerName)).toBeVisible({ timeout: 15_000 });

    await page.goto("/portal/passport");
    // The import spec leaves more passengers than one page holds, and this traveller may not be on it.
    await travellers.search(travellerName);
    const row = page.locator("tr").filter({ hasText: travellerName });
    await row.getByRole("button", { name: /upload passport scan|upload scan/i }).click();
    await page.locator("#passport-file-input").setInputFiles(MADE_UP_SCAN);
    await page.getByRole("button", { name: "Encrypt & Upload" }).click();
    await expect(page.getByText("Passport scan uploaded and encrypted successfully.")).toBeVisible({
      timeout: 20_000,
    });

    await row.getByRole("button", { name: "Decrypt & View" }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("link", { exact: true, name: "Download" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(MADE_UP_SCAN.name);
    expect((await readFile(await download.path())).equals(MADE_UP_SCAN.buffer)).toBe(true);

    // Run cleanup removes the traveller but does not own passport files, so the scan goes here.
    await page.goto("/portal/passport");
    await travellers.search(travellerName);
    const menu = await openRowMenu(row, travellerName);
    await menu.getByRole("menuitem", { exact: true, name: "Delete Document" }).click();
    await expectConfirmDialog(page);
    await holdToConfirmDelete(page);
    await expect(row.getByRole("button", { name: /upload passport scan/i })).toBeVisible({
      timeout: 15_000,
    });
    await context.close();
  });
});
