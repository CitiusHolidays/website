import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { saveEntityModal } from "../helpers/modal";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";
import { portalPages } from "../pages";

const { QueriesPage } = portalPages;

/**
 * The one thing about two people that a flow in memory only imitates: a save travels to a real backend
 * and changes a page that another person has open. What the page then says is for the flows.
 */
test.describe("@critical Live connection", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("A query that Sales saves shows in a Director's open list without a reload", async ({
    browser,
  }) => {
    const director = await openPortalAs(browser, "admin");
    const sales = await openPortalAs(browser, "sales");
    const watched = new QueriesPage(director.page);
    const queries = new QueriesPage(sales.page);
    await Promise.all([watched.open(), queries.open()]);
    await expect(director.page.locator("tbody tr").first()).toBeVisible();
    const clientName = uniqueE2eLabel("E2E Live Client");
    await queries.createQuery(clientName);
    await saveEntityModal(sales.page);
    await expect(watched.queryRow(clientName)).toBeVisible();
    await director.context.close();
    await sales.context.close();
  });
});
