import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import {
  ALL_ROLES,
  EXTERNAL_TOUR_MANAGER_PERMISSIONS,
  getRolePermissions,
} from "@convex/crm/lib/rolePolicy";
import { act } from "react";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import { getPortalRouteDefinition } from "@/lib/portal/portalRouteManifest";
import { createPortalSearchInput } from "@/lib/portal/searchInput";
import { until } from "../portalTestWaits";
import { findButton, installPortalDom } from "./officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/passport");
const noop = () => undefined;
let createRoot;
let PortalWorkspaceHeader;

beforeAll(async () => {
  mock.module("convex/react", () => ({ usePaginatedQuery: noop, useQuery: noop }));
  [{ createRoot }, { PortalWorkspaceHeader }] = await Promise.all([
    import("react-dom/client"),
    import("./PortalWorkspaceHeader"),
  ]);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const inRoles = (...roles) => ({ permissions: getRolePermissions(roles), roles });

/** The lines of a list's More menu for this person, null when they have none, and what pressing one opens. */
async function menuOf(access, { press, view = "passport" } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const opened = [];
  const has = (permission) => access.permissions.includes(permission);
  await act(async () =>
    root.render(
      <PortalWorkspaceHeader
        workspace={{
          access,
          allowed: true,
          canFetch: true,
          clearAllFilters: noop,
          dateRange: { from: null, to: null },
          error: "",
          filtersActive: false,
          has,
          jobCardFilter: "",
          listFilterConfig: getListFilterConfig(view),
          listFilters: {},
          meta: getPortalRouteDefinition(view),
          modal: null,
          openModal: (modal) => opened.push(modal),
          pagination: {},
          periodFiltered: { travellers: [], visas: [] },
          search: "",
          searchInput: createPortalSearchInput(""),
          team: [],
          view,
          viewResultCount: 0,
        }}
      />
    )
  );
  const close = async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
  };
  const more = findButton(container, "More");
  if (!more) {
    await close();
    return { labels: null, opened };
  }
  await act(async () => more.click());
  const lines = () => [...document.querySelectorAll('[role="menuitem"]')];
  await until(() => lines().length > 0);
  const labels = lines().map((line) => line.textContent);
  if (press) {
    await act(async () => lines()[labels.indexOf(press)].click());
  }
  await close();
  return { labels, opened };
}

const OFFICE_PASSPORT_ROLES = [
  "Admin",
  "Directors",
  "Director Cement",
  "Operations",
  "Operations Cement",
  "Operations Head",
];
const FULL_MENU = [
  "Export Passport",
  "Import Passport",
  "Export Insurance",
  "Export Passport Exceptions",
];

describe("The passport list's More menu", () => {
  test("Office passport roles get all four lines, and no other role gets a menu", async () => {
    const menus = {};
    for (const role of ALL_ROLES) {
      // biome-ignore lint/performance/noAwaitInLoops: the menus share one document.
      menus[role] = (await menuOf(inRoles(role))).labels;
    }
    expect(menus).toEqual(
      Object.fromEntries(
        ALL_ROLES.map((role) => [role, OFFICE_PASSPORT_ROLES.includes(role) ? FULL_MENU : null])
      )
    );
  }, 30_000);

  test.each([
    ["a tour manager who also sells tickets", inRoles("Tour Manager", "Ticketing"), null],
    [
      "a tour manager who also works in Operations",
      inRoles("Tour Manager", "Operations"),
      FULL_MENU,
    ],
    [
      "an external tour manager",
      { permissions: [...EXTERNAL_TOUR_MANAGER_PERMISSIONS], roles: ["Tour Manager"] },
      null,
    ],
    // No role is like these two today: each line follows its own rule, not the import's.
    [
      "office staff who may view passports but not change them",
      { permissions: ["view:travellers", "view:visa"], roles: ["Operations"] },
      ["Export Insurance", "Export Passport Exceptions"],
    ],
    [
      "office staff who may view passports but not travellers",
      { permissions: ["view:visa"], roles: ["Operations"] },
      ["Export Passport Exceptions"],
    ],
  ])("For %s", async (_who, access, labels) => {
    expect((await menuOf(access)).labels).toEqual(labels);
  });

  test("Each line opens its own window, and other lists keep their menus", async () => {
    const opened = [];
    for (const press of FULL_MENU) {
      // biome-ignore lint/performance/noAwaitInLoops: the menus share one document.
      opened.push(...(await menuOf(inRoles("Operations"), { press })).opened);
    }
    expect(opened).toEqual([
      "passportExport",
      "passportImport",
      "insuranceExport",
      "passportExceptionsExport",
    ]);
    expect((await menuOf(inRoles("Operations"), { view: "visa" })).labels).toEqual([
      "Export Visa",
      "Import Visa",
    ]);
    expect((await menuOf(inRoles("Operations"), { view: "travellers" })).labels).toEqual([
      "Export Traveller Master",
      "Import Traveller Master",
    ]);
  });
});
