import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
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

test("admin: a lead is dismissed", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  await open(page, "/portal/inbound-leads");
  await openRow(page, "/portal/inbound-leads", rowNamed(page, "Journey Second Enquiry"));
  await recordDrawer(page).getByRole("button", { exact: true, name: "Dismiss lead" }).click();
  await expect(rowNamed(page, "Journey Second Enquiry")).toHaveCount(0);
});

test("admin: an expense and a leave are approved", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const approvals = await open(page, "/portal/approvals");
  await approvals.getByRole("button", { exact: true, name: "Approve APR-0001" }).click();
  await expect(approvals.getByRole("button", { name: "Approve APR-0001" })).toHaveCount(0);
  const leave = await open(page, "/portal/employees-on-leave");
  await leave.getByRole("button", { name: "Approve (Head) for E2E Sales" }).click();
  await expect(leave.getByRole("button", { name: "Approve (Head) for E2E Sales" })).toHaveCount(0);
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
});

test("admin: Accounts may open Job Cards and a tour manager is called", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const accounts = await open(page, "/portal/accounts/job-cards");
  await accounts.getByRole("tab", { name: "Job Card creators" }).click();
  await accounts.getByRole("button", { exact: true, name: "Enable E2E Accounts" }).click();
  await expect(accounts.getByRole("button", { name: "Disable E2E Accounts" })).toBeVisible();
  const managers = await open(page, "/portal/tour-managers");
  const call = managers.locator("tr").filter({ hasText: "Journey Traveller" }).last();
  await call.getByRole("button", { exact: true, name: "Done" }).click();
  await expect(call.locator("td").filter({ hasText: /^Done$/ })).toBeVisible();
});
