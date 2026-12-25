import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { PENDING_VISA_STATUSES } from "./figureLists";
import { loadDecidingQuery } from "./jobCardVisibility";
import {
  applyPortalRecordScope,
  canSeeAllPortalRecords,
  canSeeJobCardRecord,
  canSeeQueryRecord,
  isHead,
  PERMISSIONS,
  type PortalAccess,
  type PortalDateRange,
  resolvePortalDateRange,
  shouldApplyCementScope,
} from "./lib";
import {
  canSeeEveryJobCard,
  isCollaborator,
  jobCardRecordGrant,
  ownsAuthRecord,
  ownsNamedRecord,
  ownsTourManagerJobCard,
} from "./lib/recordScope";
import { hasRole } from "./lib/staffAccess";
import { sumMetricScopes } from "./metricAggregates";
import { applyCrmCreatedAtIndexRange, mapInBoundedBatches } from "./paginationPolicy";
import {
  loadTourManagerGroupScope,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

/**
 * The rows behind one person's own totals. The home first reads the newest rows of each table; when
 * that page is full, a person's older rows are fetched here through the indexes on who owns them.
 * These walks only find candidates: `applyPortalRecordScope` still decides every row.
 */
const OWN_WALK_LIMIT = 480;
/** The Ticket Dashboard reads little else, so it follows a person further back. */
const JOB_CARD_WALK_LIMIT = 960;
const ROWS_PER_QUERY = 40;
/** How many small reads run side by side, so that many of them take one wait and not one after another. */
const SIDE_BY_SIDE = 250;

/** These roles read company-wide records, so owner indexes cannot find all their rows. */
const COMPANY_READER_ROLES = ["Accounts", "Accounts Head", "Finance"];

export function readsOwnRows(access: PortalAccess) {
  return !(
    canSeeAllPortalRecords(access) ||
    isHead(access) ||
    COMPANY_READER_ROLES.some((role) => hasRole(access, role))
  );
}

const TOTALS_BY_TABLE = {
  approvals: ["pendingApprovals"],
  invoices: ["outstandingAmount", "paymentPending", "revenuePipeline"],
  jobCards: ["departures30d", "jobCardsOpen"],
  proposals: ["proposalsSent"],
  queries: ["activeQueries", "confirmedJobs"],
  tickets: ["ticketsPending"],
  travellers: ["travellers"],
  visas: ["visaPending"],
} as const;

export type SummaryTable = keyof typeof TOTALS_BY_TABLE;
/** The last two are queues with a walk of their own. */
export type SummaryTotal =
  | (typeof TOTALS_BY_TABLE)[SummaryTable][number]
  | "jobCardsPending"
  | "proposalsWithContracting";

/** The tables whose rows are of one group of a trip. */
export const GROUP_TABLES: readonly SummaryTable[] = ["tickets", "travellers", "visas"];

/**
 * The totals that may miss older rows, given the tables that were not read to the end. `fromRows`
 * says whose totals are counted from rows at all.
 */
export function totalsFromShortTables(
  short: Record<SummaryTable, boolean>,
  fromRows: (table: SummaryTable) => boolean
): SummaryTotal[] {
  // SAFETY: the keys of a closed literal object are exactly its table names.
  return (Object.keys(TOTALS_BY_TABLE) as SummaryTable[])
    .filter((table) => short[table] && fromRows(table))
    .flatMap((table): SummaryTotal[] => [...TOTALS_BY_TABLE[table]])
    .sort();
}

/** The newest rows of each table the reader may open, before anyone's scope is applied. */
export interface SummaryPages {
  approvals: Doc<"approvalRequests">[];
  invoices: Doc<"invoices">[];
  jobCards: Doc<"jobCards">[];
  proposals: Doc<"proposals">[];
  queries: Doc<"queries">[];
  tickets: Doc<"tickets">[];
  travellers: Doc<"travellers">[];
  visas: Doc<"visaRecords">[];
}

export interface SummarySource {
  dateRange: PortalDateRange | undefined;
  /** The tables whose page stopped at its limit, so older rows may exist. */
  full: Record<SummaryTable, boolean>;
  links: { full: boolean; rows: Doc<"proposalQueryLinks">[] };
  pages: SummaryPages;
  /** Stored totals are published, so a Job Card's tickets and travellers need no rows. */
  storedTotalsReady: boolean;
  /** How many rows each owner index is followed. */
  walkLimit?: number;
}

interface OwnWalk<Row> {
  /** Every index was read to its end. */
  ended: boolean;
  /** The rows an index led to, or null when the newest page already held them all. */
  reached: Set<string> | null;
  rows: Row[];
}

const idsOf = (rows: Array<{ _id: string }>) => new Set(rows.map((row) => String(row._id)));

const uniqueRows = <Row extends { _id: string }>(rows: Row[]) => [
  ...new Map(rows.map((row) => [String(row._id), row])).values(),
];

const newestFirst = <Row extends { createdAt: number }>(rows: Row[]) =>
  rows.sort((a, b) => b.createdAt - a.createdAt);

function joinWalks<Row extends { _id: string; createdAt: number }>(
  page: Row[],
  walks: Row[][],
  limit = OWN_WALK_LIMIT
): OwnWalk<Row> {
  const walked = walks.flat();
  return {
    ended: walks.every((rows) => rows.length < limit),
    reached: idsOf(walked),
    rows: newestFirst(uniqueRows([...page, ...walked])),
  };
}

/**
 * A row can also be the person's by a route with no index: some names, or being added as a
 * collaborator. One such row on the newest page means older ones may be missing.
 */
function missesRows(walk: OwnWalk<unknown>, visible: Array<{ _id: string }>) {
  const { ended, reached } = walk;
  return reached !== null && !(ended && visible.every((row) => reached.has(String(row._id))));
}

/**
 * The newest queries this person made. Most of them they also sell, so those come from `sales` and
 * only the ones that somebody else sells, or nobody yet, are read here.
 */
async function walkCreatedQueries(
  ctx: QueryCtx,
  authUserId: string,
  known: {
    edge: number | undefined;
    limit: number;
    newer: Doc<"queries">[];
    sales: Doc<"queries">[];
  }
) {
  const queries = () => ctx.db.query("queries");
  if (known.sales.length < known.limit) {
    const madeForOthers = await Promise.all([
      queries()
        .withIndex("by_createdBy_and_salesOwnerId_and_createdAt", (q) =>
          applyCrmCreatedAtIndexRange(q.eq("createdBy", authUserId).eq("salesOwnerId", undefined), {
            createdAtTo: known.edge,
          })
        )
        .take(known.limit),
      queries()
        .withIndex("by_createdBy_and_salesOwnerId_and_createdAt", (q) =>
          q.eq("createdBy", authUserId).gt("salesOwnerId", undefined).lt("salesOwnerId", authUserId)
        )
        .take(known.limit),
      queries()
        .withIndex("by_createdBy_and_salesOwnerId_and_createdAt", (q) =>
          q.eq("createdBy", authUserId).gt("salesOwnerId", authUserId)
        )
        .take(known.limit),
    ]);
    const created = uniqueRows([...known.newer, ...known.sales, ...madeForOthers.flat()]).filter(
      (row) => row.createdBy === authUserId
    );
    if (created.length < known.limit) {
      return created.sort((a, b) => b._creationTime - a._creationTime);
    }
  }
  // Past the limit the reads above may lack some of the newest, so this index gives exactly those.
  return await queries()
    .withIndex("by_createdBy", (q) => q.eq("createdBy", authUserId))
    .order("desc")
    .take(known.limit);
}

/**
 * Older queries name an owner without an id. Names are matched however they were typed, which no index
 * can do, so these are read whoever they name. There are few of them.
 */
async function walkNamedQueries(ctx: QueryCtx, access: PortalAccess, limit: number) {
  const [sales, contracting] = await Promise.all([
    ctx.db
      .query("queries")
      .withIndex("by_salesOwnerId_and_salesOwnerName", (q) =>
        q.eq("salesOwnerId", undefined).gt("salesOwnerName", "")
      )
      .take(limit),
    ctx.db
      .query("queries")
      .withIndex("by_contractingOwnerId_and_contractingOwnerName", (q) =>
        q.eq("contractingOwnerId", undefined).gt("contractingOwnerName", "")
      )
      .take(limit),
  ]);
  return {
    ended: Math.max(sales.length, contracting.length) < limit,
    rows: [
      ...sales.filter((row) => ownsNamedRecord(access, row.salesOwnerName)),
      ...contracting.filter((row) => ownsNamedRecord(access, row.contractingOwnerName)),
    ],
  };
}

async function walkOwnQueries(
  ctx: QueryCtx,
  access: PortalAccess,
  { dateRange, full, pages, walkLimit = OWN_WALK_LIMIT }: SummarySource
): Promise<OwnWalk<Doc<"queries">>> {
  const { authUserId, permissions, staffId } = access;
  // Queries outside the period, or that the person cannot list, still open proposals and Job Cards.
  const opensMore =
    resolvePortalDateRange(dateRange) !== null ||
    (full.jobCards && !permissions.includes(PERMISSIONS.VIEW_QUERIES));
  if (!(full.queries || opensMore)) {
    return { ended: true, reached: null, rows: pages.queries };
  }
  const queries = () => ctx.db.query("queries");
  // The page holds every row newer than its oldest one. Rows of that same moment may be cut off.
  const [oldest] = pages.queries.slice(-1);
  const edge = opensMore ? undefined : oldest?.createdAt;
  const newer = pages.queries.filter((row) => edge !== undefined && row.createdAt > edge);
  /** The newest rows with this person in `field`: those known from the page, then the older ones. */
  const walk = async (
    field: "contractingOwnerId" | "salesOwnerId" | "ticketingOwnerId",
    id: string | null | undefined,
    readOlder: (id: string) => { take: (count: number) => Promise<Doc<"queries">[]> }
  ) => {
    if (!id) {
      return [];
    }
    const known = newer.filter((row) => row[field] === id);
    return [...known, ...(await readOlder(id).take(walkLimit - known.length))];
  };
  const [named, sales, contracting, ticketing] = await Promise.all([
    walkNamedQueries(ctx, access, walkLimit),
    walk("salesOwnerId", authUserId, (id) =>
      queries()
        .withIndex("by_salesOwnerId_and_createdAt", (q) =>
          applyCrmCreatedAtIndexRange(q.eq("salesOwnerId", id), { createdAtTo: edge })
        )
        .order("desc")
    ),
    walk("contractingOwnerId", staffId, (id) =>
      queries()
        .withIndex("by_contractingOwnerId_and_createdAt", (q) =>
          applyCrmCreatedAtIndexRange(q.eq("contractingOwnerId", id), { createdAtTo: edge })
        )
        .order("desc")
    ),
    walk("ticketingOwnerId", staffId, (id) =>
      queries()
        .withIndex("by_ticketingOwnerId_and_createdAt", (q) =>
          applyCrmCreatedAtIndexRange(q.eq("ticketingOwnerId", id), { createdAtTo: edge })
        )
        .order("desc")
    ),
  ]);
  const created = authUserId
    ? await walkCreatedQueries(ctx, authUserId, { edge, limit: walkLimit, newer, sales })
    : [];
  const owned = joinWalks(
    pages.queries,
    [created, sales, contracting, ticketing, named.rows],
    walkLimit
  );
  return { ...owned, ended: owned.ended && named.ended };
}

/** Reads one relation of each query. `ended` is false when a query had more rows than were read. */
async function readPerQuery<Row>(
  queryIds: Id<"queries">[],
  read: (queryId: Id<"queries">) => Promise<Row[]>
) {
  const lists = await mapInBoundedBatches(queryIds, read, SIDE_BY_SIDE);
  return { ended: lists.every((rows) => rows.length < ROWS_PER_QUERY), rows: lists.flat() };
}

async function getUnread<Table extends "jobCards" | "proposals" | "queries" | "travellers">(
  ctx: QueryCtx,
  table: Table,
  ids: Array<Id<Table> | undefined>,
  known: Set<string>
) {
  const unread = new Map(ids.flatMap((id) => (id && !known.has(id) ? [[String(id), id]] : [])));
  const rows = await mapInBoundedBatches(
    [...unread.values()],
    (id) => ctx.db.get(table, id),
    SIDE_BY_SIDE
  );
  return rows.filter((row) => row !== null);
}

async function walkOwnProposals(
  ctx: QueryCtx,
  { authUserId }: PortalAccess,
  { full, links, pages }: SummarySource,
  ownQueryIds: Id<"queries">[]
): Promise<{ links: Doc<"proposalQueryLinks">[]; proposals: OwnWalk<Doc<"proposals">> }> {
  const ownLinks = links.full
    ? await readPerQuery(ownQueryIds, (queryId) =>
        ctx.db
          .query("proposalQueryLinks")
          .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
          .take(ROWS_PER_QUERY)
      )
    : { ended: true, rows: links.rows };
  if (!full.proposals) {
    return {
      links: ownLinks.rows,
      proposals: { ended: ownLinks.ended, reached: null, rows: pages.proposals },
    };
  }
  const own = new Set<string>(ownQueryIds);
  const [created, direct] = await Promise.all([
    authUserId
      ? ctx.db
          .query("proposals")
          .withIndex("by_createdBy", (q) => q.eq("createdBy", authUserId))
          .order("desc")
          .take(OWN_WALK_LIMIT)
      : [],
    readPerQuery(ownQueryIds, (queryId) =>
      ctx.db
        .query("proposals")
        .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
        .take(ROWS_PER_QUERY)
    ),
  ]);
  const walk = joinWalks(pages.proposals, [created, direct.rows]);
  const linkedIds = ownLinks.rows
    .filter((link) => own.has(link.queryId))
    .map((link) => link.proposalId);
  const linked = await getUnread(ctx, "proposals", linkedIds, idsOf(walk.rows));
  return {
    links: ownLinks.rows,
    proposals: {
      ended: created.length < OWN_WALK_LIMIT && direct.ended && ownLinks.ended,
      reached: new Set([...(walk.reached ?? []), ...linkedIds]),
      rows: newestFirst([...walk.rows, ...linked]),
    },
  };
}

/** The Job Cards that name this person as an owner, and those they lead. */
async function walkJobCardOwners(ctx: QueryCtx, access: PortalAccess, limit: number) {
  const { authUserId, staffId } = access;
  const jobCards = () => ctx.db.query("jobCards");
  const [assignments, ...walks] = await Promise.all([
    staffId && hasRole(access, "Tour Manager")
      ? ctx.db
          .query("tourManagerAssignments")
          .withIndex("by_staffId_and_status_and_jobCardId", (q) =>
            q.eq("staffId", staffId).eq("status", "Assigned")
          )
          .take(limit)
      : [],
    authUserId
      ? jobCards()
          .withIndex("by_createdBy", (q) => q.eq("createdBy", authUserId))
          .order("desc")
          .take(limit)
      : [],
    staffId
      ? jobCards()
          .withIndex("by_contractingOwnerId", (q) => q.eq("contractingOwnerId", staffId))
          .order("desc")
          .take(limit)
      : [],
    staffId
      ? jobCards()
          .withIndex("by_operationsOwnerId", (q) => q.eq("operationsOwnerId", staffId))
          .order("desc")
          .take(limit)
      : [],
    staffId
      ? jobCards()
          .withIndex("by_ticketingOwnerId", (q) => q.eq("ticketingOwnerId", staffId))
          .order("desc")
          .take(limit)
      : [],
  ]);
  return { assignments, walks };
}

async function walkOwnJobCards(
  ctx: QueryCtx,
  access: PortalAccess,
  { dateRange, full, pages, walkLimit = OWN_WALK_LIMIT }: SummarySource,
  ownQueryIds: Id<"queries">[],
  owners?: ReturnType<typeof walkJobCardOwners>
): Promise<OwnWalk<Doc<"jobCards">>> {
  // Tickets and visas in a period can belong to a Job Card opened before it.
  if (!(full.jobCards || resolvePortalDateRange(dateRange))) {
    return { ended: true, reached: null, rows: pages.jobCards };
  }
  const { assignments, walks } = await (owners ?? walkJobCardOwners(ctx, access, walkLimit));
  // A query has one Job Card, so only the queries whose Job Card was not met yet are looked up.
  const met = [...pages.jobCards, ...walks.flat()];
  const metQueries = new Set(met.map((job) => String(job.queryId)));
  const own = new Set<string>(ownQueryIds);
  const perQuery = await readPerQuery(
    ownQueryIds.filter((queryId) => !metQueries.has(queryId)),
    (queryId) =>
      ctx.db
        .query("jobCards")
        .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
        .take(ROWS_PER_QUERY)
  );
  const throughQuery = met.filter((job) => own.has(String(job.queryId)));
  const walk = joinWalks(pages.jobCards, [...walks, perQuery.rows], walkLimit);
  const assignedIds = assignments.map((assignment) => assignment.jobCardId);
  const assigned = await getUnread(ctx, "jobCards", assignedIds, idsOf(walk.rows));
  return {
    ended:
      perQuery.ended && [assignments, ...walks].every((rows: unknown[]) => rows.length < walkLimit),
    reached: new Set([
      ...(walk.reached ?? []),
      ...idsOf(throughQuery),
      ...assignedIds.flatMap((id) => (id ? [String(id)] : [])),
    ]),
    rows: newestFirst([...walk.rows, ...assigned]),
  };
}

/** The query behind a Job Card can open it, and for a Cement role it decides the Job Card's type. */
export function readJobCardQueries(
  ctx: QueryCtx,
  access: PortalAccess,
  jobCards: Doc<"jobCards">[],
  knownQueries: Set<string>
) {
  const undecided = jobCards.filter(
    (job) => shouldApplyCementScope(access) || !canSeeJobCardRecord(access, job)
  );
  return getUnread(
    ctx,
    "queries",
    undecided.map((job) => job.queryId),
    knownQueries
  );
}

/** A Cement role sees its own proposal only through a Cement query, which may be a colleague's. */
async function readCementProposalQueries(
  ctx: QueryCtx,
  access: PortalAccess,
  { links }: SummarySource,
  proposals: Doc<"proposals">[],
  knownQueries: Set<string>
) {
  if (!shouldApplyCementScope(access)) {
    return { links: [], queries: [] };
  }
  const own = proposals.filter(
    (proposal) =>
      ownsAuthRecord(access, proposal.createdBy) ||
      ownsNamedRecord(access, proposal.preparedBy) ||
      isCollaborator(access, proposal.collaboratorStaffIds)
  );
  const ownIds = idsOf(own);
  const ownLinks = links.full
    ? (
        await mapInBoundedBatches(own, (proposal) =>
          ctx.db
            .query("proposalQueryLinks")
            .withIndex("by_proposalId", (q) => q.eq("proposalId", proposal._id))
            .take(ROWS_PER_QUERY)
        )
      ).flat()
    : links.rows.filter((link) => ownIds.has(link.proposalId));
  const queryIds = [
    ...ownLinks.map((link) => link.queryId),
    ...own.map((proposal) => proposal.queryId),
  ];
  return { links: ownLinks, queries: await getUnread(ctx, "queries", queryIds, knownQueries) };
}

async function walkPendingVisas(ctx: QueryCtx, { full, pages }: SummarySource) {
  if (!full.visas) {
    return { ended: true, rows: pages.visas };
  }
  const walks = await Promise.all(
    PENDING_VISA_STATUSES.map((status) =>
      ctx.db
        .query("visaRecords")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .take(OWN_WALK_LIMIT)
    )
  );
  const { ended, rows } = joinWalks(pages.visas, walks);
  return { ended, rows };
}

/** The groups a person has on each Job Card of which they do not have the whole. */
export type OwnGroups = ReadonlyMap<string, TravellerGroupScope>;

const NO_GROUP: TravellerGroupScope = { kind: "batches", travelBatchIds: new Set() };

/**
 * A Tour Manager opens only their own group on a Job Card, and the counts and rows of the home follow
 * the same groups. Nobody else pays a read for this.
 */
export async function loadOwnGroups(
  ctx: QueryCtx,
  access: PortalAccess,
  jobCards: Doc<"jobCards">[],
  queries: Doc<"queries">[]
): Promise<OwnGroups> {
  const queryById = new Map(queries.map((query) => [String(query._id), query]));
  const byAssignment = jobCards.filter(
    (job) => jobCardRecordGrant(access, job, queryById.get(String(job.queryId))) === "tourManager"
  );
  const groups = await mapInBoundedBatches(byAssignment, async (job) => {
    // A Job Card with too many assignments throws; one such record must not close the home.
    const scope = await loadTourManagerGroupScope(ctx, access, job).catch(() => NO_GROUP);
    if (scope.kind === "jobCard") {
      return null;
    }
    // A query that was not read yet can still open the whole Job Card.
    const unread = queryById.has(String(job.queryId))
      ? null
      : await loadDecidingQuery(ctx, access, job);
    const isOffice = unread && jobCardRecordGrant(access, job, unread) === "office";
    return isOffice ? null : ([String(job._id), scope] as const);
  });
  return new Map(groups.filter((group) => group !== null));
}

/** What somebody who does not read their own rows leads: their groups, and the page they came from. */
export interface LedTrips {
  /** The trips that were looked at. */
  examined: ReadonlySet<string>;
  groups: OwnGroups;
  /** The newest Job Cards, which the summary reads for everybody. */
  jobCards: Doc<"jobCards">[];
  /**
   * The one word on where tickets, travellers and visas are counted from. True: their rows are read,
   * and no stored total of the department stands in for them. False: neither.
   */
  needsGroupRows: boolean;
  /** Not every assignment was read. */
  short: boolean;
}

/**
 * Heads take stored totals, and some others read company-wide pages. When they are also the tour
 * manager of one group, that has to be known before anything is counted. Their trips are found by
 * assignment, however old. One that names them without a staff id has no index, so it is found among
 * `jobCards` only. Null for everybody who cannot have one group, without a read.
 */
export async function loadLedTrips(
  ctx: QueryCtx,
  access: PortalAccess,
  loadJobCards: () => Promise<Doc<"jobCards">[]>
): Promise<LedTrips | null> {
  const { staffId } = access;
  if (!hasRole(access, "Tour Manager") || canSeeEveryJobCard(access) || readsOwnRows(access)) {
    return null;
  }
  const [jobCards, assignments] = await Promise.all([
    loadJobCards(),
    staffId
      ? ctx.db
          .query("tourManagerAssignments")
          .withIndex("by_staffId_and_status_and_jobCardId", (q) =>
            q.eq("staffId", staffId).eq("status", "Assigned")
          )
          .take(OWN_WALK_LIMIT)
      : [],
  ]);
  const older = await getUnread(
    ctx,
    "jobCards",
    assignments.map((assignment) => assignment.jobCardId),
    idsOf(jobCards)
  );
  const led = [...jobCards, ...older].filter((job) => ownsTourManagerJobCard(access, job));
  const queries = await readJobCardQueries(ctx, access, led, new Set());
  const groups = await loadOwnGroups(ctx, access, led, queries);
  const short = assignments.length >= OWN_WALK_LIMIT;
  return {
    examined: idsOf([...jobCards, ...older]),
    groups,
    jobCards,
    // A group may be among the assignments that were not read.
    needsGroupRows: groups.size > 0 || short,
    short,
  };
}

/**
 * The rows of the pages that hang on a Job Card the person may open, whenever that Job Card was opened:
 * a trip that is older than the page, or than the period, still has rows in it.
 */
export async function loadJobCardTables(ctx: QueryCtx, access: PortalAccess, pages: SummaryPages) {
  const { invoices, tickets, travellers, visas } = pages;
  if (canSeeEveryJobCard(access)) {
    const readable = <Row>(permission: string, rows: Row[]) =>
      access.permissions.includes(permission) ? rows : [];
    return {
      jobCards: pages.jobCards,
      queries: pages.queries,
      rows: {
        invoices: readable(PERMISSIONS.VIEW_FINANCE, invoices),
        tickets: readable(PERMISSIONS.VIEW_TICKETING, tickets),
        travellers: readable(PERMISSIONS.VIEW_TRAVELLERS, travellers),
        visas: readable(PERMISSIONS.VIEW_VISA, visas),
      },
      short: false,
    };
  }
  const wanted = new Set(
    [...invoices, ...tickets, ...travellers, ...visas].map(({ jobCardId }) => jobCardId)
  );
  const known = pages.jobCards.filter(({ _id }) => wanted.has(_id));
  const knownIds = idsOf(known);
  const unread = [...wanted].filter((id) => !knownIds.has(id));
  const older = await getUnread(ctx, "jobCards", unread.slice(0, OWN_WALK_LIMIT), knownIds);
  const jobCards = [...known, ...older];
  const queries = [
    ...pages.queries,
    ...(await readJobCardQueries(ctx, access, jobCards, idsOf(pages.queries))),
  ];
  const scoped = applyPortalRecordScope(access, { ...pages, jobCards, proposals: [], queries });
  return {
    jobCards: scoped.jobCards,
    queries,
    rows: {
      invoices: scoped.invoices,
      tickets: scoped.tickets,
      travellers: scoped.travellers,
      visas: scoped.visas,
    },
    short: unread.length > OWN_WALK_LIMIT,
  };
}

/** The groups the person has on the Job Cards of those tables, for somebody who leads one of a trip. */
export async function loadTableGroups(
  ctx: QueryCtx,
  access: PortalAccess,
  tables: Awaited<ReturnType<typeof loadJobCardTables>>,
  led: LedTrips
): Promise<OwnGroups> {
  const found = await loadOwnGroups(
    ctx,
    access,
    tables.jobCards.filter(({ _id }) => !led.examined.has(_id)),
    tables.queries
  );
  return new Map([...led.groups, ...found]);
}

type GroupRows = Pick<SummaryPages, "tickets" | "travellers" | "visas">;

/** Leaves out what another group has, and rows that name no traveller, as the lists do. */
export async function narrowToOwnGroups<Rows extends GroupRows>(
  ctx: QueryCtx,
  groups: OwnGroups,
  rows: Rows
): Promise<Rows> {
  if (groups.size === 0) {
    return rows;
  }
  const { tickets, travellers, visas } = rows;
  const named = [...tickets, ...visas].filter((row) => groups.has(row.jobCardId));
  const unread = await getUnread(
    ctx,
    "travellers",
    named.map((row) => row.travellerId),
    idsOf(travellers)
  );
  const byId = new Map([...travellers, ...unread].map((row) => [String(row._id), row]));
  const isOwn = (jobCardId: Id<"jobCards">, traveller: Doc<"travellers"> | undefined) => {
    const scope = groups.get(jobCardId);
    return !scope || travellerInGroupScope(scope, traveller ?? {});
  };
  const isOwnRow = (row: { jobCardId: Id<"jobCards">; travellerId?: Id<"travellers"> }) =>
    isOwn(row.jobCardId, byId.get(String(row.travellerId)));
  return {
    ...rows,
    tickets: tickets.filter(isOwnRow),
    travellers: travellers.filter((row) => isOwn(row.jobCardId, row)),
    visas: visas.filter(isOwnRow),
  };
}

/** Stored totals stand in for the rows only when every one of the Job Cards is open to the person. */
async function readJobCardTotals(
  ctx: QueryCtx,
  { dateRange, full, storedTotalsReady }: SummarySource,
  own: { complete: boolean; jobCards: Doc<"jobCards">[]; wholeJobCards: boolean }
) {
  const canUseStored =
    (full.tickets || full.travellers) &&
    storedTotalsReady &&
    own.wholeJobCards &&
    own.complete &&
    own.jobCards.length <= OWN_WALK_LIMIT;
  const scopes = own.jobCards.map((job) => `job:${job._id}`);
  return canUseStored ? await sumMetricScopes(ctx, scopes, dateRange) : null;
}

/** Everything one person's totals count, and which totals may still miss older rows. */
export async function loadOwnSummaryRows(
  ctx: QueryCtx,
  access: PortalAccess,
  source: SummarySource
) {
  const { full, pages } = source;
  const can = (permission: string) => access.permissions.includes(permission);
  const canViewProposals = can(PERMISSIONS.VIEW_PROPOSALS);
  const queries = await walkOwnQueries(ctx, access, source);
  const knownQueries = idsOf(queries.rows);
  const ownQueries = queries.rows.filter((row) => canSeeQueryRecord(access, row));
  const ownQueryIds = ownQueries.slice(0, OWN_WALK_LIMIT).map((row) => row._id);
  const [{ links, proposals }, jobCards, pendingVisas] = await Promise.all([
    canViewProposals
      ? walkOwnProposals(ctx, access, source, ownQueryIds)
      : { links: [], proposals: { ended: true, reached: null, rows: [] } },
    can(PERMISSIONS.VIEW_JOB_CARDS)
      ? walkOwnJobCards(ctx, access, source, ownQueryIds)
      : { ended: true, reached: null, rows: [] },
    walkPendingVisas(ctx, source),
  ]);
  const [cement, jobCardQueries] = await Promise.all([
    readCementProposalQueries(ctx, access, source, proposals.rows, knownQueries),
    readJobCardQueries(ctx, access, jobCards.rows, knownQueries),
  ]);
  const allQueries = newestFirst(
    uniqueRows([...queries.rows, ...cement.queries, ...jobCardQueries])
  );
  const scoped = applyPortalRecordScope(access, {
    ...pages,
    jobCards: jobCards.rows,
    proposalQueryLinks: [...links, ...cement.links],
    proposals: proposals.rows,
    queries: allQueries,
    visas: pendingVisas.rows,
  });
  const queriesMissing = missesRows(queries, scoped.queries);
  const relationsMissing = queriesMissing || ownQueries.length > OWN_WALK_LIMIT;
  const jobCardsMissing =
    jobCards.reached !== null && (relationsMissing || missesRows(jobCards, scoped.jobCards));
  const groups = await loadOwnGroups(ctx, access, scoped.jobCards, allQueries);
  const wholeJobCards = groups.size === 0;
  const jobCardTotals = await readJobCardTotals(ctx, source, {
    complete: !jobCardsMissing,
    jobCards: scoped.jobCards,
    wholeJobCards,
  });
  const newestVisas = idsOf(pages.visas);
  const short = {
    ...full,
    jobCards: full.jobCards && jobCardsMissing,
    proposals:
      canViewProposals &&
      (relationsMissing || !proposals.ended || missesRows(proposals, scoped.proposals)),
    queries: full.queries && queriesMissing,
    tickets: can(PERMISSIONS.VIEW_TICKETING) && !jobCardTotals && (full.tickets || jobCardsMissing),
    travellers:
      can(PERMISSIONS.VIEW_TRAVELLERS) && !jobCardTotals && (full.travellers || jobCardsMissing),
    visas:
      can(PERMISSIONS.VIEW_VISA) &&
      (jobCardsMissing || !pendingVisas.ended || (full.visas && !wholeJobCards)),
  } satisfies Record<SummaryTable, boolean>;
  return {
    groups,
    jobCardTotals,
    scoped: wholeJobCards
      ? scoped
      : { ...scoped, visas: scoped.visas.filter((visa) => newestVisas.has(String(visa._id))) },
    short,
  };
}

/**
 * Every Job Card one person may open, with the groups they have on those they lead only a part of. The
 * same walks as for their home, from the first record on. Null when a walk stopped before its end, and
 * for somebody who reaches Job Cards through a department, which no owner index can find.
 */
export async function loadOwnJobCards(ctx: QueryCtx, access: PortalAccess) {
  if (!readsOwnRows(access)) {
    return null;
  }
  const pages: SummaryPages = {
    approvals: [],
    invoices: [],
    jobCards: [],
    proposals: [],
    queries: [],
    tickets: [],
    travellers: [],
    visas: [],
  };
  const isRead = {
    approvals: false,
    invoices: false,
    jobCards: true,
    proposals: false,
    queries: true,
    tickets: false,
    travellers: false,
    visas: false,
  };
  const source: SummarySource = {
    dateRange: undefined,
    full: isRead,
    links: { full: false, rows: [] },
    pages,
    storedTotalsReady: false,
    walkLimit: JOB_CARD_WALK_LIMIT,
  };
  const owners = walkJobCardOwners(ctx, access, JOB_CARD_WALK_LIMIT);
  const queries = await walkOwnQueries(ctx, access, source);
  const ownQueries = queries.rows.filter((row) => canSeeQueryRecord(access, row));
  const walked = await walkOwnJobCards(
    ctx,
    access,
    source,
    ownQueries.slice(0, JOB_CARD_WALK_LIMIT).map((row) => row._id),
    owners
  );
  const linked = await readJobCardQueries(ctx, access, walked.rows, idsOf(queries.rows));
  const queryById = new Map([...queries.rows, ...linked].map((row) => [String(row._id), row]));
  const jobCards = walked.rows.filter((job) =>
    canSeeJobCardRecord(access, job, queryById.get(String(job.queryId)))
  );
  if (
    !(queries.ended && walked.ended) ||
    ownQueries.length > JOB_CARD_WALK_LIMIT ||
    jobCards.length > JOB_CARD_WALK_LIMIT
  ) {
    return null;
  }
  const ownedQueries = [...queryById.values()];
  return {
    groups: await loadOwnGroups(ctx, access, jobCards, ownedQueries),
    jobCards,
    queries: ownedQueries,
  };
}

type OwnJobCards = NonNullable<Awaited<ReturnType<typeof loadOwnJobCards>>>;

/**
 * The same with the Job Cards no index leads to: those that open to a person because somebody added
 * them, or by a name alone. Every Job Card is looked at in one read, so this is only for a person who
 * is known to have one. Null when there are too many to look at.
 */
export async function withUnindexedJobCards(
  ctx: QueryCtx,
  access: PortalAccess,
  own: OwnJobCards
): Promise<OwnJobCards | null> {
  const rows = await ctx.db
    .query("jobCards")
    .withIndex("by_createdAt")
    .order("desc")
    .take(JOB_CARD_WALK_LIMIT + 1);
  if (rows.length > JOB_CARD_WALK_LIMIT) {
    return null;
  }
  const met = idsOf(own.jobCards);
  const ownQueries = new Map(own.queries.map((query) => [String(query._id), query]));
  const opened = rows.filter(
    (job) =>
      !met.has(job._id) && canSeeJobCardRecord(access, job, ownQueries.get(String(job.queryId)))
  );
  // A Cement role is told by the query whether the Job Card is a Cement one.
  const linked = await readJobCardQueries(ctx, access, opened, new Set(ownQueries.keys()));
  const queries = [...own.queries, ...linked];
  const queryById = new Map(queries.map((query) => [String(query._id), query]));
  const added = opened.filter((job) =>
    canSeeJobCardRecord(access, job, queryById.get(String(job.queryId)))
  );
  const groups = await loadOwnGroups(ctx, access, added, queries);
  return {
    groups: new Map([...own.groups, ...groups]),
    jobCards: [...own.jobCards, ...added],
    queries,
  };
}
