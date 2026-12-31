import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { canAccessPage, getPermissionsForRoles } from "../../src/lib/portal/permissions.js";
import { canAccessPortalRoute, PORTAL_ROUTES } from "../../src/lib/portal/portalRouteManifest";
import {
  NOTICE_CASES as cases,
  EVERY_READER as EVERYBODY,
  EXTERNAL_READER as EXTERNAL,
  type NoticeReader as Reader,
} from "../../test-helpers/notices";
import { EXTERNAL_TOUR_MANAGER_PERMISSIONS } from "./lib/rolePolicy";
import {
  canOpenRecordPage,
  NOTIFICATION_ENTITY_TYPES,
  type PageAccess,
  type RecordPage,
  recordDestinations,
  recordHrefFor,
} from "./notificationPaths";

function accessOf(reader: Reader) {
  const external = reader === EXTERNAL;
  const roles: string[] = external ? ["Tour Manager"] : [reader];
  const permissions: string[] = external
    ? [...EXTERNAL_TOUR_MANAGER_PERMISSIONS]
    : getPermissionsForRoles(roles);
  return { allowed: true, externalTourManager: external, permissions, roles } satisfies PageAccess;
}

/** The rule the page itself uses, for the shared list pages and for those with a page of their own. */
function pageIsOpen(page: RecordPage, access: ReturnType<typeof accessOf>) {
  return page in PORTAL_ROUTES
    ? canAccessPortalRoute({
        access,
        has: (permission) => access.permissions.includes(permission),
        view: page,
      })
    : canAccessPage(access, page);
}

describe("Every notice leads each of its readers to its record, or shows no arrow", () => {
  test("The page rule here is the pages' own, for every role", () => {
    const pages = new Set(
      NOTIFICATION_ENTITY_TYPES.flatMap((entityType) =>
        ["", ...cases.map(({ title }) => title)].flatMap((title) =>
          recordDestinations({ entityId: "id-1", entityType, title }).map(({ page }) => page)
        )
      )
    );
    expect(pages.size).toBeGreaterThan(15);
    const differences = EVERYBODY.flatMap((reader) => {
      const access = accessOf(reader);
      return [...pages]
        .filter((page) => canOpenRecordPage(access, page) !== pageIsOpen(page, access))
        .map((page) => `${reader}: ${page}`);
    });
    expect(differences).toEqual([]);
  });

  test("Nobody is sent to a page that is closed to them, or left without one they have", () => {
    const wrong = cases.flatMap(({ closed, entityType, reader, title }) => {
      const access = accessOf(reader);
      const record = { entityId: "id-1", entityType, title };
      const href = recordHrefFor(record, access);
      const destination = recordDestinations(record).find((candidate) => candidate.href === href);
      const opens = Boolean(destination && pageIsOpen(destination.page, access));
      const namesRecord = Boolean(href?.includes("id-1"));
      return opens === !closed && namesRecord === !closed
        ? []
        : [`${entityType} "${title}" for ${reader}: ${href}`];
    });
    expect(wrong).toEqual([]);
  });

  test("Every record kind has its destination, or says that it has none", () => {
    const without = NOTIFICATION_ENTITY_TYPES.filter(
      (entityType) => recordDestinations({ entityId: "id-1", entityType, title: "" }).length === 0
    );
    expect(without.sort()).toEqual([
      "postTourFeedback",
      "productionTest",
      "travelerFeedbackRequest",
    ]);
  });
});

const TEST_FILE = /\.(?:test|integration)\.ts$/;
const WRITES_NOTICES =
  /publishWork(?:flow)?Notification\(|notifyStaffInApp\(|notifyQueryOwner\(|notifyExpenseSubmitter\(|NudgeRisk|PlannedRoleNotification/;
const TITLE_LINE = /\b\w*[tT]itle(?::|\s=)\s*(.+(?:\n\s+[?:].+)*)/g;
const WORDS = /["`]([A-Z][^"`]+)["`]/g;
const NOTICE_SOURCES = [".", "lib"];

function writtenTitles() {
  return NOTICE_SOURCES.flatMap((folder) => {
    const path = join(import.meta.dir, folder);
    return readdirSync(path)
      .filter((name) => name.endsWith(".ts") && !TEST_FILE.test(name))
      .map((name) => readFileSync(join(path, name), "utf8"))
      .filter((source) => WRITES_NOTICES.test(source))
      .flatMap((source) =>
        [...source.matchAll(TITLE_LINE)].flatMap(([, value = ""]) =>
          [...value.matchAll(WORDS)].map(([, words = ""]) => words)
        )
      );
  });
}

test("A notice title in the server's code that is not in the list above fails here", () => {
  const known = new Set(cases.map(({ title }) => title));
  const written = new Set(writtenTitles());
  expect(written.size).toBeGreaterThan(35);
  // Two titles end in the decision that was made; the list has each of them written out.
  const unknown = [...written].filter((title) => !(known.has(title) || title.includes("${")));
  expect(unknown).toEqual([]);
});
