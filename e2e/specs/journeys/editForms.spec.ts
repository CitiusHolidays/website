import { test } from "../../fixtures/portalTest";
import { expectFormOpen } from "../../helpers/newButtons";
import { openPage, workspaceMain, workspaceOf } from "../../helpers/workspacePages";

/** The Edit of each main list's rows: a button, or a line of the row's menu, and its form's heading. */
const EDIT_FORMS = [
  { form: "Edit Query", href: "/portal/queries", line: "Edit query" },
  { form: "Edit Proposal", href: "/portal/proposals", line: "Edit" },
  { form: "Edit Job Card", href: "/portal/job-cards", line: "Edit" },
  { form: "Edit Ticket", href: "/portal/ticketing" },
  { form: "Edit Ticket", href: "/portal/tickets" },
  { form: "Edit PNR", href: "/portal/flights", tab: "PNRs" },
  { form: "Edit Seat Allocation", href: "/portal/seat-allocation" },
  { form: "Edit Traveller", href: "/portal/travellers" },
  { form: "Edit Visa Record", href: "/portal/visa" },
  { form: "Edit Hotel", href: "/portal/hotels", tab: "Hotels" },
  { form: "Edit Tour Manager", href: "/portal/tour-managers" },
  { form: "Edit Invoice", href: "/portal/finance", tab: "Invoices" },
  { form: "Edit Expense", href: "/portal/expenses", line: "Edit" },
  { form: "Edit Leave", href: "/portal/employees-on-leave", line: "Edit" },
  { form: "Staff Allowlist Entry", href: "/portal/settings" },
] as const;

for (const { form, href, ...where } of EDIT_FORMS) {
  test(`admin: Edit in a row of ${href} opens ${form}`, async ({ openAs }) => {
    const page = await openAs("admin", { saveData: true });
    const { pages } = workspaceOf("admin");
    await openPage(page, pages.find((target) => target.href === href) ?? pages[0]);
    const main = workspaceMain(page);
    if ("tab" in where) {
      await main.getByRole("tab", { name: where.tab }).click();
    }
    if ("line" in where) {
      await main
        .getByRole("button", { name: /^More actions for/ })
        .first()
        .click();
      const names = new RegExp(`^${where.line}(?: |$)`);
      await page.getByRole("menuitem", { name: names }).first().click();
    } else {
      const edit = main.getByRole("button", { name: /^Edit(?: |$)/ });
      await edit.filter({ visible: true }).first().click();
    }
    await expectFormOpen(page, form);
  });
}
