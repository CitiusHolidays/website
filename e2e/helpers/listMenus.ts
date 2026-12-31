import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import type { E2eRoleProfileKey } from "../fixtures/staffProfiles";

interface ListMenu {
  href: string;
  /** Each line of the menu, with the heading of the window it opens. */
  lines: Readonly<Record<string, string>>;
  roles: readonly E2eRoleProfileKey[];
}

const TICKETING = ["admin", "ticketing", "ticketing-head"] as const;
const OPERATIONS = ["admin", "operations", "leave-head"] as const;

/** The More menu beside a list's main button, and the roles that have it. */
export const LIST_MENUS: readonly ListMenu[] = [
  {
    href: "/portal/ticketing",
    lines: {
      "Export Passengers": "Export Ticketing Passenger List",
      "Import Passengers": "Import Ticketing Passenger List",
    },
    roles: TICKETING,
  },
  {
    href: "/portal/flights",
    lines: { "Export Flights": "Export Flights", "Import Flights": "Import Flights" },
    roles: TICKETING,
  },
  {
    href: "/portal/travellers",
    lines: {
      "Export Traveller Master": "Export Traveller Master",
      "Import Traveller Master": "Import Traveller Master",
    },
    roles: OPERATIONS,
  },
  {
    href: "/portal/passport",
    lines: {
      "Export Insurance": "Export Insurance List",
      "Export Passport": "Export Passport List",
      "Export Passport Exceptions": "Export Passport Exceptions",
      "Import Passport": "Import Passport List",
    },
    roles: OPERATIONS,
  },
  {
    href: "/portal/visa",
    lines: { "Export Visa": "Export Visa List", "Import Visa": "Import Visa List" },
    roles: OPERATIONS,
  },
  {
    href: "/portal/hotels",
    lines: { "Export Rooming": "Export Rooming List", "Import Rooming": "Import Rooming List" },
    roles: OPERATIONS,
  },
];

/** Presses every line, and fails on one that this table does not name. */
export async function pressListMenu(page: Page, { lines }: ListMenu) {
  const more = page
    .getByTestId("portal-list-toolbar-actions")
    .getByRole("button", { exact: true, name: "More" })
    .filter({ visible: true });
  const items = page.getByRole("menuitem").filter({ visible: true });
  await more.click();
  await expect(items).toHaveCount(Object.keys(lines).length);
  // The menu takes the keyboard a moment after it is drawn, sooner than a person can press a key.
  await expect(page.getByRole("menu").filter({ visible: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  for (const [line, heading] of Object.entries(lines)) {
    await more.click();
    await page.getByRole("menuitem", { exact: true, name: line }).click();
    const form = page.getByRole("dialog").filter({ visible: true });
    await expect(form.getByRole("heading", { exact: true, name: heading })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  }
}
