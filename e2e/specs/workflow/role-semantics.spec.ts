import { expect, type Locator, type Page, test } from "@playwright/test";
import { openPortalAs } from "../../helpers/auth";
import { uniqueE2eLabel } from "../../helpers/chainState";
import { expectConfirmDialog, holdToConfirmDelete } from "../../helpers/confirm";
import { fillPortalDate, isoDate } from "../../helpers/date";
import {
  expectEntityModalOpen,
  modalCombobox,
  modalField,
  modalSpinbutton,
  saveEntityModal,
} from "../../helpers/modal";
import { openRowMenu } from "../../helpers/records";
import { selectOptionByMatchingLabel } from "../../helpers/select";
import { E2E_SKIP_REASON, hasE2eCredentials } from "../../helpers/skip";

/** The head's button drops "(Head)" when the approver has no department head role. */
const HEAD_APPROVE_NAME = /^Approve(?: \(Head\))? for E2E HR$/;

/** Any stage's approve button. Each one is named after the stage and the person asking. */
function approveButtons(row: Locator) {
  return row.getByRole("button", { name: /^Approve\b/ });
}

/** A request waiting for this person. It opens on the first five, and is not in the table below. */
function waitingRequest(page: Page, reason: string) {
  return page
    .getByRole("region", { name: /^Waiting for approval/ })
    .getByRole("listitem")
    .filter({ hasText: reason });
}

test.describe("@workflow Exact role semantics", () => {
  test.skip(!hasE2eCredentials(), E2E_SKIP_REASON);

  test("[queries-contracting-deny-sales-decision] Contracting user does not see Sales Decision", async ({
    browser,
  }) => {
    const queryCode = "Q-E2E-INCOMPLETE-HANDOFF";
    // The same query offers Sales the decision, so its absence for Contracting means something.
    const { context: salesContext, page: salesPage } = await openPortalAs(browser, "sales");
    await salesPage.goto("/portal/queries");
    const salesRow = salesPage.locator("tbody tr").filter({ hasText: queryCode });
    await expect(salesRow.getByRole("button", { name: "Sales Decision" })).toBeVisible({
      timeout: 15_000,
    });
    await salesContext.close();

    const { context, page } = await openPortalAs(browser, "contracting");
    await page.goto("/portal/queries");
    await expect(
      page.getByRole("heading", { exact: true, level: 2, name: "All Sales Queries" })
    ).toBeVisible();
    const row = page.locator("tbody tr").filter({ hasText: queryCode });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Sales Decision" })).toHaveCount(0);
    const menu = await openRowMenu(row, queryCode);
    await expect(menu.getByRole("menuitem", { exact: true, name: "Files" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Sales Decision" })).toHaveCount(0);
    await context.close();
  });

  test("[leave-head-then-hr] Assigned head approves before HR final approval", async ({
    browser,
  }) => {
    const reason = uniqueE2eLabel("E2E two-stage leave");
    const { context: hrCreateContext, page: hrCreatePage } = await openPortalAs(browser, "hr");
    await hrCreatePage.goto("/portal/employees-on-leave");
    await hrCreatePage
      .getByTestId("portal-list-toolbar-actions")
      .getByRole("button", { name: /request leave|record leave/i })
      .first()
      .click();
    await expectEntityModalOpen(hrCreatePage);
    await selectOptionByMatchingLabel(modalCombobox(hrCreatePage, "Employee"), "E2E HR");
    await selectOptionByMatchingLabel(
      modalCombobox(hrCreatePage, "Leave Type"),
      "Leave Without Pay"
    );
    await fillPortalDate(modalField(hrCreatePage, "Start Date"), isoDate(21));
    await fillPortalDate(modalField(hrCreatePage, "End Date"), isoDate(22));
    await modalField(hrCreatePage, /reason for leave/i).fill(reason);
    await saveEntityModal(hrCreatePage);
    const hrPendingRow = hrCreatePage.locator("tr").filter({ hasText: reason });
    await expect(hrPendingRow).toBeVisible({ timeout: 15_000 });
    await expect(approveButtons(hrPendingRow)).toHaveCount(0);
    const hrPendingMenu = await openRowMenu(hrPendingRow, "leave for E2E HR");
    await expect(
      hrPendingMenu.getByRole("menuitem", { exact: true, name: "Delete leave for E2E HR" })
    ).toBeVisible();
    await expect(hrPendingMenu.getByRole("menuitem", { name: /^Approve\b/ })).toHaveCount(0);
    await hrCreateContext.close();

    const { context: headContext, page: headPage } = await openPortalAs(browser, "leave-head");
    await headPage.goto("/portal/employees-on-leave");
    const headWaiting = waitingRequest(headPage, reason);
    await expect(headWaiting).toBeVisible({ timeout: 15_000 });
    await expect(approveButtons(headWaiting)).toHaveCount(1);
    await headWaiting.getByRole("button", { name: HEAD_APPROVE_NAME }).click();
    // Decided, it leaves the queue for the table.
    const headRow = headPage.locator("tr").filter({ hasText: reason });
    await expect(headRow.getByText(/^Head approved, waits for/)).toBeVisible();
    await expect(headWaiting).toHaveCount(0);
    await expect(approveButtons(headRow)).toHaveCount(0);
    await headContext.close();

    const { context: hrFinalContext, page: hrFinalPage } = await openPortalAs(browser, "hr");
    await hrFinalPage.goto("/portal/employees-on-leave");
    const hrFinalRow = hrFinalPage.locator("tr").filter({ hasText: reason });
    const hrApprove = waitingRequest(hrFinalPage, reason).getByRole("button", {
      exact: true,
      name: "Approve (HR) for E2E HR",
    });
    await expect(hrApprove).toBeVisible({ timeout: 15_000 });
    await hrApprove.click();
    // The badge first: while the decision saves, the button has no approve name either.
    await expect(hrFinalRow.getByRole("img", { name: /leave granted/i })).toBeVisible();
    await expect(approveButtons(hrFinalRow)).toHaveCount(0);
    const hrFinalMenu = await openRowMenu(hrFinalRow, "leave for E2E HR");
    await hrFinalMenu
      .getByRole("menuitem", { exact: true, name: "Delete leave for E2E HR" })
      .click();
    await expectConfirmDialog(hrFinalPage);
    await holdToConfirmDelete(hrFinalPage);
    await expect(hrFinalRow).toHaveCount(0);
    await hrFinalContext.close();
  });

  test("[cement-role-scope] Cement roles cannot enumerate non-Cement work", async ({ browser }) => {
    // The non-Cement query exists and this row matches it, so its absence below means something.
    const { context: adminContext, page: adminPage } = await openPortalAs(browser, "admin");
    await adminPage.goto("/portal/queries");
    await adminPage.getByRole("searchbox").first().fill("E2E Non Cement Hidden");
    await expect(
      adminPage.locator("tbody tr").filter({ hasText: "E2E Non Cement Hidden" })
    ).toBeVisible({ timeout: 15_000 });
    await adminContext.close();

    for (const role of ["sales-cement", "contracting-cement"] as const) {
      const { context, page } = await openPortalAs(browser, role);
      await page.goto("/portal/queries");
      await expect(page.locator("tbody tr").filter({ hasText: "E2E Cement Visible" })).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.locator("tbody tr").filter({ hasText: "E2E Non Cement Hidden" })
      ).toHaveCount(0);
      await context.close();
    }
  });

  test("[proposal-incomplete-pricing-guard] Send to Sales refuses incomplete pricing", async ({
    browser,
  }) => {
    const { context, page } = await openPortalAs(browser, "contracting");
    await page.goto("/portal/proposals");
    const row = page.locator("tr").filter({ hasText: "E2E Incomplete Proposal Guard" });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row
      .getByRole("button", {
        exact: true,
        name: "Send to Sales for Q-E2E-INCOMPLETE-HANDOFF",
      })
      .click();
    await expect(
      page.getByRole("alert").filter({
        hasText: "Enter selling price and cost price on the proposal before sending it to Sales.",
      })
    ).toHaveText("Enter selling price and cost price on the proposal before sending it to Sales.");
    await page.getByRole("button", { exact: true, name: "Dismiss notification" }).click();
    await expect(row.getByText("Draft", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: /More actions for/ }).click();
    await page.getByRole("menuitem", { exact: true, name: "Edit" }).click();
    await expectEntityModalOpen(page);
    await modalSpinbutton(page, "Land Cost/Pax").fill("1000");
    await modalSpinbutton(page, "Selling Price per Person (pre-tax)").fill("2000");
    await saveEntityModal(page);
    await row
      .getByRole("button", {
        exact: true,
        name: "Send to Sales for Q-E2E-INCOMPLETE-HANDOFF",
      })
      .click();
    await expect(page.getByText(/Proposal sent to Sales/i)).toBeVisible({ timeout: 15_000 });
    await expect(row.getByText("With Sales", { exact: true })).toBeVisible();
    await context.close();
  });
});
