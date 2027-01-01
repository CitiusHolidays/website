import { Buffer } from "node:buffer";
import { expect, type Locator, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { setExtraRoles } from "../helpers/backend";
import { uniqueE2eLabel } from "../helpers/chainState";
import { openRowMenu } from "../helpers/records";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";
import { recordDrawer } from "../helpers/workspacePages";
import { portalPages } from "../pages";

const { TravellersPage } = portalPages;

/** Heads Operations, so they can assign the tour manager as well. */
const TOUR_MANAGER = "leave-head";
const JOB_CARD = "JC-E2E-WORKFLOW-EO";
// Made up: a plain blue picture.
const PICTURE = {
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAfUlEQVRoge2SAQkAURSDFsVAF8/AF2M8/sAAOhY+T5O6AQuwviK7kHdJ3YAFWF+RXci7pG7AAqyvyC7kXVI3YAHWV2QX8i6pG7AA6yuyC3mX1A1YgPUV2YW8S+oGLMD6iuxC3iV1AxZgfUV2Ie+SugELsL4iu5B3Sd2AxwN+bXkAtRW2MDEAAAAASUVORK5CYII=",
    "base64"
  ),
  mimeType: "image/png",
  name: "e2e-made-up-photo.png",
};

/** The picture came back from storage and could be drawn. */
async function expectPictureDrawn(place: Locator) {
  const link = place.getByRole("link").filter({ hasText: PICTURE.name });
  await expect(link).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() =>
      link
        .locator("img")
        .first()
        .evaluate((image: HTMLImageElement) => image.naturalWidth)
    )
    .toBeGreaterThan(0);
}

// Both need a real backend: each route first stores the photo as it came, and convex-test accepts a
// file there that Convex storage can refuse.
test.describe("@smoke Tour photos", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("The tour manager adds a photo to a team note", async ({ browser }) => {
    // Only a trip's own tour manager writes team notes, and no profile is one from the start.
    await setExtraRoles(TOUR_MANAGER, ["Tour Manager"]);
    const { context, page } = await openPortalAs(browser, TOUR_MANAGER);
    await new TravellersPage(page).openTrip(JOB_CARD);
    const trip = new URL(page.url()).pathname;
    await page.goto(`${trip}?thing=tourManager.${trip.split("/").at(-1)}`);
    const panel = recordDrawer(page);
    await panel.getByRole("button", { exact: true, name: "Choose E2E Leave Head" }).click();
    // The panel's heading says the same of them for a moment, before the panel closes.
    const message = page.locator("[data-sonner-toast]");
    await expect(message.getByText(/^E2E Leave Head leads /)).toBeVisible({ timeout: 15_000 });

    await page.goto("/portal/job-cards");
    const menu = await openRowMenu(page.locator("main"), JOB_CARD);
    await menu.getByRole("menuitem", { exact: true, name: "Earlier team notes" }).click();
    const comment = uniqueE2eLabel("E2E team note");
    await page.getByLabel("Comments").fill(comment);
    await page.getByRole("button", { exact: true, name: "Save feedback" }).click();
    const note = page.getByRole("article").filter({ hasText: comment });
    await expect(note).toBeVisible({ timeout: 15_000 });
    await note.getByLabel(/^Add photo to/).setInputFiles(PICTURE);
    await expectPictureDrawn(note);
    await context.close();
    await setExtraRoles(TOUR_MANAGER, []);
  });

  test("A traveller adds a photo through a feedback link, and Operations sees it", async ({
    browser,
  }) => {
    const { context, page } = await openPortalAs(browser, "operations");
    await page.goto("/portal/job-cards");
    const menu = await openRowMenu(page.locator("main"), JOB_CARD);
    await menu.getByRole("menuitem", { exact: true, name: "Traveller feedback" }).click();
    await page.getByRole("button", { exact: true, name: "Create feedback link" }).click();
    const link = page.getByLabel("Traveller feedback link");
    await expect(link).toHaveValue(/\/tour-feedback#/, { timeout: 15_000 });

    // The traveller has no account, so the link opens in a browser that knows nobody.
    const traveller = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const form = await traveller.newPage();
    await form.goto(await link.inputValue());
    const comment = uniqueE2eLabel("E2E traveller answer");
    await form.getByRole("textbox").nth(1).fill(comment);
    await form.getByRole("button", { exact: true, name: "Submit feedback" }).click();
    await expect(form.getByRole("heading", { name: "Thank you for sharing." })).toBeVisible();
    await form.getByLabel("Choose a photo").setInputFiles(PICTURE);
    await expect(form.getByText("1 of 8 photos uploaded.")).toBeVisible({ timeout: 20_000 });
    await traveller.close();

    await expectPictureDrawn(page.getByRole("article").filter({ hasText: comment }));
    await context.close();
  });
});
