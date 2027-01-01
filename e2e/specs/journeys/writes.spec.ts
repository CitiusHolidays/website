import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { storageStatePath } from "../../helpers/auth";
import { selectOptionByMatchingLabel } from "../../helpers/select";
import {
  openPage,
  openRow,
  recordDrawer,
  recordRowNamed,
  recordRows,
  saveThing,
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

test("admin: Accounts may open Job Cards", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const accounts = await open(page, "/portal/accounts/job-cards");
  await accounts.getByRole("tab", { name: "Job Card creators" }).click();
  await accounts.getByRole("button", { exact: true, name: "Enable E2E Accounts" }).click();
  await expect(accounts.getByRole("button", { name: "Disable E2E Accounts" })).toBeVisible();
});

test("admin: a person is called, stays home and travels after all", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const list = "/portal/operations/people";
  const people = await open(page, list);
  const person = recordRowNamed(page, "Open Journey Companion");
  const row = people.locator("tr").filter({ hasText: "Journey Companion" });
  // Not called last: it is what the call starts as, so only a save after another shows that it works.
  for (const answer of ["Called", "No answer", "Not called"]) {
    await openRow(page, list, person);
    await selectOptionByMatchingLabel(
      recordDrawer(page).getByRole("combobox", { name: "Welcome call" }),
      new RegExp(`^${answer}$`)
    );
    await saveThing(page, "person");
    await expect(recordDrawer(page)).toHaveCount(0);
    await expect(row.getByText(answer, { exact: true })).toBeVisible();
  }
  await openRow(page, list, person);
  await recordDrawer(page).getByRole("button", { exact: true, name: "Not travelling" }).click();
  await expect(page.getByText("Journey Companion is not travelling.")).toBeVisible();
  await recordDrawer(page)
    .getByRole("button", { exact: true, name: "Travelling after all" })
    .click();
  await expect(page.getByText("Journey Companion is travelling after all.")).toBeVisible();
});

test("admin: everybody of a trip gets a room and their visas are applied for", async ({
  openAs,
}) => {
  const page = await openAs("admin", { saveData: true });
  const hotels = "/portal/operations/hotels";
  await open(page, hotels);
  await openRow(page, hotels, recordRowNamed(page, "Open Journey Textiles"));
  const press = (name: string) =>
    recordDrawer(page).getByRole("button", { exact: true, name }).click();
  const kindOfRoom = (people: string) =>
    recordDrawer(page).getByLabel(`Kind of room for ${people}`, { exact: true });
  await press("Put them together");
  await expect(kindOfRoom("Journey Companion, Journey Traveller")).toBeVisible();
  await press("Journey Traveller");
  await press("A room of their own");
  await expect(kindOfRoom("Journey Traveller")).toBeVisible();
  for (const name of ["Journey Traveller", "Journey Companion"]) {
    await press(name);
    await press("No room");
    await expect(kindOfRoom(name)).toHaveCount(0);
  }
  const give = recordDrawer(page).getByRole("button", { name: "Give 2 people a room each" });
  const answer = (name: string) =>
    page.getByRole("alertdialog").getByRole("button", { exact: true, name }).click();
  // It asks first, and one press takes both rooms back.
  await give.click();
  await answer("Give 2 rooms");
  await expect(give).toHaveCount(0);
  await press("Take 2 rooms back");
  await answer("Take the rooms back");
  await give.click();
  await answer("Give 2 rooms");
  await expect(give).toHaveCount(0);
  const trip = recordDrawer(page).locator('a[href^="/portal/operations/trip/"]').first();
  const id = ((await trip.getAttribute("href")) ?? "").split("/").at(-1);
  await page.goto(`/portal/operations/trip/${id}?thing=visas.${id}`);
  await recordDrawer(page).getByRole("button", { exact: true, name: "All applied for" }).click();
  await expect(page.getByText(/^\d+ visas are applied for\.$/)).toBeVisible();
});

test("admin: an outside tour manager's profile is saved", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const list = "/portal/operations/managers";
  await open(page, list);
  await openRow(page, list, recordRowNamed(page, "Open Journey External Relief"));
  await recordDrawer(page).getByLabel("Destinations handled").fill("Leh, Baku");
  await recordDrawer(page).getByRole("button", { exact: true, name: "Save profile" }).click();
  await expect(recordDrawer(page)).toHaveCount(0);
  await expect(
    workspaceMain(page).locator("li").filter({ hasText: "Journey External Relief" })
  ).toContainText("Leh, Baku");
});

test("admin: a hotel and a new group are saved", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  await page.goto("/portal/operations/trips");
  const trip = workspaceMain(page)
    .getByRole("link", { name: /^Journey Textiles/ })
    .first();
  const id = ((await trip.getAttribute("href")) ?? "").split("/").at(-1);
  await page.goto(`/portal/operations/trip/${id}?thing=hotel.${id}.new`);
  await recordDrawer(page)
    .getByRole("textbox", { name: /^Hotel\b/ })
    .fill("Journey Inn");
  await saveThing(page, "hotel");
  await expect(page.getByText("Journey Inn is saved.")).toBeVisible();

  await page.goto(`/portal/operations/trip/${id}?thing=group.${id}.new`);
  await recordDrawer(page).getByLabel("Number of people").fill("2");
  await saveThing(page, "group");
  await expect(page.getByText("The group is saved.")).toBeVisible();
});

test("admin: the note for a tour manager is saved", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  await page.goto("/portal/operations/trips");
  const trip = workspaceMain(page)
    .getByRole("link", { name: /^Journey Textiles/ })
    .first();
  const id = ((await trip.getAttribute("href")) ?? "").split("/").at(-1);
  await page.goto(`/portal/operations/trip/${id}?thing=tourManager.${id}`);
  const note = recordDrawer(page).getByLabel(/^Note for Journey Relief Manager/);
  await note.fill("Meet at gate 4 at nine.");
  await recordDrawer(page)
    .getByRole("button", { exact: true, name: "Save the note for Journey Relief Manager" })
    .click();
  await expect(page.getByText("The note is saved.")).toBeVisible();
  await page.reload();
  await expect(note).toHaveValue("Meet at gate 4 at nine.");
});

test("admin: a place is taken out of a destination page", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const main = await open(page, "/portal/destination-pages");
  await openRow(page, "/portal/destination-pages", rowNamed(page, "Baku"));
  const takeOut = main.getByRole("button", { exact: true, name: "Take out Baku" });
  await takeOut.click();
  await expect(takeOut).toHaveCount(0);
});
