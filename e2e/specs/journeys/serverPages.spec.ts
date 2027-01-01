import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { TRAVELLER_APP_PARTS } from "../../../src/components/portal/travellerApp/travellerAppParts";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS, type E2eRoleProfileKey } from "../../fixtures/staffProfiles";
import {
  expectLoadedWithoutError,
  OLD_ADDRESSES,
  recordRows,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

const PAGE_FILE = /(?:^|\/)page\.[jt]sx?$/;
const ROUTE_GROUP = /\/\([^)]+\)/g;
const JOB_CARDS = "/portal/job-cards";
const TOURS = "/portal/post-tour-feedback";
const TRIPS = "/portal/operations";

/** Every page of the Staff Workspace, from its files, so a new one is opened without a line here. */
const ROUTES = readdirSync(join(process.cwd(), "src/app/portal"), {
  encoding: "utf8",
  recursive: true,
})
  .filter((file) => PAGE_FILE.test(file))
  .map((file) => `/portal/${file.replace(PAGE_FILE, "")}`.replace(ROUTE_GROUP, ""))
  .map((route) => (route.endsWith("/") ? route.slice(0, -1) : route))
  // Answers "not found", which a browser logs as an error. portalNotFound.test.jsx owns it.
  .filter((route) => route !== "/portal/[...missing]");

/** A page with an id in its address, by the list whose first row has one. */
const BY_LIST = new Map([
  ["/portal/destination-pages/[guideId]", "/portal/destination-pages"],
  ["/portal/job-cards/[jobCardId]", JOB_CARDS],
  ["/portal/operations/trip/[jobCardId]", `${TRIPS}/trips`],
]);
/** These look for a record on the server and lead on to it. For one that is gone they say so. */
const GONE = new Map([
  ["/portal/expenses/approval/[approvalId]", "/portal/expenses/approval/gone"],
  ["/portal/job-cards/tour-manager/[assignmentId]", "/portal/job-cards/tour-manager/gone"],
]);

const inMenuOf = (role: E2eRoleProfileKey) =>
  new Set(workspaceOf(role).pages.map(({ href }) => href));
const inAnyMenu = new Set(E2E_ROLE_PROFILE_KEYS.flatMap((role) => [...inMenuOf(role)]));

const hrefsOf = (links: Locator) =>
  links
    .filter({ visible: true })
    .evaluateAll((found) => found.map((link) => link.getAttribute("href") ?? ""));

/** The addresses that other addresses lead to: a page's tabs, and the first record of a list. */
async function addressesOn(page: Page, role: E2eRoleProfileKey, address: string) {
  const main = workspaceMain(page);
  const { pathname } = new URL(page.url());
  const tabs = await main
    .locator('[data-tab-id]:not([aria-selected="true"])')
    .evaluateAll((found) => found.map((tab) => tab.getAttribute("data-tab-id")));
  const next = tabs.map((tab) => `${pathname}?tab=${tab}`);
  if (address.includes("?")) {
    return [];
  }
  const rows = recordRows(page);
  const id = (await rows.count()) > 0 && (await rows.first().getAttribute("data-record-opener"));
  if (id && [...BY_LIST.values()].includes(address)) {
    next.push(`${address}/${id}`);
  }
  if (address === TRIPS) {
    // The menu names the trips once. The other views are links on the page, and differ by role.
    const views = main.locator(`nav a[href^="${TRIPS}/"]:not([aria-current])`);
    next.push(...(await hrefsOf(views)));
  }
  if (address === TRIPS || address === `${TRIPS}/trips`) {
    next.push(...(await hrefsOf(main.locator(`a[href^="${TRIPS}/trip/"]`))).slice(0, 1));
  }
  if (id && address === TOURS) {
    // Roles differ in what they may do with the report. The other two views are the same for all.
    const views = role === "admin" ? ["managers", "report", "travellers"] : ["report"];
    next.push(...views.map((view) => `${TOURS}?view=${view}&open=tourFeedback&id=${id}`));
  }
  if (id && address === "/portal/queries" && inMenuOf(role).has("/portal/accounts/job-cards")) {
    next.push(`/portal/accounts/job-cards?open=jobCard&queryId=${id}`);
  }
  // The parts of the traveller app differ by trip and not by role, so one role opens them.
  if (role === "admin" && address.startsWith(`${JOB_CARDS}/`) && !address.endsWith("/gone")) {
    next.push(...TRAVELLER_APP_PARTS.map((part) => `${pathname}?tab=app&part=${part.id}`));
  }
  return next;
}

// A page in nobody's menu still opens, for a Director.
const others = ROUTES.filter((route) => !(route.includes("[") || inAnyMenu.has(route)));
/**
 * CI gives each half to a job of its own. A half of a role is one test: one session that opens one
 * page after the other, as a person does.
 */
const halves = [0, 1].flatMap((half) =>
  E2E_ROLE_PROFILE_KEYS.map((role) => {
    const addresses = [
      ...inMenuOf(role),
      ...(role === "admin" ? [...others, ...GONE.values()] : []),
    ].sort();
    return { addresses: addresses.filter((_, index) => index % 2 === half), half, role };
  })
);

test("Every page is one that this spec knows how to open", () => {
  const unknown = ROUTES.filter(
    (route) => route.includes("[") && !(BY_LIST.has(route) || GONE.has(route))
  );
  expect(unknown, "new pages with an id: name their list in BY_LIST").toEqual([]);
});

test("admin: the pages from before Operations are in no menu, and their addresses go on", async ({
  openAs,
}) => {
  expect(Object.keys(OLD_ADDRESSES).filter((href) => inAnyMenu.has(href))).toEqual([]);
  const page = await openAs("admin", { saveData: true });
  for (const [before, now] of Object.entries(OLD_ADDRESSES)) {
    await page.goto(before);
    await expect(page, before).toHaveURL((url) => url.pathname === now);
    await expectLoadedWithoutError(workspaceMain(page));
  }
});

// The server draws a page first, and React takes that over. What only a browser has, such as `window`,
// fails there, and so does a page that the two draw differently. Roles get other parts of one page.
for (const { addresses, half, role } of halves) {
  test(`${role}: pages and tabs open as the server drew them (${half + 1}/2)`, async ({
    openAs,
  }) => {
    test.setTimeout(150_000);
    const page = await openAs(role, { cached: true, saveData: true });
    const line = [...addresses];
    const problems: string[] = [];
    // The line grows with the tabs and records that its pages hold.
    for (const address of line) {
      try {
        const answer = await page.goto(address);
        expect(answer?.status()).toBe(200);
        const main = workspaceMain(page);
        await expect(main.getByRole("heading").filter({ visible: true }).first()).toBeVisible();
        if (!address.endsWith("/gone")) {
          await expectLoadedWithoutError(main);
        }
        const next = await addressesOn(page, role, address);
        line.push(...next.filter((one) => !line.includes(one)));
      } catch (error) {
        problems.push(`${address}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    expect(problems, "addresses that did not open").toEqual([]);
    test.info().annotations.push({ description: `${line.length} addresses`, type: "opened" });
  });
}
