import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { canAccessPage, getPermissionsForRoles } from "../../src/lib/portal/permissions.js";
import { canAccessPortalRoute, PORTAL_ROUTES } from "../../src/lib/portal/portalRouteManifest";
import {
  ALL_ROLES,
  CONTRACTING_TEAM_ROLES,
  EXTERNAL_TOUR_MANAGER_PERMISSIONS,
  SALES_REP_ROLES,
  TICKETING_TEAM_ROLES,
} from "./lib/rolePolicy";
import {
  canOpenRecordPage,
  NOTIFICATION_ENTITY_TYPES,
  type PageAccess,
  type RecordPage,
  recordDestinations,
  recordHrefFor,
} from "./notificationPaths";

const EXTERNAL = "External tour manager";
const EVERYBODY = [...ALL_ROLES, EXTERNAL] as const;
const JOB_CARD_CREATORS = ["Accounts", "Accounts Head"] as const;
// A "finance head" is known by their function, and their role can be either of these.
const FINANCE_HEADS = ["Accounts Head", "Finance"] as const;
const OPERATIONS_TEAM = ["Operations", "Operations Cement", "Operations Head"] as const;
const QUERY_INTAKE = [
  "Admin",
  "Contracting Head",
  "Directors",
  "Head of Ticketing",
  "Operations Head",
] as const;

type Reader = (typeof EVERYBODY)[number];

interface NoticeKind {
  /** Readers whose role has no page for it. They get the notice without an arrow. */
  closedTo?: readonly Reader[];
  entityType: string;
  readers: readonly Reader[];
  titles: readonly string[];
}

/** Every notice the server writes, and the roles of the people it can reach. */
const NOTICES: NoticeKind[] = [
  {
    entityType: "approval",
    readers: ["Directors", "Finance"],
    titles: ["Expense finance approval requested"],
  },
  {
    entityType: "approval",
    readers: EVERYBODY,
    titles: ["Approval Approved", "Approval Needs Info", "Approval Rejected"],
  },
  {
    entityType: "expense",
    readers: EVERYBODY,
    titles: ["Expense approved", "Expense manager approval requested", "Expense rejected"],
  },
  {
    entityType: "inboundQueryIntent",
    readers: ["Sales", "Sales Head"],
    titles: ["New website enquiry", "Qualified inbound query"],
  },
  {
    entityType: "invoice",
    readers: FINANCE_HEADS,
    titles: ["Invoice has overdue balance"],
  },
  {
    // Sales hears that the Job Card exists, and may not open Job Cards.
    closedTo: SALES_REP_ROLES,
    entityType: "jobCard",
    readers: [...FINANCE_HEADS, ...SALES_REP_ROLES],
    titles: ["Job Card opened"],
  },
  {
    closedTo: ["HR", ...SALES_REP_ROLES],
    entityType: "jobCard",
    readers: EVERYBODY,
    titles: ["Job Card access shared"],
  },
  {
    entityType: "jobCard",
    readers: [...CONTRACTING_TEAM_ROLES, ...OPERATIONS_TEAM, ...TICKETING_TEAM_ROLES],
    titles: [
      "Contracting assignment",
      "Job Card needs operations owner",
      "Job Card opened on your query",
      "Job Card opened — start operations",
      "Operations assignment",
      "Passport validity blocks departure",
      "Ticket blockers before departure",
      "Ticketing assignment",
      "Visa blockers before departure",
    ],
  },
  {
    entityType: "leave",
    readers: ALL_ROLES,
    titles: [
      "Leave awaiting final authority approval",
      "Leave awaiting your approval",
      "Leave ready for HR approval",
      "Leave request pending",
      "Leave submitted for HR review",
    ],
  },
  {
    entityType: "postTourReport",
    readers: ALL_ROLES,
    titles: ["Post-tour report submitted"],
  },
  {
    closedTo: ["Sales"],
    entityType: "productionTest",
    readers: ["Sales"],
    titles: ["Production Test notification"],
  },
  {
    closedTo: [
      "Accounts",
      "Accounts Head",
      "Finance",
      "HR",
      "Operations",
      "Operations Cement",
      "Tour Manager",
      EXTERNAL,
    ],
    entityType: "proposal",
    readers: EVERYBODY,
    titles: ["Proposal access shared"],
  },
  {
    entityType: "proposal",
    readers: SALES_REP_ROLES,
    titles: ["Proposal document revised", "Proposal document uploaded"],
  },
  {
    entityType: "query",
    readers: JOB_CARD_CREATORS,
    titles: ["Job Card assigned", "Order confirmed — open Job Card"],
  },
  {
    closedTo: ["Finance"],
    entityType: "query",
    readers: [...JOB_CARD_CREATORS, "Finance"],
    titles: ["Confirmed query needs Job Card"],
  },
  {
    // Finance is told, and has neither the queries nor Job Card creation.
    closedTo: ["Finance"],
    entityType: "query",
    readers: ["Finance"],
    titles: ["Order confirmed"],
  },
  {
    entityType: "query",
    readers: QUERY_INTAKE,
    titles: [
      "Assign Ticketing SPOC",
      "Order confirmed — prepare operations",
      "Order lost",
      "Query needs Contracting SPOC",
      "Query ready for assignment",
      "Query submitted to Contracting",
      "Query team assigned by Sales",
      "Query team assignment updated",
      "Sales revision — contracting oversight",
      "Sales revision — operations oversight",
      "Sales revision — ticketing oversight",
    ],
  },
  {
    entityType: "query",
    readers: [...CONTRACTING_TEAM_ROLES, ...TICKETING_TEAM_ROLES],
    titles: [
      "Contracting assignment",
      "Order confirmed on your query",
      "Order lost on your query",
      "Query submitted for proposal work",
      "Query submitted for ticketing inputs",
      "Revise proposal",
      "Revise proposal costing",
      "Ticketing assignment",
    ],
  },
  {
    entityType: "query",
    readers: SALES_REP_ROLES,
    titles: [
      "Proposal document revised",
      "Proposal document uploaded",
      "Proposal ready for review",
    ],
  },
  {
    entityType: "ticket",
    readers: [...OPERATIONS_TEAM, ...TICKETING_TEAM_ROLES],
    titles: ["Ticket needs attention", "Ticketing action needed"],
  },
  {
    // Anybody on the staff can be the Tour Manager of a trip.
    closedTo: ["HR", ...SALES_REP_ROLES],
    entityType: "tourManager",
    readers: EVERYBODY,
    titles: ["Tour Manager allocated", "Tour Manager allocation updated"],
  },
];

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

const cases = NOTICES.flatMap(({ closedTo = [], entityType, readers, titles }) =>
  titles.flatMap((title) =>
    readers.map((reader) => ({ closed: closedTo.includes(reader), entityType, reader, title }))
  )
);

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
  /publishWork(?:flow)?Notification\(|notifyQueryOwner\(|notifyExpenseSubmitter\(|NudgeRisk|PlannedRoleNotification/;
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
