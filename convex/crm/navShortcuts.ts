import { ConvexError, type Infer, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { internalMutation, mutation, query } from "../_generated/server";
import { formatDisplayDate } from "../lib/formatDate";
import { hasOutstandingInvoiceBalance } from "./invoiceOutstandingPolicy";
import { getVisibleJob, loadDecidingQuery } from "./jobCardVisibility";
import {
  canSeeJobCardRecord,
  canSeeProposalRecord,
  canSeeQueryRecord,
  PERMISSIONS,
  requireStaffSession,
} from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import type { PortalAccess } from "./lib/staffAccess";
import {
  type dueGapValidator,
  type dueRowValidator,
  dueSoonResultValidator,
  type dueSourceValidator,
  navShortcutListResultValidator,
} from "./miscReturnContracts";
import {
  canViewDestination,
  NAVIGATION_EVENT_LIMIT,
  navigationStateForAccess,
  openQuery,
} from "./navigationWork";
import { deleteNavigationSeenPage } from "./notificationUnreadProjection";
import { applyCrmDateIndexRange, type CrmDateRange } from "./paginationPolicy";
import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy";
import { createTravellerScopeReader, type TravellerGroupScope } from "./tourManagerGroupScope";

export const workState = query({
  args: {},
  handler: async (ctx) => navigationStateForAccess(ctx, await requireStaffSession(ctx)),
  returns: v.object({
    byHref: v.record(
      v.string(),
      v.object({
        complete: v.boolean(),
        count: v.number(),
        eventIds: v.array(v.id("notifications")),
        newActivity: v.boolean(),
      })
    ),
    viewerKey: v.string(),
  }),
});

export const acknowledgeActivity = mutation({
  args: {
    href: v.string(),
    notificationIds: v.array(v.id("notifications")),
    viewerKey: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaffSession(ctx);
    if (
      !access.staffId ||
      args.viewerKey !== String(access.staffId) ||
      args.notificationIds.length > NAVIGATION_EVENT_LIMIT
    ) {
      throw new ConvexError("Invalid navigation acknowledgement");
    }
    const { staffId } = access;
    if (!canViewDestination(access, args.href)) {
      return null;
    }
    const activity = await ctx.db
      .query("portalNavigationActivity")
      .withIndex("by_staffId_and_href", (q) => q.eq("staffId", staffId).eq("href", args.href))
      .unique();
    // A newer arrival must survive an acknowledgement of an older snapshot.
    if (
      activity &&
      activity.seenAt === undefined &&
      args.notificationIds.includes(activity.notificationId)
    ) {
      await patchWithE2eOwnership(
        ctx,
        "portalNavigationActivity",
        activity._id,
        { seenAt: Date.now() },
        access
      );
    }
    return null;
  },
  returns: v.null(),
});

// Retention follows the source notification, in bounded batches. A live source
// is never cleaned up, including a stale or accidentally repeated invocation.
export const cleanupSeenForNotification = internalMutation({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }): Promise<null> => {
    if (await ctx.db.get("notifications", notificationId)) {
      return null;
    }
    await deleteNavigationSeenPage(ctx, notificationId);
    return null;
  },
  returns: v.null(),
});

const LIMIT = 12;
/** The newest rows a list looks through for ones the reader may open. */
const SCAN_LIMIT = LIMIT * 3;

const shortcutKindValidator = v.union(
  v.literal("jobCards"),
  v.literal("proposals"),
  v.literal("queries"),
  v.literal("tickets")
);
type ShortcutKind = Infer<typeof shortcutKindValidator>;

function takeNewestByCreatedAt<TableName extends ShortcutKind>(
  ctx: QueryCtx,
  table: TableName,
  take: number,
  until: number | undefined
): Promise<Doc<TableName>[]> {
  // SAFETY: every table routed here declares by_createdAt; the generic index correlation is absent from Convex types.
  return ctx.db
    .query(table)
    .withIndex("by_createdAt" as never, (q) =>
      until === undefined ? q : q.lte("createdAt" as never, until as never)
    )
    .order("desc")
    .take(take);
}

interface Shortcut {
  dateLabel: string;
  href: string;
  id: string;
  label: string;
}

type NavShortcutResult = Record<ShortcutKind, Shortcut[]>;

function isShortcut<Value extends Shortcut>(value: Value | null): value is Value {
  return value !== null;
}

function formatShortcutDate(timestamp?: number) {
  if (!timestamp) {
    return "";
  }
  return formatDisplayDate(timestamp);
}

function queryHref(id: string) {
  return `/portal/queries?open=query&id=${encodeURIComponent(id)}`;
}

function proposalHref(id: string) {
  return `/portal/proposals?open=proposal&id=${encodeURIComponent(id)}`;
}

function jobCardHref(id: string) {
  return `/portal/job-cards/${encodeURIComponent(id)}`;
}

function invoiceHref(id: string) {
  return `/portal/finance?open=invoice&id=${encodeURIComponent(id)}`;
}

function ticketHref(id: string) {
  return `/portal/tickets?open=ticket&id=${encodeURIComponent(id)}`;
}

interface NewestRead {
  /** Rows of the time `until` that were read before; they come first again. */
  repeated: number;
  scanned: number;
  step: number;
  until?: number;
}

/**
 * The newest rows the reader may open. It reads as many rows as the list needs, and reads on, in
 * growing steps, only while some of them were not the reader's.
 */
async function newestVisible<TableName extends ShortcutKind>(
  ctx: QueryCtx,
  table: TableName,
  limit: number,
  present: (row: Doc<TableName>) => Promise<Shortcut | null> | Shortcut | null,
  { repeated, scanned, step, until }: NewestRead = { repeated: 0, scanned: 0, step: limit }
): Promise<Shortcut[]> {
  const wanted = Math.min(step, SCAN_LIMIT - scanned);
  const page = await takeNewestByCreatedAt(ctx, table, repeated + wanted, until);
  const rows = page.slice(repeated);
  const shown = (await Promise.all(rows.map(present))).filter(isShortcut).slice(0, limit);
  const [last] = rows.slice(-1);
  const isDone = shown.length === limit || rows.length < wanted || scanned + wanted === SCAN_LIMIT;
  if (isDone || !last) {
    return shown;
  }
  const older = await newestVisible(ctx, table, limit - shown.length, present, {
    repeated: page.filter((row) => row.createdAt === last.createdAt).length,
    scanned: scanned + wanted,
    step: step * 2,
    until: last.createdAt,
  });
  return [...shown, ...older];
}

function presentQuery(access: PortalAccess, row: Doc<"queries">): Shortcut | null {
  if (!canSeeQueryRecord(access, row)) {
    return null;
  }
  const dateLabel = formatShortcutDate(row.createdAt);
  return {
    dateLabel,
    href: queryHref(row._id),
    id: row._id,
    label: `${row.queryCode} · ${row.clientName}${dateLabel ? ` · ${dateLabel}` : ""}`,
  };
}

async function loadLinkedQueries(ctx: QueryCtx, proposal: Doc<"proposals">) {
  const links = await ctx.db
    .query("proposalQueryLinks")
    .withIndex("by_proposalId", (q) => q.eq("proposalId", proposal._id))
    .collect();
  const queryIds = new Set(links.map((link) => link.queryId));
  if (proposal.queryId) {
    queryIds.add(proposal.queryId);
  }
  const queries = await Promise.all(Array.from(queryIds, (id) => ctx.db.get("queries", id)));
  return queries.filter((row) => row !== null);
}

async function presentProposal(
  ctx: QueryCtx,
  access: PortalAccess,
  proposal: Doc<"proposals">
): Promise<Shortcut | null> {
  // A linked query can only open a proposal, never close it, so it is read when nothing else does.
  const visible =
    canSeeProposalRecord(access, proposal) ||
    canSeeProposalRecord(access, proposal, await loadLinkedQueries(ctx, proposal));
  if (!visible) {
    return null;
  }
  const dateLabel = formatShortcutDate(proposal.sentAt ?? proposal.createdAt);
  const prefix = proposal.sentAt ? "Sent " : "";
  return {
    dateLabel,
    href: proposalHref(proposal._id),
    id: proposal._id,
    label: `${proposal.proposalCode} · ${proposal.clientName}${dateLabel ? ` · ${prefix}${dateLabel}` : ""}`,
  };
}

async function presentJobCard(
  ctx: QueryCtx,
  access: PortalAccess,
  job: Doc<"jobCards">
): Promise<Shortcut | null> {
  if (!canSeeJobCardRecord(access, job, await loadDecidingQuery(ctx, access, job))) {
    return null;
  }
  const dateLabel = formatShortcutDate(job.createdAt);
  return {
    dateLabel,
    href: jobCardHref(job._id),
    id: job._id,
    label: `${job.jobCode}${dateLabel ? ` · ${dateLabel}` : ""}`,
  };
}

type ScopeReader = ReturnType<typeof createTravellerScopeReader>;

/** Same group narrowing as the ticket list: a Tour Manager-only grant sees its own group. */
async function presentTicket(
  ctx: QueryCtx,
  scopeReader: ScopeReader,
  ticket: Doc<"tickets">
): Promise<Shortcut | null> {
  const entry = await scopeReader.load(ticket.jobCardId);
  const traveller =
    entry?.scope.kind === "batches" && ticket.travellerId
      ? await ctx.db.get("travellers", ticket.travellerId)
      : null;
  const job = await scopeReader.jobForTraveller(ticket.jobCardId, traveller);
  if (!job) {
    return null;
  }
  const dateLabel = formatShortcutDate(ticket.createdAt);
  return {
    dateLabel,
    href: ticketHref(ticket._id),
    id: ticket._id,
    label: `${ticket.ticketNumber?.trim() || "Ticket"} · ${job.jobCode}${dateLabel ? ` · ${dateLabel}` : ""}`,
  };
}

/**
 * The newest records a menu lists, for the kinds the reader may open. A menu can ask for only its own
 * `kinds`, and for fewer rows: `limit: 1` tells whether there is anything to list.
 */
export const list = query({
  args: { kinds: v.optional(v.array(shortcutKindValidator)), limit: v.optional(v.number()) },
  handler: async (ctx, { kinds, limit = LIMIT }): Promise<NavShortcutResult> => {
    const access = await requireStaffSession(ctx);
    if (!(Number.isInteger(limit) && limit >= 1 && limit <= LIMIT)) {
      throw new ConvexError(`Ask for 1 to ${LIMIT} shortcuts`);
    }
    const lists = (kind: ShortcutKind, permission: string) =>
      (kinds?.includes(kind) ?? true) && access.permissions.includes(permission);
    const scopeReader = createTravellerScopeReader(ctx, access);
    const [jobCards, proposals, queries, tickets] = await Promise.all([
      lists("jobCards", PERMISSIONS.VIEW_JOB_CARDS)
        ? newestVisible(ctx, "jobCards", limit, (row) => presentJobCard(ctx, access, row))
        : [],
      lists("proposals", PERMISSIONS.VIEW_PROPOSALS)
        ? newestVisible(ctx, "proposals", limit, (row) => presentProposal(ctx, access, row))
        : [],
      lists("queries", PERMISSIONS.VIEW_QUERIES)
        ? newestVisible(ctx, "queries", limit, (row) => presentQuery(access, row))
        : [],
      lists("tickets", PERMISSIONS.VIEW_TICKETING)
        ? newestVisible(ctx, "tickets", limit, (row) => presentTicket(ctx, scopeReader, row))
        : [],
    ]);
    return { jobCards, proposals, queries, tickets };
  },
  returns: navShortcutListResultValidator,
});

const DUE_ROW_LIMIT = 5;
/** Overdue invoices never push the next departures and payments off the list. */
const DUE_OVERDUE_LIMIT = 2;
/** Stored rows one date walk may read before the list has to call itself incomplete. */
const DUE_SCAN_LIMIT = 400;
/** Sorts before every non-empty string, so ranges starting here skip blank dates. */
const FIRST_WRITTEN_DATE = "\u0000";

type DueRow = Infer<typeof dueRowValidator>;
type DueGap = Infer<typeof dueGapValidator>;
type DueSource = Infer<typeof dueSourceValidator>;

interface DueWalk {
  gaps: DueGap[];
  rows: DueRow[];
}

/**
 * Reads one source in date order until it holds one row more than the list shows. Rows `present`
 * rejects are skipped; anything the walk could not read or place is reported as a gap.
 */
async function walkDue<Row>(
  source: AsyncIterable<Row>,
  present: (row: Row) => DueRow | null | Promise<DueRow | null>
): Promise<DueWalk> {
  const gaps = new Set<DueGap>();
  const rows: DueRow[] = [];
  let scanned = 0;
  for await (const stored of source) {
    if (scanned === DUE_SCAN_LIMIT) {
      gaps.add("scanLimit");
      break;
    }
    scanned += 1;
    const row = await present(stored);
    if (row && isCalendarDate(row.date)) {
      rows.push(row);
    } else if (row) {
      gaps.add("unreadableDate");
    }
    if (rows.length > DUE_ROW_LIMIT) {
      break;
    }
  }
  return { gaps: [...gaps], rows };
}

/**
 * Where a date that is not YYYY-MM-DD sorts, away from the dates around today: text that does not
 * start with a year from 2000 to 2099, and this or next year written without the first dash.
 */
function unreadableDateRanges(today: string): CrmDateRange[] {
  const year = Number(today.slice(0, 4));
  return [
    { before: "2000-", from: FIRST_WRITTEN_DATE },
    { before: `${year + 1}-`, from: `${year}.` },
    { before: `${year + 2}-`, from: `${year + 1}.` },
    { from: "21" },
  ];
}

/** Upcoming rows in date order, plus a look for visible rows whose date cannot be read. */
async function readUpcoming(
  today: string,
  walk: (range: CrmDateRange) => Promise<DueWalk>
): Promise<DueWalk> {
  const [upcoming, ...unreadable] = await Promise.all(
    [{ from: today }, ...unreadableDateRanges(today)].map((range) => walk(range))
  );
  return { gaps: [upcoming, ...unreadable].flatMap(({ gaps }) => gaps), rows: upcoming.rows };
}

/**
 * Whether the day the Job Card leaves on is this person's. A tour manager of some of its groups
 * leaves with those: the Job Card's day is theirs only for a group that has no day of its own.
 */
async function leavesWithJobCard(ctx: QueryCtx, scope: TravellerGroupScope) {
  if (scope.kind === "jobCard") {
    return true;
  }
  const own = await Promise.all(
    [...scope.travelBatchIds].map((rawId) => {
      const id = ctx.db.normalizeId("travelBatches", rawId);
      return id && ctx.db.get("travelBatches", id);
    })
  );
  return own.some((batch) => batch && batch.status !== "Closed" && !batch.travelStartDate);
}

function walkJobCardDepartures(ctx: QueryCtx, scopeReader: ScopeReader, range: CrmDateRange) {
  return walkDue(
    ctx.db
      .query("jobCards")
      .withIndex("by_travelStartDate", (q) => applyCrmDateIndexRange(q, "travelStartDate", range)),
    async (job) => {
      const visible = job.status === "Closed" ? null : await scopeReader.load(job._id);
      if (!(visible && (await leavesWithJobCard(ctx, visible.scope)))) {
        return null;
      }
      return {
        clientName: job.clientName,
        code: job.jobCode,
        date: job.travelStartDate ?? "",
        destination: job.destination ?? "",
        href: jobCardHref(job._id),
        id: job._id,
        jobCardId: job._id,
        kind: "departure",
        overdue: false,
      };
    }
  );
}

/** Each Travel Batch leaves on its own date, often after the first departure of its Job Card. */
function walkBatchDepartures(ctx: QueryCtx, scopeReader: ScopeReader, range: CrmDateRange) {
  return walkDue(
    ctx.db
      .query("travelBatches")
      .withIndex("by_travelStartDate", (q) => applyCrmDateIndexRange(q, "travelStartDate", range)),
    async (batch) => {
      const job =
        batch.status === "Closed"
          ? null
          : await scopeReader.jobForTraveller(batch.jobCardId, { travelBatchId: batch._id });
      if (!job || job.status === "Closed") {
        return null;
      }
      return {
        clientName: job.clientName,
        code: batch.batchReference,
        date: batch.travelStartDate ?? "",
        destination: batch.destination || job.destination || "",
        href: jobCardHref(job._id),
        id: batch._id,
        jobCardId: job._id,
        kind: "departure",
        overdue: false,
      };
    }
  );
}

function walkOpenQueries(ctx: QueryCtx, access: PortalAccess, range: CrmDateRange) {
  return walkDue(
    ctx.db
      .query("queries")
      .withIndex("by_travelStartDate", (q) => applyCrmDateIndexRange(q, "travelStartDate", range)),
    (row) =>
      openQuery(row) && canSeeQueryRecord(access, row)
        ? {
            clientName: row.clientName,
            code: row.queryCode,
            date: row.travelStartDate ?? "",
            destination: row.destination ?? "",
            href: queryHref(row._id),
            id: row._id,
            kind: "query",
            overdue: false,
          }
        : null
  );
}

function walkUnpaidInvoices(
  ctx: QueryCtx,
  access: PortalAccess,
  {
    outstanding,
    range,
    today,
  }: {
    outstanding: Doc<"invoices">["hasOutstandingBalance"];
    range: CrmDateRange;
    today: string;
  }
) {
  return walkDue(
    ctx.db
      .query("invoices")
      .withIndex("by_hasOutstandingBalance_and_dueDate", (q) =>
        applyCrmDateIndexRange(q.eq("hasOutstandingBalance", outstanding), "dueDate", range)
      ),
    async (invoice) => {
      const job = hasOutstandingInvoiceBalance(invoice.balanceAmount)
        ? await getVisibleJob(ctx, access, invoice.jobCardId)
        : null;
      if (!job) {
        return null;
      }
      const date = invoice.dueDate ?? "";
      return {
        balanceAmount: invoice.balanceAmount,
        clientName: job.clientName,
        code: invoice.invoiceNumber,
        date,
        href: invoiceHref(invoice._id),
        id: invoice._id,
        jobCode: job.jobCode,
        kind: "invoice",
        overdue: date < today,
      };
    }
  );
}

/** A Job Card's own start date repeats the batch that leaves on it; the batch names the group. */
function withoutRepeatedDepartures(rows: DueRow[]) {
  const batchDepartures = new Set(
    rows.flatMap((row) =>
      row.kind === "departure" && row.id !== row.jobCardId ? [`${row.jobCardId}:${row.date}`] : []
    )
  );
  return rows.filter(
    (row) =>
      row.kind !== "departure" ||
      row.id !== row.jobCardId ||
      !batchDepartures.has(`${row.jobCardId}:${row.date}`)
  );
}

function byDueDate(left: DueRow, right: DueRow) {
  return left.date.localeCompare(right.date) || left.code.localeCompare(right.code);
}

export const dueSoon = query({
  args: { referenceDate: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaffSession(ctx);
    const today = assertReferenceDate(args.referenceDate);
    const can = (permission: string) => access.permissions.includes(permission);
    const sources: DueSource[] = [];
    const upcomingWalks: Promise<DueWalk>[] = [];
    const overdueWalks: Promise<DueWalk>[] = [];

    if (can(PERMISSIONS.VIEW_JOB_CARDS)) {
      sources.push("departures");
      const scopeReader = createTravellerScopeReader(ctx, access);
      upcomingWalks.push(
        readUpcoming(today, (range) => walkJobCardDepartures(ctx, scopeReader, range)),
        readUpcoming(today, (range) => walkBatchDepartures(ctx, scopeReader, range))
      );
    }
    if (can(PERMISSIONS.MANAGE_QUERIES) || can(PERMISSIONS.VIEW_CONTRACTING)) {
      sources.push("queries");
      upcomingWalks.push(readUpcoming(today, (range) => walkOpenQueries(ctx, access, range)));
    }
    if (can(PERMISSIONS.VIEW_FINANCE)) {
      sources.push("invoices");
      // Invoices written before the balance flag existed carry no flag.
      for (const outstanding of [true, undefined]) {
        const walk = (range: CrmDateRange) =>
          walkUnpaidInvoices(ctx, access, { outstanding, range, today });
        upcomingWalks.push(readUpcoming(today, walk));
        overdueWalks.push(walk({ before: today, from: "2000-" }));
      }
    }

    const [upcomingReads, overdueReads] = await Promise.all([
      Promise.all(upcomingWalks),
      Promise.all(overdueWalks),
    ]);
    const upcoming = withoutRepeatedDepartures(upcomingReads.flatMap((read) => read.rows)).sort(
      byDueDate
    );
    const overdue = overdueReads.flatMap((read) => read.rows).sort(byDueDate);
    const shownOverdue = overdue.slice(0, upcoming.length > 0 ? DUE_OVERDUE_LIMIT : DUE_ROW_LIMIT);
    const rows = [...shownOverdue, ...upcoming.slice(0, DUE_ROW_LIMIT - shownOverdue.length)];
    const gaps = [
      ...new Set([...upcomingReads, ...overdueReads].flatMap((read) => read.gaps)),
    ].sort();
    return {
      complete: gaps.length === 0,
      gaps,
      moreExist: overdue.length + upcoming.length > rows.length,
      rows,
      sources,
    };
  },
  returns: dueSoonResultValidator,
});
