import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { hasOwnKey } from "../../src/lib/runtimeValues";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../fixtures/staffProfiles";
import { workspaceMain } from "./workspacePages";

interface CompanyRecord {
  /** What Accounts sees there instead. It decides for its Job Cards and sees no office claim. */
  accounts?: string;
  /** What a Cement role sees there instead. The company has one Cement query and nothing past it. */
  cement?: string;
  /** Roles that own nothing on this list. */
  none?: readonly E2eRoleProfileKey[];
  /** The rows are only read, so none opens. */
  readOnly?: true;
  /** The tab it is under, when it is not the one the page opens on. */
  tab?: string;
  text: string;
}

const CEMENT = ["sales-cement", "contracting-cement"] as const;
const everyoneBut = (...some: readonly E2eRoleProfileKey[]) =>
  E2E_ROLE_PROFILE_KEYS.filter((role) => !some.includes(role));

const QUERY = { cement: "Q-E2E-CEMENT-VISIBLE", text: "Q-0001" };

/**
 * What the made-up company (config/e2e/signed-in/company.ts) must show on each page and tab. A list
 * that comes up empty fails here, and so does a page that is missing from this table.
 */
const COMPANY_RECORDS = {
  "/portal/accounts/job-cards": [
    { text: "Journey Outfitters" },
    { readOnly: true, tab: "Job Card creators", text: "E2E Accounts" },
    { readOnly: true, tab: "Payment terms reference", text: "MICE Bidding" },
  ],
  "/portal/approvals": [{ accounts: "APR-0005", text: "APR-0001" }],
  "/portal/contracting": [QUERY],
  "/portal/destination-pages": [{ text: "Baku" }],
  "/portal/employees-on-leave": [
    { none: everyoneBut("admin", "sales"), readOnly: true, text: "Journey leave" },
  ],
  // Finance and its own payer see an office expense, and who sees the Job Card sees the trip's.
  "/portal/expenses": [{ none: everyoneBut("accounts", "admin", "finance"), text: "F&B" }],
  "/portal/external-tour-managers": [{ text: "Journey External Manager" }],
  "/portal/finance": [
    { readOnly: true, text: "Journey Textiles" },
    { tab: "Invoices", text: "JOURNEY-INVOICE" },
    { readOnly: true, tab: "Tour-wise P&L", text: "Journey Textiles" },
  ],
  "/portal/flights": [{ tab: "PNRs", text: "JRNY01" }],
  "/portal/hotels": [
    { readOnly: true, tab: "Room Count", text: "JC/ES/001" },
    { tab: "Hotels", text: "Journey Hotel" },
    { tab: "Rooming", text: "Journey Traveller" },
  ],
  "/portal/inbound-leads": [{ text: "Journey Website Enquiry" }],
  "/portal/job-cards": [{ none: ["contracting-cement"], text: "JC/ES/001" }],
  "/portal/passport": [{ text: "Journey Traveller" }],
  "/portal/pipeline": [{ cement: "E2E Cement Visible", text: "Journey Textiles" }],
  "/portal/post-tour-feedback": [{ none: ["sales", "hr", ...CEMENT], text: "JC/ES/001" }],
  "/portal/proposals": [{ none: CEMENT, text: "P-0001" }],
  "/portal/queries": [QUERY],
  // Who may send each failed email again is adminOnly.spec.ts's part.
  "/portal/recovery": [
    {
      none: everyoneBut("admin", "leave-head", "ticketing-head"),
      readOnly: true,
      text: "Query team assignment updated",
    },
    { none: everyoneBut("admin"), readOnly: true, text: "Operations assignment" },
    { none: everyoneBut("admin", "ticketing-head"), readOnly: true, text: "Ticketing assignment" },
  ],
  "/portal/reports": [{ readOnly: true, text: "Journey Office" }],
  "/portal/seat-allocation": [{ text: "12A" }],
  "/portal/settings": [
    { readOnly: true, text: "e2e-sales@citius-e2e.test" },
    { readOnly: true, tab: "Dropdown values", text: "Proposal in progress" },
    { readOnly: true, tab: "Leave workbook", text: "Leave matrix workbook" },
  ],
  "/portal/team": [{ readOnly: true, text: "e2e-sales@citius-e2e.test" }],
  "/portal/ticketing": [{ text: "JOURNEY-TICKET" }],
  "/portal/tickets": [{ text: "JOURNEY-TICKET" }],
  "/portal/tour-managers": [{ text: "Journey Tour Manager" }],
  "/portal/travel-schedule": [{ text: "E2E Contracting" }],
  "/portal/travellers": [{ text: "Journey Traveller" }],
  "/portal/visa": [{ text: "Journey Traveller" }],
} satisfies Record<string, readonly CompanyRecord[]>;

/** Pages that are not a list. The spec named beside each presses what they hold. */
const NOT_A_LIST = {
  "/portal": "links.spec.ts",
  "/portal/activity": "notices.spec.ts",
  "/portal/event-photo-booth": "sidebar.spec.ts opens it",
  "/portal/office-check-in": "newScreens.spec.ts",
  "/portal/payment-review": "adminOnly.spec.ts, which switches it on",
} satisfies Record<string, string>;

const isNewPage = (href: string) =>
  !(hasOwnKey(COMPANY_RECORDS, href) || hasOwnKey(NOT_A_LIST, href));

/** The records this role must see on a page. A page nobody has given one fails, so a new list gets it. */
export function companyRecordsOn(href: string, role: E2eRoleProfileKey) {
  const records: readonly CompanyRecord[] = hasOwnKey(COMPANY_RECORDS, href)
    ? COMPANY_RECORDS[href]
    : [];
  if (isNewPage(href)) {
    throw new Error(
      `${href} is new here. Give it a record in config/e2e/signed-in/company.ts and name it in e2e/helpers/companyRecords.ts`
    );
  }
  return records
    .filter(({ none }) => !none?.includes(role))
    .map(({ accounts, cement, readOnly = false, tab, text }) => ({
      opens: !readOnly,
      tab,
      text:
        (role === "accounts" && accounts) || (CEMENT.some((key) => key === role) && cement) || text,
    }));
}

/**
 * The lists of a page whose buttons get pressed. A new page has no line above yet: its buttons, and
 * those of its first record if it has one, are pressed all the same, and sidebar.spec.ts asks for the line.
 */
export function listsToPress(href: string, role: E2eRoleProfileKey) {
  return isNewPage(href)
    ? [{ isNew: true, opens: true, tab: undefined, text: "" }]
    : companyRecordsOn(href, role).map((record) => ({ ...record, isNew: false }));
}

export async function expectCompanyRecord(page: Page, text: string) {
  await expect(
    workspaceMain(page).getByText(text).filter({ visible: true }).first(),
    `the made-up record "${text}"`
  ).toBeVisible();
}
