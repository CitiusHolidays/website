import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../fixtures/staffProfiles";

const TICKETING = ["admin", "ticketing", "ticketing-head"] as const;
const OPERATIONS = ["admin", "operations", "leave-head"] as const;
const SALES = ["admin", "sales", "sales-cement"] as const;
/** Whoever may give a query to the Contracting or the Ticketing team, with that page in their menu. */
const TEAM_HEADS = ["admin", "leave-head"] as const;
const LEAVE_OFFICE: readonly E2eRoleProfileKey[] = ["admin", "hr"];

/** The main button of each page that makes a new record, and the roles that have it. */
export const NEW_BUTTONS: readonly {
  button: string;
  /** The heading of the form it opens. */
  form: string;
  href: string;
  roles: readonly E2eRoleProfileKey[];
}[] = [
  { button: "New Query", form: "New Query / Enquiry", href: "/portal/queries", roles: SALES },
  { button: "New Query", form: "New Query / Enquiry", href: "/portal/pipeline", roles: SALES },
  {
    button: "New Proposal",
    form: "Create Proposal",
    href: "/portal/proposals",
    roles: ["admin", "contracting", "contracting-cement", "ticketing", "ticketing-head"],
  },
  {
    button: "Assign teams",
    form: "Assign contracting & ticketing teams",
    href: "/portal/contracting",
    roles: TEAM_HEADS,
  },
  { button: "Issue Ticket", form: "Issue Ticket", href: "/portal/ticketing", roles: TICKETING },
  { button: "Issue Ticket", form: "Issue Ticket", href: "/portal/tickets", roles: TICKETING },
  { button: "Add PNR", form: "Add PNR", href: "/portal/flights", roles: TICKETING },
  {
    button: "Add seat",
    form: "Save Seat Allocation",
    href: "/portal/seat-allocation",
    roles: TICKETING,
  },
  { button: "Add Traveller", form: "Add Traveller", href: "/portal/travellers", roles: OPERATIONS },
  {
    button: "Create Visa Record",
    form: "Create Visa Record",
    href: "/portal/visa",
    roles: OPERATIONS,
  },
  { button: "Add Hotel", form: "Add Hotel", href: "/portal/hotels", roles: OPERATIONS },
  {
    button: "Add a destination",
    form: "Add a destination",
    href: "/portal/destination-pages",
    roles: OPERATIONS,
  },
  {
    button: "Add profile",
    form: "Add external tour manager",
    href: "/portal/external-tour-managers",
    roles: ["admin", "leave-head"],
  },
  {
    button: "Add Tour Manager",
    form: "Add Tour Manager",
    href: "/portal/tour-managers",
    roles: ["admin", "leave-head"],
  },
  {
    button: "Add Expense",
    form: "Add Expense",
    href: "/portal/expenses",
    roles: E2E_ROLE_PROFILE_KEYS,
  },
  {
    button: "Record Leave",
    form: "Record Employee Leave",
    href: "/portal/employees-on-leave",
    roles: LEAVE_OFFICE,
  },
  {
    button: "Request Leave",
    form: "Request Leave",
    href: "/portal/employees-on-leave",
    roles: E2E_ROLE_PROFILE_KEYS.filter((role) => !LEAVE_OFFICE.includes(role)),
  },
  {
    button: "Add travel",
    form: "Add travel",
    href: "/portal/travel-schedule",
    roles: E2E_ROLE_PROFILE_KEYS,
  },
  {
    button: "Add Staff",
    form: "Staff Allowlist Entry",
    href: "/portal/settings",
    roles: ["admin"],
  },
];

/** A form is open under its own heading, with a field to fill in. */
export async function expectFormOpen(page: Page, heading: string) {
  const form = page.getByRole("dialog").filter({ visible: true });
  await expect(form.getByRole("heading", { exact: true, name: heading })).toBeVisible();
  await expect(form.getByRole("textbox").or(form.getByRole("combobox")).first()).toBeVisible();
  return form;
}

/** Presses the button and sees its own form. */
export async function openNewForm(page: Page, { button, form }: { button: string; form: string }) {
  await page
    .getByTestId("portal-list-toolbar-actions")
    .getByRole("button", { exact: true, name: button })
    .filter({ visible: true })
    .click();
  return await expectFormOpen(page, form);
}
