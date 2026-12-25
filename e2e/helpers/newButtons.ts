import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../fixtures/staffProfiles";

const TICKETING = ["admin", "ticketing", "ticketing-head"] as const;
const OPERATIONS = ["admin", "operations", "leave-head"] as const;
const SALES = ["admin", "sales", "sales-cement"] as const;
const LEAVE_OFFICE: readonly E2eRoleProfileKey[] = ["admin", "hr"];

/** The main button of each page that makes a new record, and the roles that have it. */
export const NEW_BUTTONS: readonly {
  button: string;
  href: string;
  roles: readonly E2eRoleProfileKey[];
}[] = [
  { button: "New Query", href: "/portal/queries", roles: SALES },
  { button: "New Query", href: "/portal/pipeline", roles: SALES },
  {
    button: "New Proposal",
    href: "/portal/proposals",
    roles: ["admin", "contracting", "contracting-cement", "ticketing", "ticketing-head"],
  },
  { button: "Issue Ticket", href: "/portal/ticketing", roles: TICKETING },
  { button: "Issue Ticket", href: "/portal/tickets", roles: TICKETING },
  { button: "Add PNR", href: "/portal/flights", roles: TICKETING },
  { button: "Add seat", href: "/portal/seat-allocation", roles: TICKETING },
  { button: "Add Traveller", href: "/portal/travellers", roles: OPERATIONS },
  { button: "Create Visa Record", href: "/portal/visa", roles: OPERATIONS },
  { button: "Add Hotel", href: "/portal/hotels", roles: OPERATIONS },
  { button: "Add a destination", href: "/portal/destination-pages", roles: OPERATIONS },
  {
    button: "Add profile",
    href: "/portal/external-tour-managers",
    roles: ["admin", "leave-head"],
  },
  { button: "Add Tour Manager", href: "/portal/tour-managers", roles: ["admin", "leave-head"] },
  { button: "Add Expense", href: "/portal/expenses", roles: E2E_ROLE_PROFILE_KEYS },
  { button: "Record Leave", href: "/portal/employees-on-leave", roles: LEAVE_OFFICE },
  {
    button: "Request Leave",
    href: "/portal/employees-on-leave",
    roles: E2E_ROLE_PROFILE_KEYS.filter((role) => !LEAVE_OFFICE.includes(role)),
  },
  { button: "Add travel", href: "/portal/travel-schedule", roles: E2E_ROLE_PROFILE_KEYS },
  { button: "Add Staff", href: "/portal/settings", roles: ["admin"] },
];

/** Presses the button and sees its form, with a field to fill in. */
export async function openNewForm(page: Page, button: string) {
  await page
    .getByTestId("portal-list-toolbar-actions")
    .getByRole("button", { exact: true, name: button })
    .filter({ visible: true })
    .click();
  const form = page.getByRole("dialog").filter({ visible: true });
  await expect(form.getByRole("heading").first()).toBeVisible();
  await expect(form.getByRole("textbox").or(form.getByRole("combobox")).first()).toBeVisible();
  return form;
}
