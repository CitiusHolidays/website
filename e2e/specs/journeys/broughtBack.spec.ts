import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import type { E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import { addWaitingPassport, setExtraRoles } from "../../helpers/backend";
import { expectConfirmDialog } from "../../helpers/confirm";
import { selectOptionByMatchingLabel } from "../../helpers/select";
import {
  openPage,
  openRow,
  recordDrawer,
  recordRowNamed,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * What the pages from before Operations could do and Operations keeps, by name: a control that is gone
 * fails here. Each is looked for as a role that has it and as one that must not.
 */
const PEOPLE = "/portal/operations/people";
const MANAGERS = "/portal/operations/managers";
const HOTELS = "/portal/operations/hotels";

async function openOperations(page: Page, role: E2eRoleProfileKey, href: string) {
  const target = workspaceOf(role).pages.find((one) => one.href === href);
  expect(target, `${role} has ${href} in the menu`).toBeDefined();
  await openPage(page, target ?? workspaceOf(role).pages[0]);
  return workspaceMain(page);
}

async function openPerson(page: Page, role: E2eRoleProfileKey) {
  await openOperations(page, role, PEOPLE);
  await openRow(page, PEOPLE, recordRowNamed(page, "Open Journey Traveller"));
  return recordDrawer(page);
}

const button = (page: Page, name: string) =>
  recordDrawer(page).getByRole("button", { exact: true, name });

/** The made-up company's trip, by its id. */
async function findTrip(page: Page) {
  await page.goto("/portal/operations/trips");
  const trip = workspaceMain(page)
    .getByRole("link", { name: /^Journey Textiles/ })
    .first();
  return ((await trip.getAttribute("href")) ?? "").split("/").at(-1) ?? "";
}

/** The panel of the made-up company's trip that says who leads it. */
async function openLeaders(page: Page, role: E2eRoleProfileKey) {
  const id = await findTrip(page);
  await page.goto(`/portal/operations/trip/${id}?thing=tourManager.${id}`);
  await expect(recordDrawer(page).getByRole("heading").first(), role).toBeVisible();
  return id;
}

for (const role of ["ticketing", "ticketing-head"] as const) {
  test(`${role}: People says which passports came in and when they run out, and nothing else of them`, async ({
    openAs,
  }) => {
    const page = await openAs(role, { saveData: true });
    const main = await openOperations(page, role, PEOPLE);
    const heads = main.locator("thead").first();
    await expect(heads.getByRole("button", { exact: true, name: "Passport" })).toBeVisible();
    await expect(
      heads.getByRole("button", { exact: true, name: "Passport runs out" })
    ).toBeVisible();
    const row = main.locator("tr").filter({ hasText: "Journey Traveller" });
    await expect(row.getByText("Received", { exact: true })).toBeVisible();
    await expect(row.getByText(/^\d{1,2} [A-Z][a-z]+ \d{4}$/)).toBeVisible();
    await expect(heads.getByRole("button", { exact: true, name: "Kind of room" })).toBeVisible();
    await expect(main).not.toContainText(/Compared|Not compared|No picture|Z0000000/);

    await main.getByRole("button", { exact: true, name: "Filter" }).click();
    const runsOut = recordDrawer(page).getByRole("combobox", { name: "Passport runs out" });
    await selectOptionByMatchingLabel(runsOut, "Long enough");
    await recordDrawer(page)
      .getByRole("button", { name: /^Show \d/ })
      .click();
    await expect(row).toHaveCount(1);
    await expect(main.locator("tr").filter({ hasText: "Journey Companion" })).toHaveCount(0);

    // Not to be had by a press either: what the pages before never showed these roles.
    await main.getByRole("button", { exact: true, name: "Columns" }).click();
    await expect(recordDrawer(page).getByRole("checkbox", { name: "Ticket" })).toBeVisible();
    for (const name of ["Room", "Special requests", "Who pays"]) {
      await expect(
        recordDrawer(page).getByRole("checkbox", { exact: true, name }),
        name
      ).toHaveCount(0);
    }
    await recordDrawer(page).getByRole("button", { exact: true, name: "Done" }).click();

    await openRow(page, PEOPLE, recordRowNamed(page, "Open Journey Traveller"));
    const panel = recordDrawer(page);
    await expect(panel).not.toContainText("Passport");
    await expect(panel).not.toContainText("Special requests");
    await expect(panel.getByRole("link", { name: "Download" })).toHaveCount(0);
    for (const name of ["Compare", "Check again"]) {
      await expect(button(page, name)).toHaveCount(0);
    }
    // Typed into the address, Compare opens nothing either.
    const { pathname, searchParams } = new URL(page.url());
    const compare = (searchParams.get("thing") ?? "").replace(/^person\./, "compare.");
    await page.goto(`${pathname}?thing=${encodeURIComponent(compare)}`);
    await expect(recordDrawer(page)).toContainText("you may not open it");
  });
}

test("operations: a passport is downloaded, and one that is compared is opened again and put right", async ({
  openAs,
}) => {
  const page = await openAs("operations", { saveData: true });
  await openPerson(page, "operations");
  await expect(
    recordDrawer(page).getByRole("link", { exact: true, name: "Download" })
  ).toHaveAttribute("href", /^\/api\/portal\/files\/passport\/\w+$/);
  const place = recordDrawer(page).getByLabel("Place of issue");
  await button(page, "Compare").click();
  await place.fill("Pune");
  await recordDrawer(page).getByLabel("Date of birth").fill("04/05/1990");
  await recordDrawer(page).getByLabel("Issue date").fill("20/06/2022");
  await selectOptionByMatchingLabel(recordDrawer(page).getByLabel("Sex"), "F (female)");
  await button(page, "It matches").click();
  await expect(page.getByText("Journey Traveller is compared.")).toBeVisible();

  await openPerson(page, "operations");
  await button(page, "Check again").click();
  await expect(place).toHaveValue(/pune/i);
  await place.fill("Nashik");
  await button(page, "It matches").click();
  // Back on the same person, who stays compared, with the new word.
  await expect(button(page, "Check again")).toBeVisible();
  await button(page, "Check again").click();
  await expect(place).toHaveValue(/nashik/i);
});

test("admin: a trip has two leaders, each is taken off alone, and a busy one can be chosen", async ({
  openAs,
}) => {
  const page = await openAs("admin", { saveData: true });
  const id = await openLeaders(page, "admin");
  const panel = recordDrawer(page);
  await expect(
    panel.getByRole("heading", { name: /Journey (?:Tour|Relief) Manager and Journey .* lead this/ })
  ).toBeVisible();
  await expect(button(page, "Take Journey Relief Manager off")).toBeVisible();
  await button(page, "Take Journey Tour Manager off").click();
  await expectConfirmDialog(page);
  await page
    .getByRole("alertdialog")
    .getByRole("button", { exact: true, name: "Take Journey Tour Manager off" })
    .click();
  await expect(panel.getByRole("heading", { name: /^Journey Relief Manager leads/ })).toBeVisible();
  await panel.getByLabel("Notes", { exact: true }).fill("Has the room list.");
  await button(page, "Save the note").click();
  await expect(page.getByText("The note is saved.")).toBeVisible();

  await button(page, "Choose Journey External Manager").click();
  await expect(page.getByText("Journey External Manager leads Journey Textiles.")).toBeVisible();
  // The trip names both: on its own page and in its details.
  await page.goto(`/portal/operations/trip/${id}`);
  await expect(workspaceMain(page).locator(".ops-steps")).toContainText(
    /Journey \w+ Manager and Journey \w+ Manager/
  );
});

test("operations: the leaders are named, and only the Operations Head changes them", async ({
  openAs,
}) => {
  const page = await openAs("operations", { saveData: true });
  await openLeaders(page, "operations");
  const panel = recordDrawer(page);
  await expect(panel.getByRole("heading", { name: / lead this trip$/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^(?:Choose|Take|Save the note)/ })).toHaveCount(
    0
  );
});

test("admin and operations: only who may change it sees whether an outside manager can sign in", async ({
  openAs,
}) => {
  for (const role of ["admin", "operations"] as const) {
    const page = await openAs(role, { saveData: true });
    await openOperations(page, role, MANAGERS);
    await openRow(page, MANAGERS, recordRowNamed(page, "Open Journey External Manager"));
    await expect(
      recordDrawer(page).getByRole("heading", { exact: true, name: "Can sign in to the app" }),
      role
    ).toHaveCount(role === "admin" ? 1 : 0);
  }
});

test("A tour manager reads a guest's visa appointment, and changes nothing", async ({ openAs }) => {
  const office = await openAs("operations", { saveData: true });
  const panel = await openPerson(office, "operations");
  await panel.getByText("Visa and travel details", { exact: true }).click();
  await panel.getByLabel("Visa appointment").fill("20/03/2027");
  await button(office, "Save").click();
  await expect(recordDrawer(office)).toHaveCount(0);

  const looks = await openAs("ticketing", { saveData: true });
  await expect(await openPerson(looks, "ticketing")).not.toContainText("Visa appointment");
  // No profile is a tour manager from the start. The role is what brings the visas.
  await setExtraRoles("ticketing", ["Tour Manager"]);
  await looks.reload();
  await expect(recordDrawer(looks)).toContainText(/Visa appointment\s*20 March 2027/);
  await expect(recordDrawer(looks).getByRole("textbox")).toHaveCount(0);
  // Closed first: a page that is open while a role goes is refused what it still shows.
  await looks.close();
  await setExtraRoles("ticketing", []);
});

test("operations: a hotel is found by its name and by its city", async ({ openAs }) => {
  const page = await openAs("operations", { saveData: true });
  const main = await openOperations(page, "operations", HOTELS);
  const find = main.getByRole("searchbox", { name: "Find a hotel" });
  const lines = main.locator(".ops-lines li");
  for (const words of ["journey lodge", "sheki"]) {
    await find.fill(words);
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).toContainText("Journey Lodge");
  }
  await find.fill("nothing like it");
  await expect(main.getByText("No hotel matches.")).toBeVisible();
});

test("operations: not a passport, and a passport that was settled, are both taken back", async ({
  openAs,
}) => {
  const page = await openAs("operations", { saveData: true });
  const jobCardId = await findTrip(page);
  await addWaitingPassport({ givenNames: "JOURNEY", jobCardId, surname: "LATECOMER" });
  await page.goto(`/portal/operations/trip/${jobCardId}?thing=passports.${jobCardId}`);
  await button(page, "Look at it").click();
  const undo = page.getByRole("button", { exact: true, name: "Undo" });
  const panel = recordDrawer(page);

  // By the line that says it is off.
  await button(page, "Not a passport").click();
  await expect(panel).toContainText("1 file taken off as not a passport");
  await undo.first().click();
  await expect(button(page, "Not a passport")).toBeVisible();

  // By the list of the trip, where it stays while its picture is kept.
  await button(page, "Not a passport").click();
  await button(page, "Undo, file 1").click();
  await expect(button(page, "Not a passport")).toBeVisible();

  // With what was read from it, and the reason it waits now.
  await expect(panel.getByRole("heading", { name: "Journey Latecomer" })).toBeVisible();
  await expect(panel).toContainText("Waiting again: somebody took back what was decided.");

  await button(page, "Save and add").click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();
  await undo.first().click();
  await expect(button(page, "Not a passport")).toBeVisible();
  await page.goto(`/portal/operations/trip/${jobCardId}`);
  await expect(workspaceMain(page).getByText("Journey Traveller").first()).toBeVisible();
  await expect(workspaceMain(page).getByText("Journey Latecomer")).toHaveCount(0);
});
