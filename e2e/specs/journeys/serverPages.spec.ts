import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import { test } from "../../fixtures/portalTest";
import { E2E_ROLE_PROFILE_KEYS } from "../../fixtures/staffProfiles";
import {
  expectLoadedWithoutError,
  recordRows,
  workspaceMain,
  workspaceOf,
} from "../../helpers/workspacePages";

const PAGE_FILE = /(?:^|\/)page\.[jt]sx?$/;
const ROUTE_GROUP = /\/\([^)]+\)/g;

/** Every page of the Staff Workspace, from its files, so a new one is opened without a line here. */
const ROUTES = readdirSync(join(process.cwd(), "src/app/portal"), {
  encoding: "utf8",
  recursive: true,
})
  .filter((file) => PAGE_FILE.test(file))
  .map((file) => `/portal/${file.replace(PAGE_FILE, "")}`.replace(ROUTE_GROUP, ""))
  .map((route) => (route.endsWith("/") ? route.slice(0, -1) : route))
  .sort();

/** Answers "not found", which a browser logs as an error. src/app/portal/portalNotFound.test.jsx owns it. */
const NOT_FOUND = "/portal/[...missing]";

/** An address with an id in it, by the list that has one, or for a record that is gone. */
const WITH_ID = new Map<string, { gone: string } | { list: string }>([
  ["/portal/destination-pages/[guideId]", { list: "/portal/destination-pages" }],
  ["/portal/expenses/approval/[approvalId]", { gone: "/portal/expenses/approval/gone" }],
  ["/portal/job-cards/[jobCardId]", { list: "/portal/job-cards" }],
  [
    "/portal/job-cards/tour-manager/[assignmentId]",
    { gone: "/portal/job-cards/tour-manager/gone" },
  ],
]);

const roleFor = (route: string) =>
  E2E_ROLE_PROFILE_KEYS.find((role) =>
    workspaceOf(role).pages.some(({ href }) => route === href)
  ) ?? "admin";

async function addressOf(page: Page, route: string) {
  if (!route.includes("[")) {
    return route;
  }
  const place = WITH_ID.get(route);
  if (!place) {
    throw new Error(
      `${route} is new here. Say in serverPages.spec.ts where an id for it comes from`
    );
  }
  if ("gone" in place) {
    return place.gone;
  }
  await page.goto(place.list);
  const id = await recordRows(page).first().getAttribute("data-record-opener");
  return `${place.list}/${id}`;
}

// The server draws a page first, and React takes that over. What only a browser has, such as `window`,
// fails there, and so does a page that the server and the browser draw differently.
for (const route of ROUTES.filter((each) => each !== NOT_FOUND)) {
  test(`${route} opens by its address as the server drew it`, async ({ openAs }) => {
    const page = await openAs(roleFor(route), { saveData: true });
    const answer = await page.goto(await addressOf(page, route));
    expect(answer?.status()).toBe(200);
    const main = workspaceMain(page);
    await expect(main.getByRole("heading").filter({ visible: true }).first()).toBeVisible();
    const place = WITH_ID.get(route);
    if (!(place && "gone" in place)) {
      await expectLoadedWithoutError(main);
    }
  });
}
