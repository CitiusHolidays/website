import { fromAny } from "@total-typescript/shoehorn";
import { getDocumentSize } from "convex/values";
import { convexTest } from "convex-test";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import schema from "../schema";
import { modules } from "../test.setup";
import { METRIC_VERSION } from "./metricAggregates";
import { mapInBoundedBatches } from "./paginationPolicy";

// Synthetic data only.
const ISSUER = "https://dashboard-rows.test";
const HOUR = 3_600_000;
export const TODAY = "2026-12-21";
export const NOW = Date.parse(`${TODAY}T06:00:00Z`);

type Role = Doc<"staffUsers">["roles"][number];

type Found = { _id: string } | { _id: string }[] | null;
interface Step {
  [method: PropertyKey]: (...args: unknown[]) => Promise<Found>;
}

export interface Reads {
  bytes: number;
  rows: Partial<Record<TableNames, number>>;
}

const COUNTED = new Set<PropertyKey>(["collect", "first", "take", "unique"]);

/** The same database, with every row it hands out counted by table, as Convex counts rows read. */
export function countReads(ctx: QueryCtx) {
  const reads: Reads = { bytes: 0, rows: {} };
  const count = <Result extends Found>(table: TableNames, result: Result): Result => {
    for (const row of [result].flat()) {
      if (row) {
        reads.rows[table] = (reads.rows[table] ?? 0) + 1;
        reads.bytes += getDocumentSize(fromAny(row));
      }
    }
    return result;
  };
  /** Each step of a read gives the next one; the last step gives the rows. */
  const counted = (step: Step, table: TableNames): Step =>
    new Proxy(step, {
      get:
        (_, key) =>
        (...args: unknown[]) => {
          const next = step[key](...args);
          return COUNTED.has(key)
            ? next.then((rows) => count(table, rows))
            : counted(fromAny(next), table);
        },
    });
  const db = {
    get: async (table: TableNames, id: Id<TableNames>) => count(table, await ctx.db.get(table, id)),
    normalizeId: (table: TableNames, id: string) => ctx.db.normalizeId(table, id),
    query: (table: TableNames) => counted(fromAny(ctx.db.query(table)), table),
  };
  return { ctx: fromAny<QueryCtx, unknown>({ ...ctx, db }), reads };
}

/** A small repeatable source of chance, so that one seed always gives the same company. */
function chance(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  return {
    odds: (share: number) => next() < share,
    pick: <Value>(values: readonly Value[]): Value => values[Math.floor(next() * values.length)],
  };
}

const PEOPLE = {
  cement: ["Cement Rao", ["Sales Cement"]],
  colleague: ["Zubin Shah", ["Sales"]],
  contracting: ["Asha Costing", ["Contracting"]],
  sales: ["Meera Sales", ["Sales"]],
  ticketing: ["Tara Tickets", ["Ticketing"]],
  tourManager: ["Omar Tours", ["Tour Manager"]],
} as const satisfies Record<string, readonly [string, readonly Role[]]>;

export type PersonKey = keyof typeof PEOPLE;

export interface CompanySize {
  jobCards: number;
  proposals: number;
  queries: number;
  /** The share of queries that `sales` sells. */
  salesShare: number;
  seed: number;
  totalsPublished: boolean;
}

type Chance = ReturnType<typeof chance>;
type StaffIds = Record<PersonKey, Id<"staffUsers">>;

const login = (key: PersonKey) => `${ISSUER}|auth-${key}`;

/** Rows come nine hours apart, four at a time, and the last ones are from today. */
const moment = (index: number, total: number) =>
  NOW - Math.floor((total - index + 1) / 4) * 9 * HOUR;

/** Adds rows one after another, so that the same seed always stores them in the same order. */
const addInOrder = <Row>(total: number, add: (at: number, index: number) => Promise<Row>) =>
  mapInBoundedBatches(
    Array.from({ length: total }, (_, index) => index),
    (index) => add(moment(index, total), index),
    1
  );

async function addStaff(ctx: MutationCtx) {
  // SAFETY: the keys of a closed literal object are exactly its people.
  const keys = Object.keys(PEOPLE) as PersonKey[];
  const added = await addInOrder(keys.length, async (_, index) => {
    const key = keys[index];
    const [name, roles] = PEOPLE[key];
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: login(key),
      createdAt: 1000,
      legacyAuthUserId: `auth-${key}`,
      status: "linked",
      updatedAt: 1000,
    });
    const id = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `auth-${key}`,
      createdAt: 1000,
      email: `${key}@example.invalid`,
      emailNormalized: `${key}@example.invalid`,
      name,
      roles: [...roles],
      updatedAt: 1000,
    });
    return [key, id] as const;
  });
  return fromAny<StaffIds, unknown>(Object.fromEntries(added));
}

function addQuery(
  ctx: MutationCtx,
  { odds, pick }: Chance,
  staff: StaffIds,
  { at, index, size }: { at: number; index: number; size: CompanySize }
) {
  const seller = odds(size.salesShare)
    ? "sales"
    : pick(["cement", "colleague", "colleague", undefined] as const);
  const maker = odds(0.75) ? (seller ?? "sales") : pick(["sales", "colleague"] as const);
  const won = odds(0.25);
  return ctx.db.insert("queries", {
    budgetAmount: 1000 + index,
    clientName: `Client ${index}`,
    contractingOwnerId: odds(0.3) ? staff.contracting : undefined,
    contractingOwnerName: odds(0.004) ? "asha  costing" : undefined,
    contractingStatus: won
      ? "Order Confirmed"
      : pick(["Query Received", "Proposal in progress", "Proposal sent"] as const),
    createdAt: at,
    createdBy: login(maker),
    paxCount: 2,
    queryCode: `Q-${index}`,
    queryType: seller === "cement" || odds(0.1) ? "Cement" : pick(["MICE", "FIT"] as const),
    salesOwnerId: seller && login(seller),
    salesOwnerName: size.seed % 3 === 0 && odds(0.004) ? "meera sales" : undefined,
    salesStatus: won ? "Order Confirmed" : pick(["Proposal in discussion", "Order Lost"] as const),
    ticketingOwnerId: odds(0.2) ? staff.ticketing : undefined,
    travelType: "Domestic Travel",
    updatedAt: at,
  });
}

async function addJobCard(
  ctx: MutationCtx,
  { odds, pick }: Chance,
  staff: StaffIds,
  { at, index, queryIds }: { at: number; index: number; queryIds: Id<"queries">[] }
) {
  const shared = { createdAt: at, createdBy: login("colleague"), updatedAt: at };
  const led = odds(0.1);
  const jobCardId = await ctx.db.insert("jobCards", {
    ...shared,
    assignedTourManagerStaffIds: led ? [staff.tourManager] : undefined,
    clientName: `Client ${index}`,
    collaboratorStaffIds: odds(0.01) ? [staff.contracting] : undefined,
    confirmedPax: 2,
    jobCode: `JC-${index}`,
    queryId: odds(0.8) ? pick(queryIds) : undefined,
    status: pick(["Open", "Closed"] as const),
    ticketingOwnerId: odds(0.1) ? staff.ticketing : undefined,
    travelStartDate: pick(["2026-11-05", "2026-12-28", "2027-01-15", undefined]),
  });
  if (led) {
    await ctx.db.insert("tourManagerAssignments", {
      ...shared,
      callingStatus: "Pending",
      jobCardId,
      name: "Omar Tours",
      staffId: staff.tourManager,
      status: "Assigned",
    });
  }
  await ctx.db.insert("tickets", {
    ...shared,
    jobCardId,
    paymentType: "Company Paid",
    ticketStatus: pick(["Pending Issue", "Issued", "Refund Pending"] as const),
  });
  return jobCardId;
}

async function addProposal(
  ctx: MutationCtx,
  { odds, pick }: Chance,
  staff: StaffIds,
  { at, index, queryIds }: { at: number; index: number; queryIds: Id<"queries">[] }
) {
  const proposalId = await ctx.db.insert("proposals", {
    clientName: `Client ${index}`,
    collaboratorStaffIds: odds(0.01) ? [staff.sales] : undefined,
    createdAt: at,
    createdBy: login(pick(["colleague", "contracting", "sales"] as const)),
    preparedBy: "Someone",
    proposalCode: `P-${index}`,
    status: pick(["Draft", "Sent"] as const),
    updatedAt: at,
  });
  await ctx.db.insert("proposalQueryLinks", {
    createdAt: at,
    createdBy: login("colleague"),
    proposalId,
    queryId: pick(queryIds),
  });
}

/** Three months and 62 days of totals for the company, and one month for each Job Card. */
async function addStoredTotals(ctx: MutationCtx, jobCardIds: Id<"jobCards">[]) {
  const bucket = (scope: string, periodType: "day" | "month", periodKey: string) =>
    ctx.db.insert("crmMetricBuckets", {
      periodKey,
      periodType,
      scope,
      updatedAt: NOW,
      values: { "queries.active": 1, "tickets.pending": 1, "travellers.total": 2 },
    });
  const days = Array.from({ length: 62 }, (_, day) =>
    new Date(NOW - day * 24 * HOUR).toISOString().slice(0, 10)
  );
  await Promise.all([
    ...["all", "cement"].flatMap((scope) => [
      ...["2026-10", "2026-11", "2026-12"].map((month) => bucket(scope, "month", month)),
      ...days.map((day) => bucket(scope, "day", day)),
    ]),
    ...jobCardIds.map((jobCardId) => bucket(`job:${jobCardId}`, "month", "2026-12")),
  ]);
}

/**
 * One company with work of six people in it. Four rows share each moment, and the page of 240 cuts
 * its oldest moment in two.
 */
export async function buildCompany(size: CompanySize) {
  const t = convexTest({ modules, schema });
  const luck = chance(size.seed);
  await t.run(async (ctx) => {
    const staff = await addStaff(ctx);
    const queryIds = await addInOrder(size.queries, (at, index) =>
      addQuery(ctx, luck, staff, { at, index, size })
    );
    const jobCardIds = await addInOrder(size.jobCards, (at, index) =>
      addJobCard(ctx, luck, staff, { at, index, queryIds })
    );
    await addInOrder(size.proposals, (at, index) =>
      addProposal(ctx, luck, staff, { at, index, queryIds })
    );
    await addStoredTotals(ctx, jobCardIds);
    if (size.totalsPublished) {
      await ctx.db.insert("crmMetricPublications", {
        generation: 1,
        key: "global",
        metricVersion: METRIC_VERSION,
        publishedAt: NOW,
      });
    }
  });
  const as = (key: PersonKey) =>
    t.withIdentity({
      email: `${key}@example.invalid`,
      issuer: ISSUER,
      subject: `auth-${key}`,
      tokenIdentifier: login(key),
    });
  return { as, login, t };
}
