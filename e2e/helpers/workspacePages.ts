import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { getAccessibleNavGroups, getPermissionsForRoles } from "../../src/lib/portal/permissions";
import { getPortalNavAreas, usesPlainSidebar } from "../../src/lib/portal/portalNavAreas";
import { getMobileQuickNavigation } from "../../src/lib/portal/portalNavPresentation";
import { PORTAL_ROUTES } from "../../src/lib/portal/portalRouteManifest";
import { isRecordKind } from "../../src/lib/portal/recordLink";
import { hasOwnKey } from "../../src/lib/runtimeValues";
import { type E2eRoleProfileKey, loadE2eStaffProfiles } from "../fixtures/staffProfiles";
import { placeOf } from "./savingButtons";

export interface WorkspacePage {
  heading: RegExp | string;
  /** The pages of the Operations area are headed by their own first heading. */
  headingLevel?: 1;
  href: string;
  label: string;
  /** Where the page goes on to by itself: Trips opens the view this person chose last. */
  views?: readonly string[];
}

const OPERATIONS = "/portal/operations";
const TRIP_VIEWS = ["todo", "trips", "calendar"].map((view) => `${OPERATIONS}/${view}`);
/** What there is to do, or only "Trips" for somebody who may look and not change. */
const TRIPS_HEADING = /^(?:Trips|Nothing needs you|\d+ trips?(?: in \d+ groups)? needs? you)/;
/** Bookmarks, bells and figures from before the Operations area, and the page each goes on to. */
export const OLD_ADDRESSES = {
  "/portal/external-tour-managers": `${OPERATIONS}/managers`,
  "/portal/hotels": `${OPERATIONS}/hotels`,
  "/portal/passport": `${OPERATIONS}/people`,
  "/portal/tour-managers": `${OPERATIONS}/managers`,
  "/portal/travellers": `${OPERATIONS}/people`,
  "/portal/visa": `${OPERATIONS}/people`,
} satisfies Record<string, string>;

/** Who manages the photo booth is a grant of its own, which the seed gives to Directors alone. */
const BOOTH = { canManageAssignments: false, canParticipateWhenClosed: false };

const GREETING = /^Good (?:morning|afternoon|evening)/;
const ERROR_TEXT =
  /could not be (?:loaded|found)|do not have access|is not available|something went wrong|try again|server error/i;

function headingOf({ label, page }: { label: string; page: string }) {
  if (page === "dashboard") {
    return GREETING;
  }
  if (page === "operations") {
    return TRIPS_HEADING;
  }
  // A page every employee reaches is not in the manifest, and is headed by its menu label.
  return Object.entries(PORTAL_ROUTES).find(([view]) => view === page)?.[1].title ?? label;
}

/** The menu a role must have: its areas in order, the pages of each, and the phone bar's direct links. */
export function workspaceOf(role: E2eRoleProfileKey) {
  const roles = loadE2eStaffProfiles().find(({ key }) => key === role)?.roles ?? [];
  const access = { allowed: true, permissions: getPermissionsForRoles(roles), roles };
  const groups = getAccessibleNavGroups(access, { ...BOOTH, canManage: role === "admin" });
  const areas = getPortalNavAreas(groups).map((area) => ({
    label: area.label,
    pages: groups
      .filter(({ label }) => label === area.id)
      .flatMap(({ items }) => items)
      .map(
        (item): WorkspacePage => ({
          heading: headingOf(item),
          headingLevel: item.href.startsWith(OPERATIONS) ? 1 : undefined,
          href: item.href,
          label: item.label,
          views: item.href === OPERATIONS ? TRIP_VIEWS : undefined,
        })
      ),
  }));
  const pages = areas.flatMap((area) => area.pages);
  const bar = getMobileQuickNavigation(groups).flatMap(({ href }) =>
    pages.filter((page) => page.href === href)
  );
  return { areas, bar, pages, plain: usesPlainSidebar(groups) };
}

/**
 * Next keeps the page a person just left in the document, hidden, so every check here looks only at
 * what is on screen.
 */
const onScreen = { visible: true };

export function workspaceMain(page: Page) {
  return page.locator("#portal-main");
}

export function recordDrawer(page: Page) {
  return page.getByTestId("portal-record-drawer").filter(onScreen);
}

/** Presses the plain Save of one kind of panel, and no other. */
export async function saveThing(page: Page, kind: string) {
  await expect.poll(() => placeOf(page.url()), "the panel whose Save is meant").toBe(kind);
  await recordDrawer(page).getByRole("button", { exact: true, name: "Save" }).click();
}

/** What waits: a part that says so, or a grey stand-in. A list has only the second until its rows come. */
export const WAITING = '[aria-busy="true"], [class*="animate-pulse"]';

/** The part shows something, nothing in it is still loading, and nothing says that it failed. */
export async function expectLoadedWithoutError(part: Locator) {
  const busy = part.locator(WAITING).filter(onScreen);
  await expect(async () => {
    // The photo booth draws its previews only once they are on screen, so a busy part is scrolled to.
    await busy.evaluateAll(([first]) => first?.scrollIntoView({ block: "center" }));
    // Asked in one go: a part that is away for a moment has nothing busy either.
    const { isBusy, words } = await part.evaluate(
      (element: HTMLElement, waiting) => ({
        isBusy: [...element.querySelectorAll(waiting)].some((one) => one.checkVisibility()),
        words: element.innerText.trim(),
      }),
      WAITING
    );
    expect(isBusy, "a part is still loading").toBe(false);
    expect(words, "what the part shows").not.toBe("");
  }).toPass({ intervals: [50], timeout: 15_000 });
  await expect(part).not.toContainText(ERROR_TEXT, { useInnerText: true });
}

/** The page is open at its own address, under its own heading, loaded and without an error. */
export async function expectPageOpen(
  page: Page,
  { heading, headingLevel = 2, href, views = [href] }: WorkspacePage
) {
  await expect(page).toHaveURL((url) => views.includes(url.pathname));
  const main = workspaceMain(page);
  await expect(
    main
      .getByRole("heading", { exact: true, level: headingLevel, name: heading })
      .filter(onScreen)
      .first()
  ).toBeVisible();
  await expectLoadedWithoutError(main);
}

/** Opens a page by its address, for a journey that does not start at the sidebar. */
export async function openPage(page: Page, target: WorkspacePage) {
  await page.goto(target.href);
  await expectPageOpen(page, target);
}

/** Lists whose records open on a page of their own instead of the drawer. */
const RECORD_PAGES = ["/portal/destination-pages", "/portal/job-cards", `${OPERATIONS}/trip`];

export const hasRecordPages = (href: string) => RECORD_PAGES.includes(href);

/** A record's own page is open below its list's address, loaded and without an error. */
async function expectRecordPageOpen(page: Page, listHref: string) {
  await expect(page).toHaveURL((url) => url.pathname.startsWith(`${listHref}/`));
  const main = workspaceMain(page);
  await expect(main.getByRole("heading").filter(onScreen).first()).toBeVisible();
  await expectLoadedWithoutError(main);
}

/** A record's drawer is open, loaded and without an error. */
async function expectRecordOpen(page: Page) {
  const drawer = recordDrawer(page);
  await expect(drawer.getByRole("heading").first()).toBeVisible();
  await expectLoadedWithoutError(drawer);
}

/** The buttons of the Operations pages that open a person, a trip's hotels or a tour manager. */
const THING_OPENERS = '.ops-people tbody .ops-name, .ops-lines button[aria-label^="Open "]';

/** The rows on screen that open a record. */
export function recordRows(page: Page) {
  return workspaceMain(page).locator(`[data-record-opener], ${THING_OPENERS}`).filter(onScreen);
}

/** The first row whose button is named this way. A person's button holds only the name. */
export function recordRowNamed(page: Page, label: string) {
  const rows = recordRows(page);
  const person = page.locator(".ops-name").filter({ hasText: label.replace(/^Open /, "") });
  return rows.and(page.locator(`[aria-label^="${label}"]`).or(person)).first();
}

/** What a row's button says it opens: "Open E2E Sales, Baku, from 29/12/2026" names two things to find. */
function namesOf(rowLabel: string) {
  return rowLabel
    .replace(/^Open /, "")
    .split(", ")
    .filter((name) => !name.startsWith("from "));
}

/** Presses a row where it is empty and sees that row's own record: its id in the address, its names on screen. */
export async function openRow(page: Page, listHref: string, row: Locator) {
  const id = await row.getAttribute("data-record-opener");
  const names = namesOf((await row.getAttribute("aria-label")) ?? (await row.innerText()));
  // The corner of the row: its middle can hold a button of its own, such as Copy.
  await row.click({ position: { x: 3, y: 3 } });
  const ownPage = hasRecordPages(listHref);
  if (id === null) {
    // In Operations the address names the thing by its kind, its trip and its id.
    await expect(page).toHaveURL((url) => url.searchParams.has("thing"));
    await expectRecordOpen(page);
  } else if (ownPage) {
    await expect(page).toHaveURL((url) => url.pathname === `${listHref}/${id}`);
    await expectRecordPageOpen(page, listHref);
  } else {
    await expect(page).toHaveURL((url) => url.searchParams.get("id") === id);
    await expectRecordOpen(page);
  }
  const record = ownPage ? workspaceMain(page) : recordDrawer(page);
  for (const name of names) {
    await expect(record).toContainText(name, { ignoreCase: true, useInnerText: true });
  }
}

/** The heading of each form that an address can open. */
const FORM_LINK_HEADINGS = {
  assignQueryTeams: /^Assign (?:contracting & ticketing teams|Contracting SPOC & Ticketing Scope)$/,
  jobCard: /^(?:Open|Edit) Job Card$/,
  leave_create: /Leave$/,
  queryStatus: /^Update Query Status$/,
  salesDecision: /^Sales Decision$/,
} satisfies Record<string, RegExp>;

/** A record's code, as links and notices write it. */
const RECORD_CODE = /(?<![A-Z0-9/-])(?:JC\/ES\/\d+\/\d+-\d+|(?:APR|JC|P|Q)-[A-Z0-9-]*[A-Z0-9])/g;

export const recordCodesIn = (text: string) => [...new Set(text.match(RECORD_CODE) ?? [])];

/** What a link or a notice opened: a record's drawer or page, or a form. */
export function openedPart(page: Page) {
  return page.getByRole("dialog").filter(onScreen).or(workspaceMain(page)).last();
}

/** An old address has gone on to its page in Operations, or to the trip of the record it names. */
async function expectOldAddressOpened(
  page: Page,
  now: string,
  open: string | null,
  pages: readonly WorkspacePage[]
) {
  const target = pages.find(({ href }) => href === now);
  if (!target) {
    throw new Error(`${now} is not a page this role can open`);
  }
  if (!open) {
    await expectPageOpen(page, target);
    return;
  }
  await expect(page).toHaveURL(
    (url) => url.pathname.startsWith(`${OPERATIONS}/`) && url.searchParams.has("thing")
  );
  await expectRecordOpen(page);
}

/**
 * A link has opened what its address names: the page under its heading and, when the address names a
 * record or a form, exactly that one.
 */
export async function expectLinkOpened(page: Page, href: string, pages: readonly WorkspacePage[]) {
  const { pathname, searchParams } = new URL(href, "http://localhost");
  const open = searchParams.get("open");
  if (hasOwnKey(OLD_ADDRESSES, pathname)) {
    await expectOldAddressOpened(page, OLD_ADDRESSES[pathname], open, pages);
    return;
  }
  const list = RECORD_PAGES.find((candidate) => pathname.startsWith(`${candidate}/`));
  if (list && searchParams.has("thing")) {
    // On a phone the panel covers the trip, which a search by role then does not find.
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === pathname && url.searchParams.get("thing") === searchParams.get("thing")
    );
    await expectRecordOpen(page);
    return;
  }
  if (list) {
    await expect(page).toHaveURL((url) => url.pathname === pathname);
    await expectRecordPageOpen(page, list);
    return;
  }
  const target = pages.find(
    (candidate) => candidate.href === pathname || candidate.views?.includes(pathname)
  );
  if (!target) {
    throw new Error(`${href} is not a page this role can open`);
  }
  // On a phone the record covers its page, which a search by role then does not find.
  const isBesideRecord = isRecordKind(open) && (page.viewportSize()?.width ?? 0) >= 1024;
  if (!open || isBesideRecord) {
    await expectPageOpen(page, target);
  }
  if (!open) {
    return;
  }
  const id = searchParams.get("id");
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === pathname &&
      url.searchParams.get("open") === open &&
      url.searchParams.get("id") === id
  );
  if (isRecordKind(open)) {
    await expectRecordOpen(page);
    return;
  }
  if (!hasOwnKey(FORM_LINK_HEADINGS, open)) {
    throw new Error(`${href} opens a form that has no heading in e2e/helpers/workspacePages.ts`);
  }
  // The page behind a form is hidden from a screen reader, and so from a search by role.
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: FORM_LINK_HEADINGS[open] })
  ).toBeVisible();
}
