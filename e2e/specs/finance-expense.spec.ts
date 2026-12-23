import { expect, test } from "@playwright/test";
import { openPortalAs } from "../helpers/auth";
import { uniqueE2eLabel } from "../helpers/chainState";
import { fillPortalDate, isoDate } from "../helpers/date";
import { expectEntityModalOpen, modalField, saveEntityModal } from "../helpers/modal";
import { listCell, showListColumn } from "../helpers/records";
import { selectOptionByMatchingLabel } from "../helpers/select";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../helpers/skip";

test.describe("@smoke Finance expense flow", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("[finance-expense-create] Finance creates an owned draft expense", async ({ browser }) => {
    const paidBy = uniqueE2eLabel("E2E Finance Paid By");
    const { context, page } = await openPortalAs(browser, "finance");
    await page.goto("/portal/expenses");
    await page
      .getByTestId("portal-list-toolbar-actions")
      .getByRole("button", { name: "Add Expense" })
      .click();
    await expectEntityModalOpen(page);

    await selectOptionByMatchingLabel(modalField(page, "Expense Type"), "Office / General");
    await fillPortalDate(modalField(page, "Expense Date"), isoDate());
    await selectOptionByMatchingLabel(modalField(page, "Category"), "F&B");
    await modalField(page, "Paid By").fill(paidBy);
    await modalField(page, "Card Amount").fill("100");
    await saveEntityModal(page);

    await showListColumn(page, "Paid by");
    const row = page.locator("tr").filter({ hasText: paidBy });
    await expect(await listCell(row, "Paid by")).toHaveText(paidBy);
    await expect(
      row.getByRole("button", { exact: true, name: "Submit for approval" })
    ).toBeVisible();
    await context.close();
  });
});
