import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { canAccessPage, getPermissionsForRoles } from "../../src/lib/portal/permissions.js";
import { canAccessPortalRoute, PORTAL_ROUTES } from "../../src/lib/portal/portalRouteManifest";
import { hasOwnKey } from "../../src/lib/runtimeValues";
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

/** Records whose own page became a panel of the Operations area, and what a reader needs beside its page. */
const IN_OPERATIONS = {
  "external-tour-managers": { page: "operations-managers" },
  hotels: { page: "operations-hotels" },
  passport: { closedToExternal: true, page: "operations-people", permission: "view:visa" },
  travellers: { page: "operations-people" },
  visa: { page: "operations-people", permission: "view:visa" },
} satisfies Partial<
  Record<RecordPage, { closedToExternal?: boolean; page: string; permission?: string }>
>;

/** The rule the page itself uses, for the shared list pages and for those with a page of their own. */
function pageIsOpen(page: RecordPage, access: ReturnType<typeof accessOf>) {
  if (hasOwnKey(IN_OPERATIONS, page)) {
    const now: { closedToExternal?: boolean; page: string; permission?: string } =
      IN_OPERATIONS[page];
    return (
      canAccessPage(access, now.page) &&
      (!now.permission || access.permissions.includes(now.permission)) &&
      !(now.closedToExternal && access.externalTourManager)
    );
  }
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
      "googleDrive",
      "notificationEmail",
      "postTourFeedback",
      "productionTest",
      "staffUser",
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

test("The notice of a passport drop leads to the trip, and any other of the Job Card to the Job Card", () => {
  const record = { entityId: "job1", entityType: "jobCard" };
  const operations = { allowed: true, permissions: ["view:jobCards", "view:travellers"] };
  const drop = { ...record, title: "JC-0001-ES: 1 passport read, 1 needs you" };
  expect(recordHrefFor(drop, operations)).toBe("/portal/operations/trip/job1");
  expect(recordHrefFor(drop, { allowed: true, permissions: ["view:jobCards"] })).toBe(
    "/portal/job-cards/job1"
  );
  expect(recordHrefFor({ ...record, title: "Job Card opened" }, operations)).toBe(
    "/portal/job-cards/job1"
  );
});
