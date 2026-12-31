import { type Infer, v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { PAYMENT_CASE_REASONS } from "../lib/bookingPaymentHold";
import { lookAt, type Problem, type Source } from "./paymentReviewProblems";

/**
 * Reads everything that can hold a problem, a page at a time (docs/PAYMENT_REVIEW.md): what is
 * newer than the job has reached, and then where the job found something. So a problem is found
 * whether or not the job has run, and good payments the job has seen are not read again.
 */

type Ctx = MutationCtx | QueryCtx;

/** The switch. While it is off the page shows nothing, and the job neither runs nor notes anything. */
export const PAYMENT_REVIEW_CONTROL = "payments.payment_review";

/** The last record read of a list, by its own time and then by when it was made. */
export interface Place {
  at: number;
  created: number;
}
const START: Place = { at: -1, created: -1 };

interface Range {
  after: Place;
  limit: number;
  until: number;
}
type Item = Place & { source: Source };

/** Records of the same time first, then later ones, so a page can end between two of the same time. */
async function inOrder<Row>(
  { after, limit }: Range,
  sameTime: (limit: number) => Promise<Row[]>,
  later: (limit: number) => Promise<Row[]>
) {
  const same = after.at < 0 ? [] : await sameTime(limit);
  return same.length < limit ? [...same, ...(await later(limit - same.length))] : same;
}

async function bookingEvents(ctx: Ctx, outcome: string, range: Range): Promise<Item[]> {
  const { after, until } = range;
  const events = () => ctx.db.query("bookingPaymentEvents");
  const rows = await inOrder(
    range,
    (limit) =>
      events()
        .withIndex("by_outcome_and_createdAt", (q) =>
          q.eq("outcome", outcome).eq("createdAt", after.at).gt("_creationTime", after.created)
        )
        .take(limit),
    (limit) =>
      events()
        .withIndex("by_outcome_and_createdAt", (q) =>
          q.eq("outcome", outcome).gt("createdAt", after.at).lte("createdAt", until)
        )
        .take(limit)
  );
  return rows.map(({ _creationTime, bookingId, createdAt }) => ({
    at: createdAt,
    created: _creationTime,
    source: `booking:${bookingId ?? ""}`,
  }));
}

async function notices(ctx: Ctx, kind: "link_order" | "payment", range: Range): Promise<Item[]> {
  const { after, until } = range;
  const facts = () => ctx.db.query("paymentLinkFacts");
  const rows = await inOrder(
    range,
    (limit) =>
      facts()
        .withIndex("by_kind_and_createdAt", (q) =>
          q.eq("kind", kind).eq("createdAt", after.at).gt("_creationTime", after.created)
        )
        .take(limit),
    (limit) =>
      facts()
        .withIndex("by_kind_and_createdAt", (q) =>
          q.eq("kind", kind).gt("createdAt", after.at).lte("createdAt", until)
        )
        .take(limit)
  );
  return rows.map(({ _creationTime, _id, createdAt }) => ({
    at: createdAt,
    created: _creationTime,
    source: `payment:${_id}`,
  }));
}

async function paidLinks(
  ctx: Ctx,
  status: "paid" | "part_refunded",
  range: Range
): Promise<Item[]> {
  const { after, until } = range;
  const links = () => ctx.db.query("paymentLinks");
  const rows = await inOrder(
    range,
    (limit) =>
      links()
        .withIndex("by_status_and_updatedAt", (q) =>
          q.eq("status", status).eq("updatedAt", after.at).gt("_creationTime", after.created)
        )
        .take(limit),
    (limit) =>
      links()
        .withIndex("by_status_and_updatedAt", (q) =>
          q.eq("status", status).gt("updatedAt", after.at).lte("updatedAt", until)
        )
        .take(limit)
  );
  return rows.map(({ _creationTime, _id, updatedAt }) => ({
    at: updatedAt,
    created: _creationTime,
    source: `link:${_id}`,
  }));
}

async function endedLinks(ctx: Ctx, status: "active" | "creating", range: Range): Promise<Item[]> {
  const { after, until } = range;
  const links = () => ctx.db.query("paymentLinks");
  const rows = await inOrder(
    range,
    (limit) =>
      links()
        .withIndex("by_status_and_expiresAt", (q) =>
          q.eq("status", status).eq("expiresAt", after.at).gt("_creationTime", after.created)
        )
        .take(limit),
    (limit) =>
      links()
        .withIndex("by_status_and_expiresAt", (q) =>
          q.eq("status", status).gt("expiresAt", after.at).lte("expiresAt", until)
        )
        .take(limit)
  );
  return rows.map(({ _creationTime, _id, expiresAt }) => ({
    at: expiresAt,
    created: _creationTime,
    source: `link:${_id}`,
  }));
}

/** By amount, since these are few and every one of them is on the page. */
async function unappliedRefunds(ctx: Ctx, range: Range): Promise<Item[]> {
  const { after } = range;
  const links = () => ctx.db.query("paymentLinks");
  const rows = await inOrder(
    range,
    (limit) =>
      links()
        .withIndex("by_unappliedRefundMinor", (q) =>
          q.eq("unappliedRefundMinor", after.at).gt("_creationTime", after.created)
        )
        .take(limit),
    (limit) =>
      links()
        .withIndex("by_unappliedRefundMinor", (q) =>
          q.gt("unappliedRefundMinor", Math.max(0, after.at))
        )
        .take(limit)
  );
  return rows.map(({ _creationTime, _id, unappliedRefundMinor = 0 }) => ({
    at: unappliedRefundMinor,
    created: _creationTime,
    source: `link:${_id}`,
  }));
}

async function changedInvoices(ctx: Ctx, range: Range): Promise<Item[]> {
  const { after, until } = range;
  const invoices = () => ctx.db.query("invoices");
  const rows = await inOrder(
    range,
    (limit) =>
      invoices()
        .withIndex("by_updatedAt", (q) =>
          q.eq("updatedAt", after.at).gt("_creationTime", after.created)
        )
        .take(limit),
    (limit) =>
      invoices()
        .withIndex("by_updatedAt", (q) => q.gt("updatedAt", after.at).lte("updatedAt", until))
        .take(limit)
  );
  return rows.map(({ _creationTime, _id, updatedAt }) => ({
    at: updatedAt,
    created: _creationTime,
    source: `invoice:${_id}`,
  }));
}

async function finds(ctx: Ctx, { after, limit }: Range): Promise<Item[]> {
  const rows = await ctx.db
    .query("paymentReviewFinds")
    .withIndex("by_creation_time", (q) => q.gt("_creationTime", after.created))
    .take(limit);
  return rows.map(({ _creationTime, source }) => ({
    at: 0,
    created: _creationTime,
    // SAFETY: only the job writes finds, from the sources of the lists above.
    source: source as Source,
  }));
}

interface List {
  /** Only what is past the present time belongs to it. */
  endsNow?: boolean;
  name: string;
  read: (ctx: Ctx, range: Range) => Promise<Item[]>;
}

/**
 * What the job works through, each in the order of time. Whatever can make a problem writes one of
 * these times: a new notice, a link whose money changed, an invoice that was edited.
 */
export const JOB_LISTS: readonly List[] = [
  ...PAYMENT_CASE_REASONS.map((outcome) => ({
    name: `booking_${outcome}`,
    read: (ctx: Ctx, range: Range) => bookingEvents(ctx, outcome, range),
  })),
  ...(["payment", "link_order"] as const).map((kind) => ({
    name: `notice_${kind}`,
    read: (ctx: Ctx, range: Range) => notices(ctx, kind, range),
  })),
  ...(["paid", "part_refunded"] as const).map((status) => ({
    name: `link_${status}`,
    read: (ctx: Ctx, range: Range) => paidLinks(ctx, status, range),
  })),
  { name: "invoice", read: changedInvoices },
];

/**
 * What the page reads. The first three hold only problems. The job's finds come last: what the job
 * moves there while somebody reads is then seen twice, never missed.
 */
const PAGE_LISTS: readonly List[] = [
  { endsNow: true, name: "ended_active", read: (ctx, range) => endedLinks(ctx, "active", range) },
  {
    endsNow: true,
    name: "ended_creating",
    read: (ctx, range) => endedLinks(ctx, "creating", range),
  },
  { name: "unapplied", read: unappliedRefunds },
  ...JOB_LISTS,
  { name: "finds", read: finds },
];

export const progressOf = (ctx: Ctx, key: "job" | "page") =>
  ctx.db
    .query("paymentReviewProgress")
    .withIndex("by_key", (q) => q.eq("key", key))
    .first();
export const placeIn = (lists: Record<string, Place>, name: string) => lists[name] ?? START;

export const cursorValidator = v.object({
  at: v.number(),
  created: v.number(),
  list: v.string(),
});
export type Cursor = Infer<typeof cursorValidator>;

/** Records looked at in one page, and how many at once. */
const PAGE = 100;
const STEP = 20;
/** One read may ask the database 4,096 times. A page ends here, well before that. */
const MAX_ASKED = 1500;

/** Whether a page has looked at enough, or asked the database enough. */
async function isFull(ctx: Ctx, looked: number) {
  const { databaseQueries } = await ctx.meta.getTransactionMetrics();
  return looked >= PAGE || databaseQueries.used > MAX_ASKED;
}

/** One page, from `cursor` or the beginning. `next` is null only when the end was reached. */
export async function walk(
  ctx: Ctx,
  { cursor, fromStart = false, now }: { cursor: Cursor | null; fromStart?: boolean; now: number }
) {
  // It changes at every run, so a page left open is worked out again and a link that has ended shows.
  const progress = await progressOf(ctx, "page");
  const reached = fromStart ? {} : (progress?.lists ?? {});
  let index = cursor ? PAGE_LISTS.findIndex(({ name }) => name === cursor.list) : 0;
  let after: Place | null = cursor && { at: cursor.at, created: cursor.created };
  const seen = new Set<Source>();
  const problems = new Map<string, Problem>();
  let looked = 0;
  while (index >= 0 && index < PAGE_LISTS.length) {
    const list = PAGE_LISTS[index];
    const from = after ?? placeIn(reached, list.name);
    const until = list.endsNow ? now : Number.MAX_SAFE_INTEGER;
    // biome-ignore lint/performance/noAwaitInLoops: each step starts where the last one ended, and the page stops when it has asked enough.
    const items = await list.read(ctx, { after: from, limit: STEP, until });
    const fresh = [...new Set(items.map(({ source }) => source))].filter((one) => !seen.has(one));
    const looks = await Promise.all(fresh.map((source) => lookAt(ctx, source, now)));
    for (const source of fresh) {
      seen.add(source);
    }
    for (const problem of looks.flatMap((look) => look.problems)) {
      problems.set(problem.id, problem);
    }
    looked += items.length;
    const [last] = items.slice(-1);
    if (last && items.length === STEP) {
      after = { at: last.at, created: last.created };
    } else {
      index += 1;
      after = null;
    }
    if (index < PAGE_LISTS.length && (await isFull(ctx, looked))) {
      const { name } = PAGE_LISTS[index];
      const place = after ?? placeIn(reached, name);
      return { looked, next: { ...place, list: name }, problems: [...problems.values()] };
    }
  }
  return { looked, next: null, problems: [...problems.values()] };
}
