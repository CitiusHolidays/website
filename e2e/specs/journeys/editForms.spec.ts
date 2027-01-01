import { expect, type Locator } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { expectFormOpen } from "../../helpers/newButtons";
import {
  openPage,
  openRow,
  recordDrawer,
  recordRowNamed,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

/**
 * The Edit of each main list's rows: a button, or a line of the row's menu, its form's heading, and
 * a value of the pressed row that the form must show: the list's other rows do not have it.
 */
const EDIT_FORMS = [
  {
    form: "Edit Query",
    href: "/portal/queries",
    line: "Edit query",
    row: "Q-0001",
    shows: "Journey Textiles",
  },
  {
    form: "Edit Proposal",
    href: "/portal/proposals",
    line: "Edit",
    row: "P-0001",
    shows: "Q-0001",
  },
  {
    form: "Edit Job Card",
    href: "/portal/job-cards",
    line: "Edit",
    row: "JC/ES/001/",
    shows: "Journey Textiles",
  },
  {
    form: "Edit Ticket",
    href: "/portal/ticketing",
    row: "JOURNEY-TICKET",
    shows: "JOURNEY-TICKET",
  },
  { form: "Edit Ticket", href: "/portal/tickets", row: "JOURNEY-TICKET", shows: "JOURNEY-TICKET" },
  { form: "Edit PNR", href: "/portal/flights", row: "JRNY01", shows: "JRNY01", tab: "PNRs" },
  { form: "Edit Seat Allocation", href: "/portal/seat-allocation", row: "12A", shows: "12A" },
  {
    form: "Edit Invoice",
    href: "/portal/finance",
    row: "JOURNEY-INVOICE",
    shows: "JOURNEY-INVOICE",
    tab: "Invoices",
  },
  { form: "Edit Expense", href: "/portal/expenses", line: "Edit", row: "INR 1,300", shows: "1300" },
  {
    form: "Edit Leave",
    href: "/portal/employees-on-leave",
    line: "Edit",
    row: "Journey leave",
    shows: "Journey leave",
  },
  {
    form: "Staff Allowlist Entry",
    href: "/portal/settings",
    row: "e2e-sales@citius-e2e.test",
    shows: "e2e-sales@citius-e2e.test",
  },
] as const;

/** Everything a form says: its words, and what its fields hold. */
const contentsOf = (form: Locator) =>
  form.evaluate((element: HTMLElement) =>
    [
      element.innerText,
      ...[...element.querySelectorAll("input, textarea")].map((field) =>
        field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : ""
      ),
    ].join("\n")
  );

for (const { form, href, row, shows, ...where } of EDIT_FORMS) {
  test(`admin: Edit in a row of ${href} opens ${form} with that row's record`, async ({
    openAs,
  }) => {
    const page = await openAs("admin", { saveData: true });
    const { pages } = workspaceOf("admin");
    await openPage(page, pages.find((target) => target.href === href) ?? pages[0]);
    const main = workspaceMain(page);
    if ("tab" in where) {
      await main.getByRole("tab", { name: where.tab }).click();
    }
    // Leave waits in a queue above its table, and each is a row of its own kind.
    const pressed = main.locator("tr, li").filter({ hasText: row, visible: true }).first();
    if ("line" in where) {
      await pressed.getByRole("button", { name: /^More actions for/ }).click();
      const names = new RegExp(`^${where.line}(?: |$)`);
      await page.getByRole("menuitem", { name: names }).first().click();
    } else {
      const edit = pressed.getByRole("button", { name: /^Edit(?: |$)/ });
      await edit.filter({ visible: true }).click();
    }
    const opened = await expectFormOpen(page, form);
    await expect.poll(() => contentsOf(opened), `what ${form} holds`).toContain(shows);
  });
}

/** In Operations a person and a hotel are changed in the panel that their row opens. */
test("admin: a person opens with their own name, visa and passport", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const { pages } = workspaceOf("admin");
  const people = "/portal/operations/people";
  await openPage(page, pages.find(({ href }) => href === people) ?? pages[0]);
  await openRow(page, people, recordRowNamed(page, "Open Journey Traveller"));
  const panel = recordDrawer(page);
  await expect(panel.getByRole("combobox", { name: "Visa" })).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "Welcome call" })).toBeVisible();
  await expect(panel).toContainText("Passport not compared");
  await expect(panel).not.toContainText("Journey Companion");
});

test("admin: Change beside a hotel opens that hotel", async ({ openAs }) => {
  const page = await openAs("admin", { saveData: true });
  const { pages } = workspaceOf("admin");
  const hotels = "/portal/operations/hotels";
  await openPage(page, pages.find(({ href }) => href === hotels) ?? pages[0]);
  await openRow(page, hotels, recordRowNamed(page, "Open Journey Textiles"));
  const panel = recordDrawer(page);
  await panel.getByRole("button", { exact: true, name: "Change Journey Lodge" }).click();
  await expect(panel.getByRole("heading", { exact: true, name: "Change the hotel" })).toBeVisible();
  await expect.poll(() => contentsOf(panel), "what the hotel's form holds").toContain("Sheki");
  await expect(panel.getByRole("textbox", { name: /^Hotel\b/ })).toHaveValue("Journey Lodge");
});
