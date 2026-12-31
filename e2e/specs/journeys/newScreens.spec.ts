import { expect, type Page } from "@playwright/test";
import { workbookArrayBufferFromSheets } from "../../../src/lib/portal/workbookAdapter";
import { test } from "../../fixtures/portalTest";
import { fillPortalDate } from "../../helpers/date";
import { selectOptionByMatchingLabel } from "../../helpers/select";
import {
  openPage,
  openRow,
  recordDrawer,
  recordRowNamed,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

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

test("operations: compares a passport with its picture and says that it matches", async ({
  openAs,
}) => {
  const page = await openAs("operations");
  const people = "/portal/operations/people";
  await openPage(page, pageOf("operations", people));
  const person = recordRowNamed(page, "Open Journey Traveller");
  await openRow(page, people, person);
  const panel = recordDrawer(page);
  await panel.getByRole("button", { exact: true, name: "Compare" }).click();
  await expect(panel.getByLabel("Passport number")).toHaveValue("Z0000000");
  await expect(panel.getByLabel("Passport scan")).toBeVisible();
  await expect(panel.getByText("could not be drawn")).toHaveCount(0);
  await expect(panel.getByRole("link", { exact: true, name: "Download" })).toBeVisible();

  await panel.getByRole("button", { exact: true, name: "Needs a correction" }).click();
  await expect(panel.getByRole("button", { exact: true, name: "Send back" })).toBeVisible();
  // The panel's own Back is an arrow above; this one is beside Send back.
  await panel.getByRole("button", { exact: true, name: "Back" }).last().click();

  await fillPortalDate(panel.getByLabel("Date of birth"), "1990-05-04");
  await fillPortalDate(panel.getByLabel("Issue date"), "2022-06-20");
  await panel.getByLabel("Place of issue").fill("Pune");
  await selectOptionByMatchingLabel(panel.getByLabel("Sex"), "F (female)");
  await panel.getByRole("button", { exact: true, name: "It matches" }).click();
  await expect(page.getByText("Journey Traveller is compared.")).toBeVisible();
  await openPage(page, pageOf("operations", people));
  const row = workspaceMain(page).locator("tr").filter({ hasText: "Journey Traveller" });
  await expect(row.getByText("Compared", { exact: true })).toBeVisible();
});

/** The made-up company's trip, opened from the list of trips as a person would. */
async function openTrip(page: Page) {
  await page.goto("/portal/operations/trips");
  await workspaceMain(page)
    .getByRole("link", { name: /^Journey Textiles/ })
    .click();
  await expect(page).toHaveURL(/\/portal\/operations\/trip\//);
  await expect(
    workspaceMain(page).getByRole("heading", { exact: true, level: 1, name: "Journey Textiles" })
  ).toBeVisible();
}

test("operations: a person and a hotel can be added to a trip", async ({ openAs }) => {
  const page = await openAs("operations");
  await openTrip(page);
  const panel = recordDrawer(page);
  await workspaceMain(page).getByRole("button", { name: "Add a person" }).click();
  await expect(panel.getByRole("heading", { exact: true, name: "Add a person" })).toBeVisible();
  await expect(panel.getByLabel("Given names")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  const hotels = "/portal/operations/hotels";
  await openPage(page, pageOf("operations", hotels));
  await openRow(page, hotels, recordRowNamed(page, "Open Journey Textiles"));
  await panel.getByRole("button", { exact: true, name: "Add a hotel" }).click();
  await expect(panel.getByRole("heading", { exact: true, name: "Add a hotel" })).toBeVisible();
  await expect(panel.getByRole("textbox", { name: /^Hotel\b/ })).toHaveValue("");
});

test("operations: every sheet of a trip can be read in and downloaded", async ({ openAs }) => {
  const page = await openAs("operations");
  await openTrip(page);
  await workspaceMain(page).getByRole("button", { exact: true, name: "Sheets" }).click();
  const panel = recordDrawer(page);
  for (const name of [
    "Traveller list",
    "Passenger list",
    "Passport sheet",
    "Visa sheet",
    "Rooming list",
    "Insurance sheet",
    "Passports to put right",
  ]) {
    await expect(
      panel.getByRole("button", { exact: true, name: `Download ${name}` }),
      name
    ).toBeEnabled();
  }
  const reader = panel.getByRole("region", { name: "Bring a sheet in" });
  const sheet = await workbookArrayBufferFromSheets({
    Sheet1: [
      ["Name", "Meal", "Hub"],
      ["Made Up Guest", "Veg", "Mumbai"],
    ],
  });
  await reader.locator('input[type="file"]').setInputFiles({
    buffer: Buffer.from(sheet),
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    name: "guests.xlsx",
  });
  // "Name" can be anybody's name, so it asks. Once that is said, it knows how many people there are.
  await expect(reader).toContainText("This looks like a traveller list, 1 row.");
  await reader.getByRole("combobox", { exact: true, name: "Name" }).click();
  await page.getByRole("option", { exact: true, name: "Full name" }).click();
  await reader.getByRole("button", { name: "Use these columns" }).click();
  await expect(reader).toContainText("This looks like a traveller list, 1 person.");
  // Every kind can still be chosen by hand. Nothing is saved here.
  const kind = reader.getByRole("combobox", { name: /Not right\? It is/ });
  for (const label of [
    "A passenger list",
    "A passport sheet",
    "A visa sheet",
    "A rooming list",
    "A traveller list",
  ]) {
    await selectOptionByMatchingLabel(kind, label);
    await expect(kind).toContainText(label);
    await expect(reader.getByRole("button", { exact: true, name: "Save" })).toBeVisible();
  }
});

test("leave-head: a trip says who leads it", async ({ openAs }) => {
  const page = await openAs("leave-head");
  await openTrip(page);
  const [trip] = new URL(page.url()).pathname.split("/").slice(-1);
  await page.goto(`/portal/operations/trip/${trip}?thing=tourManager.${trip}`);
  const panel = recordDrawer(page);
  await expect(panel.getByRole("heading", { name: / lead this trip$/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Save the note for / })).toHaveCount(2);
});

test("finance: makes, copies, checks and cancels a payment link", async ({ openAs }) => {
  const page = await openAs("finance", { saveData: true });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // The provider is an outside service, so its two answers here are made up. The rest is the app's own.
  await page.route("**/api/portal/payment-links/*/check", (route) =>
    route.fulfill({ json: { message: "Still waiting for the payment.", status: "active" } })
  );
  await page.goto("/portal");
  // An invoice opens from Due soon too.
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
