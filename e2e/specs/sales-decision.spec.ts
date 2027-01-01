import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import {
  cancelEntityModal,
  expectEntityModalOpen,
  modalCombobox,
  modalField,
  saveEntityModal,
} from "../helpers/modal";
import { listCell, showListColumn } from "../helpers/records";
import { selectedOptionLabel, selectOptionByMatchingLabel } from "../helpers/select";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";
import { portalPages } from "../pages";

const { ProposalsPage, QueriesPage } = portalPages;

test.describe("@critical Sales decision under discussion", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("Sales records proposal under discussion", async ({ browser }) => {
    const clientName = uniqueE2eLabel("E2E Discussion");
    const { context: salesContext, page: salesPage } = await openPortalAs(browser, "sales");
    const queries = new QueriesPage(salesPage);
    await queries.open();
    await queries.createQuery(clientName);
    await expectEntityModalOpen(salesPage);
    await saveEntityModal(salesPage);
    const queryRow = queries.queryRow(clientName);
    await expect(queryRow).toBeVisible({ timeout: 15_000 });
    await showListColumn(salesPage, "Submitted");
    await expect(await listCell(queryRow, "Submitted")).toHaveText(/^\d{2}\/\d{2}\/\d{4}/);
    await salesContext.close();

    const { context: contractingContext, page: contractingPage } = await openPortalAs(
      browser,
      "contracting"
    );
    const proposals = new ProposalsPage(contractingPage);
    await proposals.open();
    await proposals.createProposalForQuery(clientName);
    await expectEntityModalOpen(contractingPage);
    await saveEntityModal(contractingPage);
    await proposals
      .proposalRow(clientName)
      .getByRole("button", { name: /send to sales/i })
      .click();
    await contractingContext.close();

    const { context, page } = await openPortalAs(browser, "sales");
    await page.goto("/portal/queries");
    const row = page.locator("tr").filter({ hasText: clientName });
    // A new query already counts as under discussion, so another decision comes first: only then does
    // recording "Under Discussion" change what is saved.
    await row.getByRole("button", { name: "Sales Decision" }).click();
    await expectEntityModalOpen(page);
    await selectOptionByMatchingLabel(
      modalCombobox(page, "Sales Decision"),
      "Date/Destination Change Required"
    );
    await modalField(page, /^Destination$/).fill("Tbilisi");
    await saveEntityModal(page);
    await expect(row.getByRole("img", { name: /^Negotiation: Sales and the client/ })).toBeVisible({
      timeout: 15_000,
    });

    await row.getByRole("button", { name: "Sales Decision" }).click();
    await expectEntityModalOpen(page);
    await selectOptionByMatchingLabel(modalCombobox(page, "Sales Decision"), "Under Discussion");
    await saveEntityModal(page);
    // Not page text: the client's own name contains "Discussion".
    await expect(row.getByRole("img", { name: /proposal stage/i })).toBeVisible({
      timeout: 15_000,
    });
    await row.getByRole("button", { name: "Sales Decision" }).click();
    await expectEntityModalOpen(page);
    await expect
      .poll(() => selectedOptionLabel(modalCombobox(page, "Sales Decision")))
      .toBe("Under Discussion");
    await cancelEntityModal(page);
    await context.close();
  });
});
