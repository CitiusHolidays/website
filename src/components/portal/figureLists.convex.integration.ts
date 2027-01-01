import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import type { FigureId } from "@convex/crm/figureLists";
import { METRIC_VERSION } from "@convex/crm/metricAggregates";
import { loadSourceDocument, syncProjection } from "@convex/crm/metricProjection";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import {
  makeFunctionReference,
  type PaginationOptions,
  type PaginationResult,
} from "convex/server";
import { convexTest } from "convex-test";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
  buildHomeMetrics,
  buildQueueRows,
  buildReadinessRows,
  buildSplitTabs,
  buildTicketAttentionRows,
  buildWorkflowRows,
} from "@/components/portal/dashboard/homeModel";
import { shownPeopleHref, shownPeopleOf } from "@/components/portal/operations/people/shownPeople";
import { buildPortalWorkspaceRows } from "@/components/portal/workspace/portalWorkspaceRows";
import {
  COUNTED_LISTS,
  countedListUrl,
} from "@/components/portal/workspace/ticketing/ticketingLinks";
import {
  approvalListArguments,
  buildDateBounds,
  invoiceListArguments,
  jobCardListArguments,
  type ListRequest,
  leaveListArguments,
  pnrListArguments,
  proposalListArguments,
  queryListFilters,
  ticketListArguments,
} from "@/components/portal/workspace/workspaceListArguments";
import { buildFigureHref, buildUrgentViewAllHref } from "@/lib/portal/dashboardLinks";
import { resolveDashboardPersona, resolveHomeRows } from "@/lib/portal/dashboardPersona";
import { getListFilterConfig } from "@/lib/portal/listFilterConfig";
import { pipeViewRows } from "@/lib/portal/pipeViewRows";
import { parseUrlFilterState } from "@/lib/portal/urlFilterState";
import { insertFigureRecords, TODAY } from "./figureLists.fixture";

/**
 * Every number of a home or the Ticket Dashboard that is a link, beside the list its link opens. The
 * numbers come from the server, the address from the page's own code, and the list is read as the
 * browser reads it: the arguments of the address, every page, then the page's own filter.
 */
const ISSUER = "https://figure-lists.test";
const NOW = Date.parse("2026-12-21T06:00:00Z");
const NO_DATES = { from: null, to: null };
/** Half of the records were made before this period. */
const PERIOD = { from: "2026-12-01", to: "2026-12-21" };

type Role = Doc<"staffUsers">["roles"][number];
interface Dates {
  from: string | null;
  to: string | null;
}
type Test = ReturnType<typeof convexTest>;

const HOMES: Role[][] = [
  ["Admin"],
  ["Directors"],
  ["Sales"],
  ["Sales Head"],
  ["Contracting"],
  ["Contracting Head"],
  ["Operations"],
  ["Operations Head"],
  ["Ticketing"],
  ["Head of Ticketing"],
  ["Finance"],
  ["Accounts"],
  ["Accounts Head"],
  ["HR"],
  ["Director Cement"],
  ["Sales Cement"],
  ["Contracting Cement"],
];

async function addPerson(t: Test, roles: Role[]) {
  const name = roles.join(" ");
  const subject = `auth-${name}`;
  const authUserId = `${ISSUER}|${subject}`;
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: authUserId,
      createdAt: 1000,
      legacyAuthUserId: subject,
      status: "linked",
      updatedAt: 1000,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: subject,
      createdAt: 1000,
      email: `${subject}@example.invalid`,
      emailNormalized: `${subject}@example.invalid`,
      name,
      roles,
      updatedAt: 1000,
    });
  });
  const actor = t.withIdentity({ issuer: ISSUER, subject, tokenIdentifier: authUserId });
  return { actor, authUserId, id, name, roles };
}

type Person = Awaited<ReturnType<typeof addPerson>>;

/** Stores the totals as the scheduled job does, and publishes them. */
async function storeTotals(t: Test, added: Awaited<ReturnType<typeof insertFigureRecords>>) {
  await t.run(async (ctx) => {
    // One after the other, as the job does it: each one adds to the totals of the ones before.
    await added.reduce(async (earlier, { id, table }) => {
      await earlier;
      await syncProjection(ctx, table, id, await loadSourceDocument(ctx, table, id));
    }, Promise.resolve());
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: NOW,
    });
  });
}

type Page = PaginationResult<{ id: string }>;
type ReadPage = (paginationOpts: { cursor: string | null; numItems: number }) => Promise<Page>;

async function readAll(read: ReadPage, cursor: string | null = null): Promise<{ id: string }[]> {
  const { continueCursor, isDone, page } = await read({ cursor, numItems: 50 });
  return isDone ? page : [...page, ...(await readAll(read, continueCursor))];
}

/** The list pages a figure may open: how each is read, and which of the page's rows it shows. */
const LISTS = {
  "/portal/accounts/job-cards": {
    rows: "accountsQueries",
    source: "queries",
    view: "accounts-job-cards",
  },
  "/portal/approvals": { rows: "approvals", source: "approvals", view: "approvals" },
  "/portal/contracting": { rows: "contractingQueries", source: "queries", view: "contracting" },
  "/portal/employees-on-leave": { rows: "leaves", source: "leaves", view: "employees-on-leave" },
  "/portal/finance": { rows: "invoices", source: "invoices", view: "finance" },
  "/portal/flights": { rows: "pnrs", source: "pnrs", view: "flights" },
  "/portal/job-cards": { rows: "jobCards", source: "jobCards", view: "job-cards" },
  "/portal/pipeline": { rows: "queries", source: "queries", view: "pipeline" },
  "/portal/proposals": { rows: "proposals", source: "proposals", view: "proposals" },
  "/portal/queries": { rows: "queries", source: "queries", view: "queries" },
  "/portal/tickets": { rows: "allTickets", source: "tickets", view: "tickets" },
} as const;

/** Addresses of the lists before the Operations area. Each goes on to People, with the same figure. */
const OLD_LISTS = {
  "/portal/travellers": "travellers",
  "/portal/visa": "visa",
} as const;

/** By name, as the values come from an address: the server refuses any that it does not know. */
const listNamed = (name: string) =>
  makeFunctionReference<
    "query",
    { [field: string]: PaginationOptions | number | string | undefined },
    Page
  >(name);

/** One read of a list with the arguments its page sends. */
function pageReader({ actor }: Person, source: ListSource, request: ListRequest): ReadPage {
  const { argumentsOf, name } = LIST_READS[source];
  return (paginationOpts) =>
    actor.query(listNamed(name), { ...argumentsOf(request), paginationOpts });
}

const LIST_READS = {
  approvals: { argumentsOf: approvalListArguments, name: "crm/approvals:list" },
  invoices: { argumentsOf: invoiceListArguments, name: "crm/finance:listInvoices" },
  jobCards: { argumentsOf: jobCardListArguments, name: "crm/jobCards:listPage" },
  leaves: { argumentsOf: leaveListArguments, name: "crm/leave:list" },
  pnrs: { argumentsOf: pnrListArguments, name: "crm/ticketing:listPnrs" },
  proposals: { argumentsOf: proposalListArguments, name: "crm/proposals:listPage" },
  queries: { argumentsOf: queryListFilters, name: "crm/queries:listPage" },
  tickets: { argumentsOf: ticketListArguments, name: "crm/ticketing:listTickets" },
};
type ListSource = keyof typeof LIST_READS;

/** As a person gets there: the old address goes on to People, and that page asks for its people. */
async function openPeople({ actor }: Person, oldPage: string, searchParams: URLSearchParams) {
  const address = shownPeopleHref(oldPage, searchParams) ?? "";
  const people = shownPeopleOf(new URL(address, "https://portal.test").searchParams);
  if (!people) {
    throw new Error(`People shows no figure for ${oldPage}?${searchParams}`);
  }
  const rows = await readAll((paginationOpts) =>
    actor.query(api.crm.travellers.listPage, { ...people.args, paginationOpts })
  );
  const ids = rows.map(({ id }) => id).sort(byText);
  if (oldPage !== "visa") {
    return ids;
  }
  // This figure counts visa records, and the made-up people have several: each is the person of one.
  const { createdAtFrom, createdAtTo } = people.args;
  const records: { id: string; travellerId?: string }[] = await readAll((paginationOpts) =>
    actor.query(api.crm.visa.list, {
      createdAtFrom,
      createdAtTo,
      paginationOpts,
      show: "pending",
    })
  );
  expect(ids).toEqual(records.map(({ travellerId = "" }) => travellerId).sort(byText));
  return records.map(({ id }) => id).sort(byText);
}

async function openList(person: Person, href: string) {
  const { pathname, searchParams } = new URL(href, "https://portal.test");
  const oldList = Object.entries(OLD_LISTS).find(([path]) => path === pathname)?.[1];
  if (oldList) {
    return await openPeople(person, oldList, searchParams);
  }
  const list = Object.entries(LISTS).find(([path]) => path === pathname)?.[1];
  if (!list) {
    throw new Error(`No list at ${pathname}`);
  }
  const listFilterConfig = getListFilterConfig(list.view);
  const { dateRange, jobCardFilter, listFilters, search } = parseUrlFilterState(
    searchParams,
    listFilterConfig
  );
  const loaded = await readAll(
    pageReader(person, list.source, {
      access: null,
      dateBounds: buildDateBounds(dateRange),
      jobCardFilter,
      listFilters,
      normalizedSearch: search,
      pnrListOpen: searchParams.get("tab") === "pnrs",
      referenceDate: TODAY,
      view: list.view,
    })
  );
  // SAFETY: the rows are the ones the server sent for this very list; every other list is empty.
  const { workspaceRows } = buildPortalWorkspaceRows({
    ...EMPTY_ROWS,
    dateRange,
    jobCardFilter,
    listFilterConfig,
    listFilters,
    referenceDate: TODAY,
    search,
    view: list.view,
    [list.source]: loaded,
  } as Parameters<typeof buildPortalWorkspaceRows>[0]);
  // The board has no list of its own: it filters the cards of each column by the page's filters.
  const shown =
    list.view === "pipeline"
      ? pipeViewRows(loaded, {
          dateRange,
          filterConfig: listFilterConfig,
          jobCardFilter,
          listFilters,
          search,
          searchKeys: [],
          view: list.view,
        })
      : (workspaceRows[list.rows] ?? []);
  return shown.map((row: { id: unknown }) => String(row.id)).sort(byText);
}

const EMPTY_ROWS = {
  activity: [],
  approvals: [],
  expenses: [],
  flightItinerary: [],
  invoices: [],
  jobCards: [],
  leaves: [],
  notifications: [],
  pagination: {},
  pnrs: [],
  proposals: [],
  queries: [],
  seats: [],
  staff: [],
  team: [],
  tickets: [],
};

const byText = (left: string, right: string) => left.localeCompare(right);

interface LinkedFigure {
  count: number;
  href: string;
  name: string;
}

interface HomeTotal {
  href: string;
  id: string;
  label: string;
  value: string | null;
}

/** A count as its page writes it, back as a number. */
const written = (value: number | string | null | undefined) =>
  Number(String(value ?? 0).replaceAll(",", ""));

const linked = (figures: { count: number; href?: string; name: string }[]) =>
  figures.flatMap(({ count, href, name }): LinkedFigure[] => (href ? [{ count, href, name }] : []));

async function openHome({ actor }: Person, dateRange: Dates) {
  const access = await actor.query(api.crm.staff.getMyPortalAccess, {});
  const has = (permission: string) => Boolean(access?.permissions?.includes(permission));
  const personaId = resolveDashboardPersona(has);
  const blocks = new Set<string>(resolveHomeRows(personaId, has).flat());
  const period = dateRange.from
    ? { from: dateRange.from, to: dateRange.to ?? undefined }
    : undefined;
  const summary = await actor.query(api.crm.dashboard.getPortalSummary, {
    dateRange: period,
    referenceDate: TODAY,
    referenceNow: NOW,
  });
  return { blocks, dateRange, has, period, personaId, summary };
}

type Home = Awaited<ReturnType<typeof openHome>>;

async function totalFigures({ actor }: Person, home: Home, invoices: number) {
  const { blocks, summary } = home;
  if (!blocks.has("counts")) {
    return [];
  }
  const departures = blocks.has("departures")
    ? await actor.query(api.crm.dashboard.getHomeDepartures, { referenceDate: TODAY })
    : undefined;
  // These two are written as an amount. What they count stands beside it.
  const counted = new Map([
    ["outstanding", summary.metrics.paymentPending],
    ["revenuePipeline", invoices],
  ]);
  return linked(
    buildHomeMetrics({ ...home, departures }).map((metric: HomeTotal) => ({
      count: counted.get(metric.id) ?? written(metric.value),
      href: metric.href,
      name: metric.label,
    }))
  );
}

function queueFigures(home: Home) {
  return home.blocks.has("queues")
    ? linked(
        buildQueueRows(home).map(({ href, label, value }) => ({
          count: value ?? 0,
          href,
          name: label,
        }))
      )
    : [];
}

async function splitFigures({ actor }: Person, { blocks, dateRange, summary }: Home) {
  if (!(blocks.has("split") || blocks.has("pipeline"))) {
    return [];
  }
  const own = blocks.has("needs")
    ? await actor.query(api.crm.dashboard.getHomeQueries, { lane: "sales" })
    : null;
  const breakdowns = own?.breakdown ? [null, own.breakdown] : [null];
  return linked(
    breakdowns
      .flatMap((breakdown) => buildSplitTabs({ breakdown, dateRange, summary }))
      .flatMap(({ label, parts }) =>
        parts.map(({ count, href, name }: { count: number; href?: string; name: string }) => ({
          count,
          href,
          name: `${label}: ${name}`,
        }))
      )
  );
}

/** What is missing for the travellers, the tickets that wait, and where each department stands. */
function directorFigures(home: Home) {
  const rows = [
    home.blocks.has("readiness")
      ? buildReadinessRows(home).flatMap((row) =>
          row.missing === null ? [] : [{ ...row, value: row.missing }]
        )
      : [],
    home.blocks.has("tickets") ? buildTicketAttentionRows(home) : [],
    home.blocks.has("workflow") ? buildWorkflowRows(home) : [],
  ].flat();
  return linked(rows.map(({ href, label, value }) => ({ count: value ?? 0, href, name: label })));
}

/** The sections that name how many wait, with "See all" beside the number. */
async function sectionFigures({ actor }: Person, { blocks }: Home) {
  const when = async (block: string, figures: () => Promise<LinkedFigure[]>) =>
    blocks.has(block) ? await figures() : [];
  const day = { referenceDate: TODAY };
  const needs = async (lane: "contracting" | "sales", figure: FigureId) => {
    const { needsTotal } = await actor.query(api.crm.dashboard.getHomeQueries, { lane });
    return [{ count: needsTotal, href: buildFigureHref(figure), name: `Needs: ${figure}` }];
  };
  const sections = await Promise.all([
    when("decisions", async () => {
      const { total } = await actor.query(api.crm.dashboard.getHomeDecisions, {});
      return [
        { count: total, href: buildUrgentViewAllHref("approvals", NO_DATES), name: "Decisions" },
      ];
    }),
    when("needs", () => needs("sales", "queriesNeedingYou")),
    when("costing", () => needs("contracting", "queriesToCost")),
    when("overdue", async () => {
      const { total } = await actor.query(api.crm.dashboard.getHomeOverdue, day);
      return [{ count: total, href: buildFigureHref("overdueInvoices"), name: "Overdue" }];
    }),
    when("departures", async () => {
      const { total } = await actor.query(api.crm.dashboard.getHomeDepartures, day);
      return [{ count: total, href: buildFigureHref("departures30d"), name: "Departures" }];
    }),
    when("leave", async () => {
      const { away, pending } = await actor.query(api.crm.dashboard.getHomeLeave, day);
      return [
        { count: pending.total, href: buildFigureHref("pendingLeave"), name: "Pending leave" },
        // Each person of the made-up records is away once, so people and leave are the same number.
        { count: away.total, href: buildFigureHref("awayThisWeek"), name: "Away this week" },
      ];
    }),
  ]);
  return sections.flat();
}

async function ticketFigures({ actor }: Person, { dateRange, has, period }: Home) {
  if (!has("view:ticketing")) {
    return [];
  }
  const totals = await actor.query(api.crm.ticketing.dashboard, {
    dateRange: period,
    referenceNow: NOW,
  });
  // Totals that are not complete are not shown.
  return totals.aggregateCoverage.complete
    ? COUNTED_LISTS.map((list) => ({
        count: totals[list.total],
        href: countedListUrl(list, dateRange),
        name: `Ticket Dashboard ${list.label}`,
      }))
    : [];
}

/** Every number of a person that is a link. `invoices` is how many the dates leave. */
async function linkedFigures(person: Person, dateRange: Dates, invoices: number) {
  const home = await openHome(person, dateRange);
  return [
    ...(await totalFigures(person, home, invoices)),
    ...queueFigures(home),
    ...directorFigures(home),
    ...(await sectionFigures(person, home)),
    ...(await splitFigures(person, home)),
    ...(await ticketFigures(person, home)),
  ];
}

/** The figures whose list holds another number of records, as "name: counted / listed". */
async function mismatches(person: Person, figures: LinkedFigure[]) {
  const checked = await Promise.all(
    figures.map(async ({ count, href, name }) => {
      const ids = await openList(person, href);
      return ids.length === count && new Set(ids).size === ids.length
        ? []
        : [`${name}: counts ${count}, opens ${ids.length} (${href})`];
    })
  );
  return checked.flat();
}

async function setUp(roles: Role[], stored: boolean) {
  const t = convexTest({ modules, schema });
  const person = await addPerson(t, roles);
  const added = await t.run((ctx) => insertFigureRecords(ctx, person));
  if (stored) {
    await storeTotals(t, added);
  }
  return { person, t };
}

// The browser takes the day from its own clock.
beforeAll(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterAll(() => {
  vi.useRealTimers();
});

describe("Every number that is a link opens a list of exactly the records it counts", () => {
  for (const roles of HOMES) {
    for (const [totals, stored] of [
      ["stored totals", true],
      ["counted rows", false],
    ] as const) {
      for (const [dates, period] of [
        ["all dates", NO_DATES],
        ["a period", PERIOD],
      ] as const) {
        test(`${roles.join(" and ")}, ${totals}, ${dates}`, async () => {
          const { person, t } = await setUp(roles, stored);
          const { createdAtFrom = 0 } = buildDateBounds({
            from: period.from ?? undefined,
          });
          const invoices = await t.run((ctx) => ctx.db.query("invoices").collect());
          const figures = await linkedFigures(
            person,
            period,
            // Every invoice counts as revenue, so its date alone decides.
            invoices.filter(({ createdAt }) => createdAt >= createdAtFrom).length
          );
          expect(figures.length).toBeGreaterThan(0);
          expect(await mismatches(person, figures)).toEqual([]);
        });
      }
    }
  }
});

/** What an administrator's numbers must hold, written out by hand from the made-up records. */
const BY_HAND = {
  "Active queries": 126,
  "Contracting: in progress": 36,
  "Departures in 30 days": 24,
  "Open job cards": 48,
  Outstanding: 12,
  // Of the five travellers of each of the four trips.
  Passports: 16,
  Rooms: 12,
  "Ticket Dashboard FIT tickets": 28,
  "Tickets with a refund pending or cancelled": 24,
  "Tour manager": 20,
  "Traveller details": 12,
  "Visa Follow-ups": 32,
  Visas: 12,
};

test("an administrator's numbers are the ones counted by hand, and their lists hold those records", async () => {
  const { person, t } = await setUp(["Admin"], true);
  const figures = new Map(
    (await linkedFigures(person, NO_DATES, 20)).map((figure) => [figure.name, figure])
  );
  const counts = Object.keys(BY_HAND).map((name) => [name, figures.get(name)?.count]);
  expect(Object.fromEntries(counts)).toEqual(BY_HAND);

  const expected = await t.run(async (ctx) => {
    const [jobCards, tickets, visas] = await Promise.all([
      ctx.db.query("jobCards").collect(),
      ctx.db.query("tickets").collect(),
      ctx.db.query("visaRecords").collect(),
    ]);
    const idsOf = (rows: { _id: string }[]) => rows.map(({ _id }) => _id).sort(byText);
    return {
      "Departures in 30 days": idsOf(
        jobCards.filter(
          ({ status, travelStartDate = "" }) =>
            status !== "Closed" &&
            travelStartDate >= "2026-12-21" &&
            travelStartDate <= "2027-01-20"
        )
      ),
      "Tickets with a refund pending or cancelled": idsOf(
        tickets.filter(({ ticketStatus }) => ["Refund Pending", "Cancelled"].includes(ticketStatus))
      ),
      "Visa Follow-ups": idsOf(
        visas.filter(({ status }) =>
          ["Not Started", "Checklist Shared", "Documents Pending", "Awaiting"].includes(status)
        )
      ),
    };
  });
  const opened = await Promise.all(
    Object.keys(expected).map(async (name) => [
      name,
      await openList(person, figures.get(name)?.href ?? ""),
    ])
  );
  expect(Object.fromEntries(opened)).toEqual(expected);
});

test.each([
  // Unpaid and due before today: two of the five invoices of each of the four trips.
  { counted: { Overdue: 8 }, role: "Finance" },
  // One leave ends on the Monday of the week and one starts on its Sunday.
  { counted: { "Away this week": 2, "Pending leave": 2 }, role: "HR" },
  // The person's own open queries, without those that open to them only for the tickets.
  { counted: { "Type: Cement": 21, "Type: Cement Bidding": 21, "Type: MICE": 21 }, role: "Sales" },
] as const)(
  "$role: the numbers beside a list are the ones counted by hand",
  async ({ counted, role }) => {
    const { person } = await setUp([role], true);
    const figures = await linkedFigures(person, NO_DATES, 20);
    const counts = new Map(figures.map(({ count, name }) => [name, count]));
    expect(
      Object.fromEntries(Object.keys(counted).map((name) => [name, counts.get(name)]))
    ).toEqual(counted);
  }
);

test("the first page of a list holds its records, however many others are newer", async () => {
  const { person, t } = await setUp(["Admin"], false);
  await t.run(async (ctx) => {
    const [jobCard, traveller] = await Promise.all([
      ctx.db.query("jobCards").first(),
      ctx.db.query("travellers").first(),
    ]);
    if (!(jobCard && traveller)) {
      throw new Error("The records are missing");
    }
    // More than one read of a list may look at.
    await Promise.all(
      Array.from({ length: 450 }, async (_, index) => {
        const times = { createdAt: NOW + index, updatedAt: NOW + index };
        await ctx.db.insert("visaRecords", {
          ...times,
          jobCardId: jobCard._id,
          status: "Approved",
          travellerId: traveller._id,
          updatedBy: "auth-someone",
        });
        await ctx.db.insert("tickets", {
          ...times,
          createdBy: "auth-someone",
          jobCardId: jobCard._id,
          paymentType: "Company Paid",
          ticketStatus: "Issued",
          ticketType: "Group Ticket",
        });
      })
    );
  });
  const firstPage = { cursor: null, numItems: 50 };
  const lists = await Promise.all([
    person.actor.query(api.crm.visa.list, { paginationOpts: firstPage, show: "pending" }),
    person.actor.query(api.crm.ticketing.listTickets, {
      paginationOpts: firstPage,
      ticketType: "FIT Ticket",
    }),
    person.actor.query(api.crm.ticketing.listTickets, {
      paginationOpts: firstPage,
      ticketStatus: "Refund Pending",
    }),
  ]);
  expect(lists.map(({ page }) => page.length)).toEqual([8, 28, 12]);
});
