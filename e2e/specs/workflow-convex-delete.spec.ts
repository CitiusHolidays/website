import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { travellerExists } from "../helpers/backend";
import { uniqueE2eLabel } from "../helpers/chainState";
import { expectConfirmDialog, holdToConfirmDelete } from "../helpers/confirm";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";
import { portalPages } from "../pages";

const { TravellersPage } = portalPages;

test.describe("@workflow Convex delete assertion", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);
  test.skip(!process.env.E2E_SEED_SECRET, "Set E2E_SEED_SECRET for Convex backend assertions.");

  test("Traveller delete removes backend row", async ({ browser }) => {
    const travellerName = uniqueE2eLabel("E2E Convex Delete");
    const { context, page } = await openPortalAs(browser, "operations");
    const travellers = new TravellersPage(page);
    await travellers.openTrip("JC-E2E-WORKFLOW-EO");
    await travellers.addPerson(travellerName);
    expect(await travellerExists(travellerName)).toBe(true);

    const panel = await travellers.openPerson(travellerName);
    await panel.getByRole("button", { exact: true, name: "Delete from the trip" }).click();
    await expectConfirmDialog(page);
    await holdToConfirmDelete(page);
    await expect(travellers.person(travellerName)).toHaveCount(0, { timeout: 15_000 });
    expect(await travellerExists(travellerName)).toBe(false);
    await context.close();
  });
});
