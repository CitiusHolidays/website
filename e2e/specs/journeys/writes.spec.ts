import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { storageStatePath } from "../../helpers/auth";
import {
  openPage,
  openRow,
  recordDrawer,
  recordRows,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * The buttons that save with one press and that no workflow spec presses. Runs after the journeys that
 * read this company, because each press here changes one of its records.
 */
async function open(page: Page, href: string) {
  const { pages } = workspaceOf("admin");
  await openPage(page, pages.find((target) => target.href === href) ?? pages[0]);
  return workspaceMain(page);
}

const rowNamed = (page: Page, name: string) =>
  recordRows(page)
    .and(page.locator(`[aria-label^="Open ${name}"]`))
    .first();

test("admin: one lead becomes a query and another is dismissed", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  await open(page, "/portal/inbound-leads");
  await openRow(page, "/portal/inbound-leads", rowNamed(page, "Journey Website Enquiry"));
  await recordDrawer(page).getByRole("button", { exact: true, name: "Convert to Query" }).click();
  await expect(recordDrawer(page)).toContainText("created and linked to this inbound lead");
  await open(page, "/portal/inbound-leads");
  await openRow(page, "/portal/inbound-leads", rowNamed(page, "Journey Second Enquiry"));
  await recordDrawer(page).getByRole("button", { exact: true, name: "Dismiss lead" }).click();
  await expect(rowNamed(page, "Journey Second Enquiry")).toHaveCount(0);
});

test("admin: requests are approved from their rows and records", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const approvals = await open(page, "/portal/approvals");
  await approvals.getByRole("button", { exact: true, name: "Approve APR-0001" }).click();
  await expect(approvals.getByRole("button", { name: "Approve APR-0001" })).toHaveCount(0);
  await openRow(page, "/portal/approvals", rowNamed(page, "APR-0002"));
  const inRecord = recordDrawer(page).getByRole("button", { exact: true, name: "Approve" });
  await inRecord.click();
  // While it saves, the button only changes its words.
  await expect(recordDrawer(page).getByText("Approved", { exact: true }).first()).toBeVisible();

  const expenses = await open(page, "/portal/expenses");
  const inRow = expenses.locator('button[title="Finance approve"]').filter({ visible: true });
  await expect(inRow).toHaveCount(3);
  await inRow.first().click();
  await expect(inRow).toHaveCount(2);
  const waiting = expenses
    .locator("tr")
    .filter({ has: page.locator('button[title="Finance approve"]') });
  await openRow(page, "/portal/expenses", waiting.locator("[data-record-opener]").first());
  const ofExpense = recordDrawer(page).getByRole("button", {
    exact: true,
    name: "Finance approve",
  });
  await ofExpense.click();
  await expect(recordDrawer(page).getByText("Approved", { exact: true }).first()).toBeVisible();
});

test("admin: a leave is approved", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const leave = await open(page, "/portal/employees-on-leave");
  await leave.getByRole("button", { name: "Approve (Head) for E2E Sales" }).click();
  await expect(leave.getByRole("button", { name: "Approve (Head) for E2E Sales" })).toHaveCount(0);
});

// In a session of its own: this run has no email service, and the page logs that refusal as an error.
test("admin: a password reset is asked for", async ({ browser }) => {
  const context = await browser.newContext({ storageState: storageStatePath("admin") });
  const page = await context.newPage();
  const settings = await open(page, "/portal/settings");
  await settings.getByRole("button", { name: "More actions for E2E Sales Cement" }).click();
  await page.getByRole("menuitem", { name: "Send password reset" }).click();
  await expect(page.getByText("Failed to send password setup email")).toBeVisible();
  await context.close();
});

test("admin: a Job Card moves on and its app pilot starts", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const main = await open(page, "/portal/job-cards");
  await openRow(page, "/portal/job-cards", rowNamed(page, "JC/ES/001/"));
  const move = main.getByRole("button", { exact: true, name: "Move to In Operations" });
  await move.click();
  await expect(move).toHaveCount(0);
  await expect(page.getByText(/moved to In Operations\.$/)).toBeVisible();
  await main.getByRole("button", { exact: true, name: "Start pilot" }).click();
  await expect(main.getByText("Pilot started.")).toBeVisible();
  await main.getByRole("button", { exact: true, name: "Stop pilot" }).click();
  await main.getByRole("button", { name: /^Stop/ }).first().click();
  await expect(main.getByText("Pilot stopped.")).toBeVisible();
});

test("admin: Accounts may open Job Cards and a tour manager is called", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const accounts = await open(page, "/portal/accounts/job-cards");
  await accounts.getByRole("tab", { name: "Job Card creators" }).click();
  await accounts.getByRole("button", { exact: true, name: "Enable E2E Accounts" }).click();
  await expect(accounts.getByRole("button", { name: "Disable E2E Accounts" })).toBeVisible();
  const managers = await open(page, "/portal/tour-managers");
  const call = managers.locator("tr").filter({ hasText: "Journey Traveller" }).last();
  // Pending last: it is what the call starts as, so only a press after another shows that it works.
  for (const status of ["Done", "No response", "Pending"]) {
    await call.getByRole("button", { exact: true, name: status }).click();
    await expect(
      call
        .locator("td")
        .filter({ hasNot: page.getByRole("button") })
        .getByText(status, { exact: true })
    ).toBeVisible();
  }
});

test("admin: a place is taken out of a destination page", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const main = await open(page, "/portal/destination-pages");
  await openRow(page, "/portal/destination-pages", rowNamed(page, "Baku"));
  const takeOut = main.getByRole("button", { exact: true, name: "Take out Baku" });
  await takeOut.click();
  await expect(takeOut).toHaveCount(0);
});
