import { expect } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { fillPortalDate } from "../../helpers/date";
import { openRowMenu } from "../../helpers/records";
import { selectOptionByMatchingLabel } from "../../helpers/select";
import { openPage, recordDrawer, workspaceMain, workspaceOf } from "../../helpers/workspacePages";

const pageOf = (role: Parameters<typeof workspaceOf>[0], href: string) => {
  const { pages } = workspaceOf(role);
  return pages.find((page) => page.href === href) ?? pages[0];
};

/** Nobody else presses these: each spec below has its record or its person to itself. */
test("sales: clocks in and out", async ({ openAs }) => {
  const page = await openAs("sales");
  await openPage(page, pageOf("sales", "/portal/office-check-in"));
  const main = workspaceMain(page);
  await expect(main).toContainText("Journey Office");
  await main.getByRole("button", { exact: true, name: "Clock in" }).click();
  await expect(main.getByText("Clock-in recorded.")).toBeVisible();
  await expect(main.getByText(/^In since /)).toBeVisible();
  await main.getByRole("button", { exact: true, name: "Clock out" }).click();
  await expect(main.getByText("Clock-out recorded.")).toBeVisible();
  await expect(main.getByText(/^Out since /)).toBeVisible();
  await expect(main.getByRole("button", { exact: true, name: "Clock in again" })).toBeVisible();
});

test("admin: today's office and its setup open", async ({ openAs }) => {
  const page = await openAs("admin");
  await openPage(page, pageOf("admin", "/portal/office-check-in"));
  const main = workspaceMain(page);
  await main.getByRole("button", { name: "Open E2E Finance" }).click();
  const person = page.getByRole("dialog").filter({ visible: true });
  await expect(person.getByRole("heading", { name: /E2E Finance/ }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(person).toHaveCount(0);
  await main.getByRole("button", { exact: true, name: "Office setup" }).click();
  await expect(main.getByText("Journey Office").first()).toBeVisible();
});

test("operations: checks a passport's details and marks them verified", async ({ openAs }) => {
  const page = await openAs("operations");
  await openPage(page, pageOf("operations", "/portal/passport"));
  const row = workspaceMain(page).locator("tr").filter({ hasText: "Journey Traveller" });
  const menu = await openRowMenu(row, "Journey Traveller");
  await menu.getByRole("menuitem", { exact: true, name: "Check details" }).click();
  const check = page.getByRole("dialog", { name: "Check passport: Journey Traveller" });
  await expect(check.getByLabel("Passport number")).toHaveValue("Z0000000");
  await expect(check.getByLabel("Passport scan")).toBeVisible();
  await expect(check.getByText("could not be drawn")).toHaveCount(0);

  await check.getByRole("button", { exact: true, name: "Needs correction" }).click();
  await expect(check.getByRole("button", { name: "Save as needs correction" })).toBeVisible();
  await check.getByRole("button", { exact: true, name: "Back" }).click();

  await fillPortalDate(check.getByLabel("Date of birth"), "1990-05-04");
  await fillPortalDate(check.getByLabel("Issue date"), "2022-06-20");
  await check.getByLabel("Place of issue").fill("Pune");
  await selectOptionByMatchingLabel(check.getByLabel("Sex"), "F (female)");
  await check.getByRole("button", { name: "Mark verified" }).click();
  await expect(check.getByText("Journey Traveller is marked verified.")).toBeVisible();
  await check.getByRole("button", { exact: true, name: "Close" }).last().click();
  await expect(check).toHaveCount(0);
  await expect(row.getByText("Verified", { exact: true })).toBeVisible();
});

test("operations: reads passports from Google Drive", async ({ openAs }) => {
  const page = await openAs("operations");
  await openPage(page, pageOf("operations", "/portal/passport"));
  await page.getByRole("button", { name: "Read passports from Google Drive" }).click();
  await expect(page.getByRole("dialog").getByRole("heading").first()).toBeVisible();
});

test("finance: makes, copies, checks and cancels a payment link", async ({ openAs }) => {
  const page = await openAs("finance", { saveData: true });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // The provider is an outside service, so its two answers here are made up. The rest is the app's own.
  await page.route("**/api/portal/payment-links/*/check", (route) =>
    route.fulfill({ json: { message: "Still waiting for the payment.", status: "active" } })
  );
  await page.goto("/portal");
  // An invoice opens from Due soon: its row in Finance does not open it.
  const dueSoon = page.getByRole("complementary", { name: "Sidebar" });
  const invoice = dueSoon.locator('a[href*="open=invoice"]').first();
  const toggle = dueSoon.getByRole("button", { name: /^Due soon/ });
  if ((await toggle.getAttribute("aria-expanded")) === "false") {
    await toggle.click();
  }
  await invoice.click();
  const drawer = recordDrawer(page);
  await expect(drawer).toContainText("JOURNEY-INVOICE");
  const links = drawer.locator("section").filter({ hasText: "Payment links" }).last();

  await links.getByRole("button", { exact: true, name: "Copy link" }).click();
  await expect(page.getByText("Payment link copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    "https://payments.example.test/journey"
  );
  await links.getByRole("button", { exact: true, name: "Check status" }).click();
  await expect(links.getByText("Still waiting for the payment.")).toBeVisible();
  await links.getByRole("button", { exact: true, name: "Cancel link" }).click();
  const question = page.getByRole("alertdialog", { name: "Cancel this payment link?" });
  await expect(question).toBeVisible();
  await question.getByRole("button", { exact: true, name: "Keep link" }).click();
  await expect(question).toHaveCount(0);

  await links.getByRole("button", { exact: true, name: "New link" }).click();
  const form = page.getByRole("form", { name: "New payment link" });
  await expect(form.getByLabel(/^Amount \(INR\)/)).toHaveValue(/4,?000/);
  await form.getByRole("button", { exact: true, name: "Cancel" }).click();
  await expect(form).toHaveCount(0);
});
