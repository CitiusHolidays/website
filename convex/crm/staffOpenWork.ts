import type { Infer } from "convex/values";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { formatDisplayDate } from "../lib/formatDate";
import { literalUnion } from "../lib/literalValidators";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import { queryRequiresTicketingWork } from "./jobCardNotifications";
import { leaveStepsNaming } from "./leaveApprovers";
import { personNameKey } from "./lib/recordScope";
import { isExternalTourManagerStaff } from "./lib/staffAccess";
import { recordDestinations } from "./notificationPaths";
import { mapInBoundedBatches } from "./paginationPolicy";

/**
 * What a staff member still owns that somebody has to finish. Deleting them waits until this is
 * empty. Only open work counts: a finished, lost, closed or decided record keeps its names for good.
 * docs/PORTAL_ROLES_AND_ACCESS.md, "Deleting a staff member", lists what counts and why.
 */

type Ctx = MutationCtx | QueryCtx;
type Person = Doc<"staffUsers">;
type Duty = "contractingOwnerId" | "operationsOwnerId" | "ticketingOwnerId";

/** Each kind is counted to here; past it the text says "more than". */
const COUNT_LIMIT = 50;
/** How many of a kind are named. */
const NAMED_LIMIT = 3;
/**
 * How many of this person's own rows are read from each list, so that one deletion stays a bounded
 * read. When there are more, the answer is incomplete, and an incomplete answer refuses the deletion.
 */
const OPEN_READ_LIMIT = 200;
const ORDER_READ_LIMIT = 800;
const PLACE_READ_LIMIT = 1000;
/** How many different names with one first letter are looked at in a list. */
const NAME_LIMIT = 200;

const OPEN_JOB_CARD = ["Open", "In Operations", "Ready for Departure", "On Tour"] as const;
const UNDECIDED_QUERY = [
  "Proposal in discussion",
  "Change in destination",
  "Date/Destination Change Required",
] as const;

const OPEN_WORK_KINDS = [
  "salesQueries",
  "contractingQueries",
  "ticketingQueries",
  "salesJobCards",
  "contractingJobCards",
  "operationsJobCards",
  "ticketingJobCards",
  "travelSeries",
  "tourManager",
  "expenses",
  "leaveRequests",
  "reportingManager",
  "leaveHeadApprover",
  "leaveFinalAuthority",
] as const;
type OpenWorkKind = (typeof OPEN_WORK_KINDS)[number];

interface OpenWorkItem {
  href: string;
  label: string;
}

/** What each kind is called for one record and for several, and where it is handed over. */
const WORDS = {
  contractingJobCards: {
    handOver: "Assign another Contracting SPOC on the Job Card.",
    many: "Contracting SPOC of {n} open Job Cards",
    one: "Contracting SPOC of 1 open Job Card",
  },
  contractingQueries: {
    handOver: "Assign another Contracting SPOC on the query.",
    many: "Contracting SPOC of {n} open queries",
    one: "Contracting SPOC of 1 open query",
  },
  expenses: {
    handOver: "Approve or reject them in Expenses. An Admin or Director can decide.",
    many: "{n} expenses wait for their approval",
    one: "1 expense waits for their approval",
  },
  leaveFinalAuthority: {
    handOver:
      "Name another Final Authority for them in the leave matrix and upload it in Settings, on the Leave workbook tab.",
    many: "Final authority for the leave of {n} people",
    one: "Final authority for the leave of 1 person",
  },
  leaveHeadApprover: {
    handOver: "Edit the person in Settings and choose another Leave head approver.",
    many: "Leave head approver of {n} people",
    one: "Leave head approver of 1 person",
  },
  leaveRequests: {
    handOver: "Approve or reject them on the leave page. An Admin or Director can decide.",
    many: "{n} leave requests wait for their approval",
    one: "1 leave request waits for their approval",
  },
  operationsJobCards: {
    handOver: "Assign another Operations SPOC on the Job Card.",
    many: "Operations SPOC of {n} open Job Cards",
    one: "Operations SPOC of 1 open Job Card",
  },
  reportingManager: {
    handOver: "Edit the person in Settings and choose another Reporting manager.",
    many: "Reporting manager of {n} people",
    one: "Reporting manager of 1 person",
  },
  salesJobCards: {
    handOver:
      "The Sales Rep is on the trip's query. Open it, choose Edit query in its ••• menu and pick another.",
    many: "Sales Rep of {n} open Job Cards",
    one: "Sales Rep of 1 open Job Card",
  },
  salesQueries: {
    handOver: "Open the query, choose Edit query in its ••• menu and pick another Sales Rep.",
    many: "Sales Rep of {n} open queries",
    one: "Sales Rep of 1 open query",
  },
  ticketingJobCards: {
    handOver: "Assign another Ticketing SPOC on the Job Card.",
    many: "Ticketing SPOC of {n} open Job Cards",
    one: "Ticketing SPOC of 1 open Job Card",
  },
  ticketingQueries: {
    handOver: "Assign another Ticketing SPOC on the query.",
    many: "Ticketing SPOC of {n} open queries",
    one: "Ticketing SPOC of 1 open query",
  },
  tourManager: {
    handOver: "Open their place on the trip, choose Edit tour manager and pick somebody else.",
    many: "Tour Manager in {n} places on open Job Cards",
    one: "Tour Manager in 1 place on an open Job Card",
  },
  travelSeries: {
    handOver:
      "In the Job Cards list, turn on Travel in Series under Columns, press View series, then Edit, and pick another SPOC.",
    many: "SPOC of {n} open travel series",
    one: "SPOC of 1 open travel series",
  },
} satisfies Record<OpenWorkKind, { handOver: string; many: string; one: string }>;

export const staffOpenWorkResultValidator = v.object({
  /** False when records that may name this person went unread, so open work may be missing here. */
  complete: v.boolean(),
  groups: v.array(
    v.object({
      count: v.number(),
      handOver: v.string(),
      heading: v.string(),
      items: v.array(v.object({ href: v.string(), label: v.string() })),
      kind: literalUnion(OPEN_WORK_KINDS),
      /** There are more than `count`. */
      more: v.boolean(),
    })
  ),
  name: v.string(),
});
export type StaffOpenWork = Infer<typeof staffOpenWorkResultValidator>;

const label = (...parts: (string | undefined)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(", ");
const tripLabel = (code: string, trip: { clientName?: string; destination?: string }) =>
  label(`${code} ${trip.clientName ?? ""}`, trip.destination);
const recordHref = (entityType: string, entityId: string, title = "") =>
  recordDestinations({ entityId, entityType, title })[0]?.href ?? "";
const settingsHref = (person: Person) =>
  `/portal/settings?${new URLSearchParams({ q: person.email })}`;

interface Rows<Row> {
  take: (count: number) => Promise<Row[]>;
}

/** Collects the records of each kind once, however many routes lead to the same one. */
function createCollector() {
  const found = new Map<OpenWorkKind, Map<string, OpenWorkItem>>();
  let complete = true;
  return {
    add(kind: OpenWorkKind, id: string, item: OpenWorkItem) {
      const items = found.get(kind) ?? new Map<string, OpenWorkItem>();
      items.set(id, item);
      found.set(kind, items);
    },
    groups(): StaffOpenWork["groups"] {
      return OPEN_WORK_KINDS.flatMap((kind) => {
        const items = [...(found.get(kind)?.values() ?? [])];
        if (items.length === 0) {
          return [];
        }
        const more = items.length > COUNT_LIMIT;
        const count = Math.min(items.length, COUNT_LIMIT);
        const words = WORDS[kind];
        return [
          {
            count,
            handOver: words.handOver,
            heading:
              count === 1
                ? words.one
                : words.many.replace("{n}", `${more ? "more than " : ""}${count}`),
            items: items.slice(0, NAMED_LIMIT),
            kind,
            more,
          },
        ];
      });
    },
    isComplete: () => complete,
    miss() {
      complete = false;
    },
    /** Reads a list up to its limit, and remembers when there was more. */
    async read<Row>(rows: Rows<Row>, limit: number) {
      const batch = await rows.take(limit + 1);
      complete = complete && batch.length <= limit;
      return batch.slice(0, limit);
    },
  };
}
type Collector = ReturnType<typeof createCollector>;

type OwnerName = string | undefined;

/** One list whose index holds the owners' names in order. */
interface NamedList<Row> {
  /** The first row whose name comes after this one, and before `before` when there is an end. */
  next: (after: OwnerName, before: OwnerName) => Promise<Row | null>;
  /** The rows with exactly this name. */
  of: (name: OwnerName) => Rows<Row>;
  read: (row: Row) => OwnerName;
}

interface NameRange {
  after: OwnerName;
  before: OwnerName;
}
const EVERY_NAME: NameRange[] = [{ after: undefined, before: undefined }];
const LAST_CHARACTER = "\u{10FFFF}";

/**
 * Where the spellings of a name can stand in an index: behind spaces, under its first letter in
 * either case, or behind a character outside ASCII, which `personNameKey` may turn into that letter.
 */
function spellingRanges(key: string): NameRange[] {
  const [first = ""] = key;
  if (first < "!" || first > "~") {
    return EVERY_NAME;
  }
  const letters = [...new Set([first.toUpperCase(), first])].map((letter) => {
    const code = letter.charCodeAt(0);
    return {
      after: String.fromCharCode(code - 1) + LAST_CHARACTER,
      before: String.fromCharCode(code + 1),
    };
  });
  return [{ after: "", before: "!" }, ...letters, { after: "~", before: undefined }];
}

/**
 * The different names in a range of a list that `accepts` keeps. It steps from one name to the next,
 * so a thousand rows with one name cost one read.
 */
async function namesIn<Row>(
  work: Collector,
  list: NamedList<Row>,
  range: NameRange,
  accepts: (name: string) => boolean
) {
  const names: string[] = [];
  const step = async (after: OwnerName, left: number): Promise<void> => {
    const row = await list.next(after, range.before);
    const name = row ? list.read(row) : undefined;
    if (name === undefined) {
      return;
    }
    if (left === 0) {
      work.miss();
      return;
    }
    if (accepts(name)) {
      names.push(name);
    }
    await step(name, left - 1);
  };
  await step(range.after, NAME_LIMIT);
  return names;
}

/** The rows of a list that carry this person's name, however it was typed. */
async function rowsNaming<Row>(
  work: Collector,
  person: Person,
  list: NamedList<Row>,
  limit: number
) {
  const key = personNameKey(person.name);
  const names = await Promise.all(
    spellingRanges(key).map((range) =>
      namesIn(work, list, range, (name) => personNameKey(name) === key)
    )
  );
  const rows = await Promise.all(names.flat().map((name) => work.read(list.of(name), limit)));
  return rows.flat();
}

/** Sales owners are stored by login id, in the forms it had over time, or by staff id. */
async function salesOwnerIds(ctx: Ctx, person: Person) {
  const ids = new Set<string>([person._id]);
  const { authUserId } = person;
  if (authUserId) {
    ids.add(authUserId).add(authUserId.slice(authUserId.lastIndexOf("|") + 1));
    const [older, newer] = await Promise.all([
      ctx.db
        .query("authIdentityLinks")
        .withIndex("by_canonicalAuthUserId", (q) => q.eq("canonicalAuthUserId", authUserId))
        .take(5),
      ctx.db
        .query("authIdentityLinks")
        .withIndex("by_legacyAuthUserId", (q) => q.eq("legacyAuthUserId", authUserId))
        .take(5),
    ]);
    for (const link of [...older, ...newer]) {
      if (link.status === "linked") {
        ids.add(link.legacyAuthUserId).add(link.canonicalAuthUserId);
      }
    }
  }
  return ids;
}

/** An owner without an id is found by name, as `canSeeQueryRecord` and the home do. */
function holds(
  person: Person,
  ids: ReadonlySet<string>,
  owner: { id?: string; name?: string }
): boolean {
  return owner.id ? ids.has(owner.id) : personNameKey(owner.name) === personNameKey(person.name);
}

interface Seller {
  /** The person's own ids on a query. */
  ids: ReadonlySet<string>;
  /** Those of other staff with the same name, whose queries stay theirs. */
  namesakes: ReadonlySet<string>;
  /** The names of all other staff. */
  otherNames: ReadonlySet<string>;
  person: Person;
}

/**
 * A query given to a Sales Rep without a login carries their name and the login of whoever made it
 * (queryCreation.ts), so a name of the staff goes before the id. Any other name is one that the
 * owner had before, and then the id decides.
 */
function sells({ ids, namesakes, otherNames, person }: Seller, query: Doc<"queries">) {
  const { salesOwnerId } = query;
  const name = personNameKey(query.salesOwnerName);
  if (salesOwnerId && ids.has(salesOwnerId)) {
    return name === personNameKey(person.name) || !otherNames.has(name);
  }
  return name === personNameKey(person.name) && !(salesOwnerId && namesakes.has(salesOwnerId));
}

async function sellerOf(ctx: Ctx, person: Person, staffRows: Person[]): Promise<Seller> {
  const others = staffRows.filter((row) => row._id !== person._id);
  const sameName = others.filter((row) => personNameKey(row.name) === personNameKey(person.name));
  const [ids, ...namesakes] = await mapInBoundedBatches([person, ...sameName], (row) =>
    salesOwnerIds(ctx, row)
  );
  return {
    ids,
    namesakes: new Set(namesakes.flatMap((set) => [...set])),
    otherNames: new Set(others.map((row) => personNameKey(row.name)).filter(Boolean)),
    person,
  };
}

const QUERY_OUTCOMES = [...UNDECIDED_QUERY, "Order Confirmed"] as const;

type QueryOutcome = (typeof QUERY_OUTCOMES)[number];
const queryLimit = (status: QueryOutcome) =>
  status === "Order Confirmed" ? ORDER_READ_LIMIT : OPEN_READ_LIMIT;

/** The queries of one login. Most logins sell under one name, but a maker's holds those of others. */
const queriesOfLogin = (
  ctx: Ctx,
  ownerId: string,
  status: QueryOutcome
): NamedList<Doc<"queries">> => ({
  next: (after, before) =>
    ctx.db
      .query("queries")
      .withIndex("by_salesOwnerId_and_salesStatus_and_name", (q) => {
        const rest = q
          .eq("salesOwnerId", ownerId)
          .eq("salesStatus", status)
          .gt("salesOwnerName", after);
        return before === undefined ? rest : rest.lt("salesOwnerName", before);
      })
      .first(),
  of: (name) =>
    ctx.db
      .query("queries")
      .withIndex("by_salesOwnerId_and_salesStatus_and_name", (q) =>
        q.eq("salesOwnerId", ownerId).eq("salesStatus", status).eq("salesOwnerName", name)
      ),
  read: (row) => row.salesOwnerName,
});

/** The queries that name a Sales Rep, whatever login they are stored under. */
async function queriesNamingSeller(ctx: Ctx, person: Person, work: Collector) {
  const key = personNameKey(person.name);
  const bySeller = () => ctx.db.query("queries");
  const list: NamedList<Doc<"queries">> = {
    next: (after, before) =>
      bySeller()
        .withIndex("by_salesOwnerName_and_salesStatus", (q) => {
          const rest = q.gt("salesOwnerName", after);
          return before === undefined ? rest : rest.lt("salesOwnerName", before);
        })
        .first(),
    of: (name) =>
      bySeller().withIndex("by_salesOwnerName_and_salesStatus", (q) =>
        q.eq("salesOwnerName", name)
      ),
    read: (row) => row.salesOwnerName,
  };
  const names = await Promise.all(
    spellingRanges(key).map((range) =>
      namesIn(work, list, range, (name) => personNameKey(name) === key)
    )
  );
  const rows = await Promise.all(
    names.flat().flatMap((name) =>
      QUERY_OUTCOMES.map((status) =>
        work.read(
          bySeller().withIndex("by_salesOwnerName_and_salesStatus", (q) =>
            q.eq("salesOwnerName", name).eq("salesStatus", status)
          ),
          queryLimit(status)
        )
      )
    )
  );
  return rows.flat();
}

/** The queries under the person's own login with a name that is theirs from before, or with none. */
async function queriesUnderOldNames(
  ctx: Ctx,
  { ids, otherNames, person }: Seller,
  work: Collector
) {
  const key = personNameKey(person.name);
  const isOldName = (name: string) => {
    const other = personNameKey(name);
    return other !== key && !otherNames.has(other);
  };
  const readLogin = async (id: string, status: QueryOutcome) => {
    const list = queriesOfLogin(ctx, id, status);
    const names = await namesIn(work, list, { after: undefined, before: undefined }, isOldName);
    const batches = await Promise.all(
      [undefined, ...names].map((name) => work.read(list.of(name), queryLimit(status)))
    );
    return batches.flat();
  };
  const rows = await Promise.all(
    [...ids].flatMap((id) => QUERY_OUTCOMES.map((status) => readLogin(id, status)))
  );
  return rows.flat();
}

function queriesWithoutOwnerId(
  ctx: Ctx,
  duty: "contractingOwnerId" | "ticketingOwnerId",
  status: QueryOutcome
): NamedList<Doc<"queries">> {
  if (duty === "contractingOwnerId") {
    return {
      next: (after, before) =>
        ctx.db
          .query("queries")
          .withIndex("by_contractingOwnerId_and_salesStatus_and_name", (q) => {
            const rest = q
              .eq(duty, undefined)
              .eq("salesStatus", status)
              .gt("contractingOwnerName", after);
            return before === undefined ? rest : rest.lt("contractingOwnerName", before);
          })
          .first(),
      of: (name) =>
        ctx.db
          .query("queries")
          .withIndex("by_contractingOwnerId_and_salesStatus_and_name", (q) =>
            q.eq(duty, undefined).eq("salesStatus", status).eq("contractingOwnerName", name)
          ),
      read: (row) => row.contractingOwnerName,
    };
  }
  return {
    next: (after, before) =>
      ctx.db
        .query("queries")
        .withIndex("by_ticketingOwnerId_and_salesStatus_and_name", (q) => {
          const rest = q
            .eq(duty, undefined)
            .eq("salesStatus", status)
            .gt("ticketingOwnerName", after);
          return before === undefined ? rest : rest.lt("ticketingOwnerName", before);
        })
        .first(),
    of: (name) =>
      ctx.db
        .query("queries")
        .withIndex("by_ticketingOwnerId_and_salesStatus_and_name", (q) =>
          q.eq(duty, undefined).eq("salesStatus", status).eq("ticketingOwnerName", name)
        ),
    read: (row) => row.ticketingOwnerName,
  };
}

/** The person's queries that are not lost: those they sell, and those they have another duty in. */
async function candidateQueries(ctx: Ctx, seller: Seller, work: Collector) {
  const { person } = seller;
  const batches = await Promise.all([
    queriesNamingSeller(ctx, person, work),
    queriesUnderOldNames(ctx, seller, work),
    ...QUERY_OUTCOMES.flatMap((status) => {
      const limit = queryLimit(status);
      return [
        work.read(
          ctx.db
            .query("queries")
            .withIndex("by_contractingOwnerId_and_salesStatus_and_name", (q) =>
              q.eq("contractingOwnerId", person._id).eq("salesStatus", status)
            ),
          limit
        ),
        work.read(
          ctx.db
            .query("queries")
            .withIndex("by_ticketingOwnerId_and_salesStatus_and_name", (q) =>
              q.eq("ticketingOwnerId", person._id).eq("salesStatus", status)
            ),
          limit
        ),
        ...(["contractingOwnerId", "ticketingOwnerId"] as const).map((duty) =>
          rowsNaming(work, person, queriesWithoutOwnerId(ctx, duty, status), limit)
        ),
      ];
    }),
  ]);
  return [...new Map(batches.flat().map((row) => [row._id, row])).values()];
}

/**
 * The Job Cards of a query whose order is decided. Only the Sales Rep's part follows a trip to its
 * end; for the rest of the team it is enough to know that there is one.
 */
async function jobCardsOfOrder(ctx: Ctx, query: Doc<"queries">, isSold: boolean) {
  if (!isSold && query.jobCardPreview) {
    return { exists: true, open: [] };
  }
  const jobs = await ctx.db
    .query("jobCards")
    .withIndex("by_queryId", (q) => q.eq("queryId", query._id))
    .take(5);
  return { exists: jobs.length > 0, open: jobs.filter((job) => job.status !== "Closed") };
}

async function collectQueries(ctx: Ctx, seller: Seller, work: Collector) {
  const { person } = seller;
  const own = new Set<string>([person._id]);
  const candidates = (await candidateQueries(ctx, seller, work)).flatMap((query) => {
    const duties = {
      contractingQueries: holds(person, own, {
        id: query.contractingOwnerId,
        name: query.contractingOwnerName,
      }),
      salesQueries: sells(seller, query),
      ticketingQueries:
        queryRequiresTicketingWork(query) &&
        holds(person, own, { id: query.ticketingOwnerId, name: query.ticketingOwnerName }),
    };
    return Object.values(duties).some(Boolean) ? [{ duties, query }] : [];
  });
  const orders = await mapInBoundedBatches(candidates, async ({ duties, query }) =>
    finalOrderOutcome(query) === "Order Confirmed"
      ? await jobCardsOfOrder(ctx, query, duties.salesQueries)
      : null
  );
  candidates.forEach(({ duties, query }, index) => {
    const order = orders[index];
    if (finalOrderOutcome(query) === "Order Lost") {
      return;
    }
    // Until the Job Card is opened, the order's team is still the query's: the Job Card copies it.
    if (order?.exists) {
      for (const job of duties.salesQueries ? order.open : []) {
        work.add("salesJobCards", job._id, {
          href: recordHref("query", query._id),
          label: tripLabel(job.jobCode, job),
        });
      }
      return;
    }
    const name = tripLabel(query.queryCode, query);
    const assign = recordHref("query", query._id, "Query ready for assignment");
    if (duties.salesQueries) {
      work.add("salesQueries", query._id, { href: recordHref("query", query._id), label: name });
    }
    if (duties.contractingQueries) {
      work.add("contractingQueries", query._id, { href: assign, label: name });
    }
    if (duties.ticketingQueries) {
      work.add("ticketingQueries", query._id, { href: assign, label: name });
    }
  });
}

const DUTIES = {
  contractingOwnerId: {
    form: "Assign contracting owner",
    kind: "contractingJobCards",
    name: "contractingOwnerName",
    team: "Contracting",
  },
  operationsOwnerId: {
    form: "Assign operations owner",
    kind: "operationsJobCards",
    name: "operationsOwnerName",
    team: "Operations",
  },
  ticketingOwnerId: {
    form: "Assign ticketing owner",
    kind: "ticketingJobCards",
    name: "ticketingOwnerName",
    team: "Ticketing",
  },
} as const satisfies Record<Duty, { form: string; kind: OpenWorkKind; name: string; team: string }>;
const DUTY_FIELDS = ["contractingOwnerId", "operationsOwnerId", "ticketingOwnerId"] as const;

type OpenStatus = (typeof OPEN_JOB_CARD)[number];

/** The open rows with this person in one duty, and those whose owner is only a name. */
interface DutyRows<Row> {
  own: Rows<Row>;
  unlinked: NamedList<Row>;
}

function jobCardsOf(
  ctx: Ctx,
  duty: Duty,
  person: Person,
  status: OpenStatus
): DutyRows<Doc<"jobCards">> {
  if (duty === "contractingOwnerId") {
    return {
      own: ctx.db
        .query("jobCards")
        .withIndex("by_contractingOwnerId_and_status_and_name", (q) =>
          q.eq(duty, person._id).eq("status", status)
        ),
      unlinked: {
        next: (after, before) =>
          ctx.db
            .query("jobCards")
            .withIndex("by_contractingOwnerId_and_status_and_name", (q) => {
              const rest = q
                .eq(duty, undefined)
                .eq("status", status)
                .gt("contractingOwnerName", after);
              return before === undefined ? rest : rest.lt("contractingOwnerName", before);
            })
            .first(),
        of: (name) =>
          ctx.db
            .query("jobCards")
            .withIndex("by_contractingOwnerId_and_status_and_name", (q) =>
              q.eq(duty, undefined).eq("status", status).eq("contractingOwnerName", name)
            ),
        read: (row) => row.contractingOwnerName,
      },
    };
  }
  if (duty === "operationsOwnerId") {
    return {
      own: ctx.db
        .query("jobCards")
        .withIndex("by_operationsOwnerId_and_status_and_name", (q) =>
          q.eq(duty, person._id).eq("status", status)
        ),
      unlinked: {
        next: (after, before) =>
          ctx.db
            .query("jobCards")
            .withIndex("by_operationsOwnerId_and_status_and_name", (q) => {
              const rest = q
                .eq(duty, undefined)
                .eq("status", status)
                .gt("operationsOwnerName", after);
              return before === undefined ? rest : rest.lt("operationsOwnerName", before);
            })
            .first(),
        of: (name) =>
          ctx.db
            .query("jobCards")
            .withIndex("by_operationsOwnerId_and_status_and_name", (q) =>
              q.eq(duty, undefined).eq("status", status).eq("operationsOwnerName", name)
            ),
        read: (row) => row.operationsOwnerName,
      },
    };
  }
  return {
    own: ctx.db
      .query("jobCards")
      .withIndex("by_ticketingOwnerId_and_status_and_name", (q) =>
        q.eq(duty, person._id).eq("status", status)
      ),
    unlinked: {
      next: (after, before) =>
        ctx.db
          .query("jobCards")
          .withIndex("by_ticketingOwnerId_and_status_and_name", (q) => {
            const rest = q.eq(duty, undefined).eq("status", status).gt("ticketingOwnerName", after);
            return before === undefined ? rest : rest.lt("ticketingOwnerName", before);
          })
          .first(),
      of: (name) =>
        ctx.db
          .query("jobCards")
          .withIndex("by_ticketingOwnerId_and_status_and_name", (q) =>
            q.eq(duty, undefined).eq("status", status).eq("ticketingOwnerName", name)
          ),
      read: (row) => row.ticketingOwnerName,
    },
  };
}

function seriesOf(
  ctx: Ctx,
  duty: Duty,
  person: Person,
  status: OpenStatus
): DutyRows<Doc<"travelBatches">> {
  if (duty === "contractingOwnerId") {
    return {
      own: ctx.db
        .query("travelBatches")
        .withIndex("by_contractingOwnerId_and_status_and_name", (q) =>
          q.eq(duty, person._id).eq("status", status)
        ),
      unlinked: {
        next: (after, before) =>
          ctx.db
            .query("travelBatches")
            .withIndex("by_contractingOwnerId_and_status_and_name", (q) => {
              const rest = q
                .eq(duty, undefined)
                .eq("status", status)
                .gt("contractingOwnerName", after);
              return before === undefined ? rest : rest.lt("contractingOwnerName", before);
            })
            .first(),
        of: (name) =>
          ctx.db
            .query("travelBatches")
            .withIndex("by_contractingOwnerId_and_status_and_name", (q) =>
              q.eq(duty, undefined).eq("status", status).eq("contractingOwnerName", name)
            ),
        read: (row) => row.contractingOwnerName,
      },
    };
  }
  if (duty === "operationsOwnerId") {
    return {
      own: ctx.db
        .query("travelBatches")
        .withIndex("by_operationsOwnerId_and_status_and_name", (q) =>
          q.eq(duty, person._id).eq("status", status)
        ),
      unlinked: {
        next: (after, before) =>
          ctx.db
            .query("travelBatches")
            .withIndex("by_operationsOwnerId_and_status_and_name", (q) => {
              const rest = q
                .eq(duty, undefined)
                .eq("status", status)
                .gt("operationsOwnerName", after);
              return before === undefined ? rest : rest.lt("operationsOwnerName", before);
            })
            .first(),
        of: (name) =>
          ctx.db
            .query("travelBatches")
            .withIndex("by_operationsOwnerId_and_status_and_name", (q) =>
              q.eq(duty, undefined).eq("status", status).eq("operationsOwnerName", name)
            ),
        read: (row) => row.operationsOwnerName,
      },
    };
  }
  return {
    own: ctx.db
      .query("travelBatches")
      .withIndex("by_ticketingOwnerId_and_status_and_name", (q) =>
        q.eq(duty, person._id).eq("status", status)
      ),
    unlinked: {
      next: (after, before) =>
        ctx.db
          .query("travelBatches")
          .withIndex("by_ticketingOwnerId_and_status_and_name", (q) => {
            const rest = q.eq(duty, undefined).eq("status", status).gt("ticketingOwnerName", after);
            return before === undefined ? rest : rest.lt("ticketingOwnerName", before);
          })
          .first(),
      of: (name) =>
        ctx.db
          .query("travelBatches")
          .withIndex("by_ticketingOwnerId_and_status_and_name", (q) =>
            q.eq(duty, undefined).eq("status", status).eq("ticketingOwnerName", name)
          ),
      read: (row) => row.ticketingOwnerName,
    },
  };
}

/** This person's open rows in every duty, each once. */
async function openRows<Row extends { _id: string }>(
  work: Collector,
  person: Person,
  rowsOf: (duty: Duty, status: OpenStatus) => DutyRows<Row>
) {
  const batches = await Promise.all(
    DUTY_FIELDS.flatMap((duty) =>
      OPEN_JOB_CARD.flatMap((status) => {
        const { own, unlinked } = rowsOf(duty, status);
        return [
          work.read(own, OPEN_READ_LIMIT),
          rowsNaming(work, person, unlinked, OPEN_READ_LIMIT),
        ];
      })
    )
  );
  return [...new Map(batches.flat().map((row) => [row._id, row])).values()];
}

function dutiesOf(person: Person, row: Doc<"jobCards"> | Doc<"travelBatches">) {
  const own = new Set<string>([person._id]);
  return DUTY_FIELDS.filter((duty) =>
    holds(person, own, { id: row[duty], name: row[DUTIES[duty].name] })
  );
}

async function collectJobCards(ctx: Ctx, person: Person, work: Collector) {
  const jobs = await openRows(work, person, (duty, status) =>
    jobCardsOf(ctx, duty, person, status)
  );
  for (const job of jobs) {
    for (const duty of dutiesOf(person, job)) {
      if (duty !== "ticketingOwnerId" || needsTicketing(job)) {
        work.add(DUTIES[duty].kind, job._id, {
          href: recordHref("jobCard", job._id, DUTIES[duty].form),
          label: tripLabel(job.jobCode, job),
        });
      }
    }
  }
}

function needsTicketing(job: Doc<"jobCards">) {
  return job.ticketingRequired ?? queryRequiresTicketingWork(job);
}

/** Reads a Job Card once, and answers it only while it is open. */
function openJobCardReader(ctx: Ctx) {
  const read = new Map<Id<"jobCards">, Promise<Doc<"jobCards"> | null>>();
  return async (id: Id<"jobCards">) => {
    const pending = read.get(id) ?? ctx.db.get("jobCards", id);
    read.set(id, pending);
    const job = await pending;
    return job?.status === "Closed" ? null : job;
  };
}

async function collectSeries(ctx: Ctx, person: Person, work: Collector) {
  const rows = await openRows(work, person, (duty, status) => seriesOf(ctx, duty, person, status));
  const openJob = openJobCardReader(ctx);
  const own = rows.filter((row) => dutiesOf(person, row).length > 0);
  await mapInBoundedBatches(own, async (series) => {
    const job = await openJob(series.jobCardId);
    if (!job) {
      return;
    }
    const teams = dutiesOf(person, series)
      .filter((duty) => duty !== "ticketingOwnerId" || needsTicketing(job))
      .map((duty) => DUTIES[duty].team);
    if (teams.length > 0) {
      work.add("travelSeries", series._id, {
        href: `/portal/job-cards?${new URLSearchParams({ q: job.jobCode })}`,
        label: `${series.batchReference} ${job.clientName} (${teams.join(", ")})`,
      });
    }
  });
}

async function collectTourManagerPlaces(ctx: Ctx, person: Person, work: Collector) {
  const unlinked: NamedList<Doc<"tourManagerAssignments">> = {
    next: (after, before) =>
      ctx.db
        .query("tourManagerAssignments")
        .withIndex("by_staffId_and_status_and_name", (q) => {
          const rest = q
            .eq("staffId", undefined)
            .eq("status", "Assigned")
            .gt("name", after ?? "");
          return before === undefined ? rest : rest.lt("name", before);
        })
        .first(),
    of: (name) =>
      ctx.db.query("tourManagerAssignments").withIndex("by_staffId_and_status_and_name", (q) =>
        q
          .eq("staffId", undefined)
          .eq("status", "Assigned")
          .eq("name", name ?? "")
      ),
    read: (row) => row.name,
  };
  const [own, sameName] = await Promise.all([
    work.read(
      ctx.db
        .query("tourManagerAssignments")
        .withIndex("by_staffId_and_status_and_name", (q) =>
          q.eq("staffId", person._id).eq("status", "Assigned")
        ),
      PLACE_READ_LIMIT
    ),
    // Only the Tour Manager role reaches a trip by name (ownsTourManagerJobCard).
    person.roles.includes("Tour Manager")
      ? rowsNaming(work, person, unlinked, PLACE_READ_LIMIT)
      : [],
  ]);
  const named = sameName.filter((place) => !place.externalProfileId);
  const openJob = openJobCardReader(ctx);
  await mapInBoundedBatches([...own, ...named], async (place) => {
    const job = place.jobCardId ? await openJob(place.jobCardId) : null;
    if (job) {
      work.add("tourManager", place._id, {
        href: `/portal/tour-managers?${new URLSearchParams({ id: place._id, open: "tourManager" })}`,
        label: tripLabel(job.jobCode, job),
      });
    }
  });
}

async function collectExpenses(ctx: Ctx, person: Person, work: Collector) {
  const waiting = await Promise.all(
    (["Pending", undefined] as const).map((status) =>
      ctx.db
        .query("expenseEntries")
        .withIndex("by_managerApproverStaffId_and_managerReviewStatus", (q) =>
          q.eq("managerApproverStaffId", person._id).eq("managerReviewStatus", status)
        )
        .filter((q) =>
          q.and(
            q.neq(q.field("submittedForApprovalAt"), undefined),
            q.eq(q.field("approvalStatus"), "Pending")
          )
        )
        .take(COUNT_LIMIT + 1)
    )
  );
  for (const expense of waiting.flat()) {
    work.add("expenses", expense._id, {
      href: recordHref("expense", expense._id),
      label: label(
        expense.category,
        expense.tourManagerName,
        expense.expenseDate && formatDisplayDate(expense.expenseDate)
      ),
    });
  }
}

/** A request keeps the approvers it was sent to, so a new approver for the person does not move it. */
async function collectLeaveRequests(
  ctx: Ctx,
  person: Person,
  staffById: ReadonlyMap<Id<"staffUsers">, Person>,
  work: Collector
) {
  const pending = await Promise.all([
    work.read(
      ctx.db
        .query("staffLeaveRecords")
        .withIndex("by_headApproverStaffId_and_status", (q) =>
          q.eq("headApproverStaffId", person._id).eq("status", "Pending")
        ),
      OPEN_READ_LIMIT
    ),
    work.read(
      ctx.db
        .query("staffLeaveRecords")
        .withIndex("by_finalAuthorityStaffId_and_status", (q) =>
          q.eq("finalAuthorityStaffId", person._id).eq("status", "Pending")
        ),
      OPEN_READ_LIMIT
    ),
  ]);
  for (const leave of pending.flat()) {
    const requester = staffById.get(leave.staffId);
    const waitsForHead =
      leave.headApproverStaffId === person._id &&
      (leave.headReviewStatus ?? "Pending") === "Pending";
    const waitsForFinal =
      leave.finalAuthorityStaffId === person._id &&
      (leave.finalReviewStatus ?? "Pending") === "Pending";
    // Their own request goes with them, and one whose person is gone is on no page any more.
    if (requester && requester._id !== person._id && (waitsForHead || waitsForFinal)) {
      work.add("leaveRequests", leave._id, {
        href: recordHref("leave", leave._id),
        label: `${requester.name}, ${formatDisplayDate(leave.startDate)} to ${formatDisplayDate(leave.endDate)}`,
      });
    }
  }
}

function collectPeople(person: Person, staffRows: Person[], work: Collector) {
  for (const member of staffRows) {
    if (member._id === person._id || !member.active || isExternalTourManagerStaff(member)) {
      continue;
    }
    const item = { href: settingsHref(member), label: member.name };
    if (member.reportingManagerStaffId === person._id) {
      work.add("reportingManager", member._id, item);
    }
    const steps = leaveStepsNaming(member, person._id, staffRows);
    if (steps.head) {
      work.add("leaveHeadApprover", member._id, item);
    }
    if (steps.final) {
      work.add("leaveFinalAuthority", member._id, {
        ...item,
        href: "/portal/settings?tab=workbook",
      });
    }
  }
}

/** Everything open that this person owns. The caller must be allowed to delete staff. */
export async function readStaffOpenWork(ctx: Ctx, person: Person): Promise<StaffOpenWork> {
  const work = createCollector();
  // The staff list is read whole wherever leave approvers are worked out (leaveApprovers.ts).
  const staffRows = await ctx.db.query("staffUsers").collect();
  const seller = await sellerOf(ctx, person, staffRows);
  const staffById = new Map(staffRows.map((row) => [row._id, row]));
  await Promise.all([
    collectQueries(ctx, seller, work),
    collectJobCards(ctx, person, work),
    collectSeries(ctx, person, work),
    collectTourManagerPlaces(ctx, person, work),
    collectExpenses(ctx, person, work),
    collectLeaveRequests(ctx, person, staffById, work),
  ]);
  collectPeople(person, staffRows, work);
  return { complete: work.isComplete(), groups: work.groups(), name: person.name };
}

/** Nothing open was found, and nothing went unseen. */
export function mayBeDeleted({ complete, groups }: StaffOpenWork) {
  return complete && groups.length === 0;
}

/** The refusal. The first line stands on its own; each further line is one kind of work. */
export function openWorkRefusal({ complete, groups, name }: StaffOpenWork) {
  const unseen = `Not every record that may name ${name} could be looked at, so open work may be missing here.`;
  if (groups.length === 0) {
    return `${name} was not deleted. ${unseen} Switch them off in Edit staff instead.`;
  }
  return [
    `${name} was not deleted, because they still have open work. Hand it over first.`,
    ...groups.map(({ count, handOver, heading, items, more }) => {
      const others = count - items.length;
      const rest = more || others > 0 ? ` and ${more ? "more" : `${others} more`}` : "";
      return `${heading}: ${items.map((item) => item.label).join("; ")}${rest}. ${handOver}`;
    }),
    ...(complete ? [] : [unseen]),
  ].join("\n");
}
