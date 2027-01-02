import {
  type PaginationOptions,
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../_generated/server";
import { linkedIdentities } from "../lib/linkedIdentities";
import { countStuckEmails } from "./emailRetry";
import { getOfficeVisibleJob } from "./importProcessor";
import { getVisibleJob } from "./jobCardVisibility";
import { createActivity } from "./lib/activity";
import { normalizeEmail, type PortalAccess, requireStaff } from "./lib/staffAccess";
import { isOperationStalled } from "./operationTimePolicy";
import { boundedPaginationOptions, compactPageItems } from "./paginationPolicy";
import { exportsVerifiedPassportsOnly } from "./passengerExportPolicy";
import { canManagePassengerKinds, canViewPassengerKinds } from "./passengerKindPolicy";
import {
  isStartedKind,
  type RecoveryKind,
  readsDeletedColleaguesWork,
  recoveryKindsFor,
  type StartedKind,
} from "./recoveryKinds";
import { assertReferenceNow } from "./referenceTimePolicy";
import { isNudgeRunStale, WORKFLOW_NUDGE_MAX_RETRIES } from "./workflowNudgeRun";

/**
 * Work that got stuck, one kind at a time (F118, F119). It only reads what each workflow records and
 * offers the retry that workflow already has; failed email is in `emailRetry`. Imports, exports and
 * deletions are the caller's own, as on the pages they started them from; Admin and Directors also
 * read those of a colleague whose staff record was deleted.
 */

const listedKindValidator = v.union(
  v.literal("exports"),
  v.literal("imports"),
  v.literal("job_card_clean_up"),
  v.literal("passport_clean_up"),
  v.literal("reminders")
);

const itemValidator = v.object({
  /** How far it came: rows left, rows done, records removed, tries made. */
  count: v.number(),
  href: v.union(v.string(), v.null()),
  id: v.string(),
  /** Of an import: the rows that were tried and not saved, for whatever reason. */
  refused: v.optional(v.number()),
  retry: v.union(
    v.null(),
    v.object({
      commandId: v.string(),
      exportKind: v.string(),
      jobCardId: v.id("jobCards"),
      kind: v.literal("export"),
      verifiedPassportsOnly: v.optional(v.boolean()),
    }),
    v.object({ kind: v.literal("passport_file"), tempDocId: v.id("passportNameScanTempDocs") }),
    v.object({ kind: v.literal("reminders"), runKey: v.string() })
  ),
  /** The staff record of whoever started it was deleted. Absent on the caller's own. */
  startedByDeleted: v.optional(v.literal(true)),
  /** `stopped`: no progress for a while. `used_up`: its retries are spent. */
  state: v.union(
    v.literal("failed"),
    v.literal("partly_done"),
    v.literal("stopped"),
    v.literal("used_up")
  ),
  /** The Job Card, or the kind of sheet, that it is about. */
  subject: v.union(v.string(), v.null()),
  total: v.union(v.number(), v.null()),
  updatedAt: v.number(),
});
type Item = Infer<typeof itemValidator>;

async function requireKind(ctx: QueryCtx, kind: RecoveryKind) {
  const access = await requireStaff(ctx);
  if (!recoveryKindsFor(access).includes(kind)) {
    throw new ConvexError("FORBIDDEN");
  }
  return access;
}

const jobHref = (jobCardId: string) => `/portal/job-cards/${encodeURIComponent(jobCardId)}`;
const startedBy = (access: PortalAccess) => access.authUserId ?? access.email;

const IMPORTS_LOOKED_AT = 200;

/** Nothing is left and nothing was refused. A refused row is not in, though nobody works on it any more. */
const isWholeIn = ({
  failed,
  remaining,
}: Pick<Doc<"passengerImportOperations">, "failed" | "remaining">) =>
  remaining === 0 && failed === 0;

/** Read once per request, however many imports of one trip are looked at. */
type ImportsByTrip = Map<Id<"jobCards">, Promise<Doc<"passengerImportOperations">[]>>;
const tripImports = new WeakMap<QueryCtx, ImportsByTrip>();
function importsOfTrip(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const read: ImportsByTrip = tripImports.get(ctx) ?? new Map();
  tripImports.set(ctx, read);
  const rows =
    read.get(jobCardId) ??
    ctx.db
      .query("passengerImportOperations")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .order("desc")
      .take(IMPORTS_LOOKED_AT);
  read.set(jobCardId, rows);
  return rows;
}

/** Every row is in, by this import or by another of the same sheet on the same trip. */
async function isSheetIn(ctx: QueryCtx, operation: Doc<"passengerImportOperations">) {
  if (isWholeIn(operation)) {
    return true;
  }
  const ofTrip = await importsOfTrip(ctx, operation.jobCardId);
  return ofTrip.some(
    (other) =>
      other._id !== operation._id &&
      other.sourceDigest === operation.sourceDigest &&
      isWholeIn(other)
  );
}

async function stuckImport(
  ctx: QueryCtx,
  access: PortalAccess,
  operation: Doc<"passengerImportOperations">,
  now: number
): Promise<Item | null> {
  const stopped = isOperationStalled(operation.status, operation.updatedAt, now);
  if (
    !(
      (operation.status === "partial" || stopped) &&
      canManagePassengerKinds(access, operation.importKinds)
    )
  ) {
    return null;
  }
  const job = await getVisibleJob(ctx, access, operation.jobCardId);
  return job && !(await isSheetIn(ctx, operation))
    ? {
        // A row refused for good is done with, though it is not saved either.
        count:
          operation.remaining + Math.max(0, operation.failed - operation.errorSummary.retryable),
        href: jobHref(operation.jobCardId),
        id: operation._id,
        refused: operation.failed,
        // The sheet is only on the person's computer: opening it again imports what is left.
        retry: null,
        state: stopped ? "stopped" : "partly_done",
        subject: job.jobCode,
        total: operation.total,
        updatedAt: operation.updatedAt,
      }
    : null;
}

async function stuckExport(
  ctx: QueryCtx,
  access: PortalAccess,
  operation: Doc<"passengerExportOperations">,
  now: number
): Promise<Item | null> {
  const stopped = isOperationStalled(operation.status, operation.updatedAt, now);
  if (
    !(
      (operation.status === "failed" || stopped) &&
      canViewPassengerKinds(access, [operation.exportKind])
    )
  ) {
    return null;
  }
  const job = await getOfficeVisibleJob(ctx, access, operation.jobCardId);
  return job
    ? {
        count: operation.rowsProcessed,
        href: jobHref(operation.jobCardId),
        id: operation._id,
        retry: {
          commandId: operation.commandId,
          exportKind: operation.exportKind,
          jobCardId: operation.jobCardId,
          kind: "export",
          // The choice about passports made then decides this file too.
          verifiedPassportsOnly:
            operation.exportKind === "exceptions"
              ? undefined
              : exportsVerifiedPassportsOnly(operation),
        },
        state: stopped ? "stopped" : "failed",
        subject: `${job.jobCode} ${operation.exportKind}`,
        total: null,
        updatedAt: operation.updatedAt,
      }
    : null;
}

function stuckDeletion(operation: Doc<"jobCardDeletionOperations">, now: number): Item | null {
  const stopped = isOperationStalled(operation.status, operation.lastProgressAt, now);
  return operation.status === "failed" || stopped
    ? {
        count: operation.deletedCount,
        href: "/portal/job-cards",
        id: operation._id,
        retry: null,
        state: stopped ? "stopped" : "failed",
        subject: operation.jobCode,
        total: null,
        updatedAt: operation.lastProgressAt,
      }
    : null;
}

function stuckReminders(run: Doc<"portalWorkflowNudgeRuns">, now: number): Item | null {
  const stopped = run.status === "stale" || isNudgeRunStale(run, now);
  if (!(run.status === "failed" || stopped)) {
    return null;
  }
  const usedUp = (run.retryCount ?? 0) >= WORKFLOW_NUDGE_MAX_RETRIES;
  const state = stopped ? "stopped" : "failed";
  return {
    count: run.checked,
    href: "/portal/settings",
    id: run._id,
    retry: usedUp ? null : { kind: "reminders", runKey: run.key },
    state: usedUp ? "used_up" : state,
    subject: null,
    total: null,
    updatedAt: run.updatedAt,
  };
}

function stuckPassportFile(doc: Doc<"passportNameScanTempDocs">): Item | null {
  return doc.exhausted
    ? {
        count: doc.attempts,
        href: "/portal/settings",
        id: doc._id,
        retry: { kind: "passport_file", tempDocId: doc._id },
        state: "failed",
        subject: null,
        total: null,
        updatedAt: doc.nextAttemptAt,
      }
    : null;
}

/** Where each kind is read, newest first. `mine` is who started it; two kinds are the company's. */
const newestOf = {
  exports: (ctx: QueryCtx, mine: string) =>
    ctx.db
      .query("passengerExportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) => q.eq("initiatedBy", mine))
      .order("desc"),
  imports: (ctx: QueryCtx, mine: string) =>
    ctx.db
      .query("passengerImportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) => q.eq("initiatedBy", mine))
      .order("desc"),
  job_card_clean_up: (ctx: QueryCtx, mine: string) =>
    ctx.db
      .query("jobCardDeletionOperations")
      .withIndex("by_initiatedBy_startedAt", (q) => q.eq("initiatedBy", mine))
      .order("desc"),
  passport_clean_up: (ctx: QueryCtx) => ctx.db.query("passportNameScanTempDocs").order("desc"),
  reminders: (ctx: QueryCtx) => ctx.db.query("portalWorkflowNudgeRuns").order("desc"),
};

/** Work of one kind by who started it. */
interface StartedWork<Row> {
  /** The oldest work of the starter that comes after this one. */
  after: (starter: string) => Promise<Row | null>;
  /** What the caller reads of it, or null when it is not stuck or not theirs to see. */
  stuck: (row: Row) => Promise<Item | null>;
  timeOf: (row: Row) => number;
  /** A starter's work up to this moment, newest first. */
  upTo: (starter: string, time: number) => { take: (limit: number) => Promise<Row[]> };
}
interface StartedRow {
  initiatedBy: string;
  initiatedByStaffId?: Id<"staffUsers">;
}

const startedImports = (
  ctx: QueryCtx,
  access: PortalAccess,
  now: number
): StartedWork<Doc<"passengerImportOperations">> => ({
  after: (starter) =>
    ctx.db
      .query("passengerImportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) => q.gt("initiatedBy", starter))
      .first(),
  stuck: (row) => stuckImport(ctx, access, row, now),
  timeOf: (row) => row.updatedAt,
  upTo: (starter, time) =>
    ctx.db
      .query("passengerImportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) =>
        q.eq("initiatedBy", starter).lte("updatedAt", time)
      )
      .order("desc"),
});

const startedExports = (
  ctx: QueryCtx,
  access: PortalAccess,
  now: number
): StartedWork<Doc<"passengerExportOperations">> => ({
  after: (starter) =>
    ctx.db
      .query("passengerExportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) => q.gt("initiatedBy", starter))
      .first(),
  stuck: async (row) => {
    const item = await stuckExport(ctx, access, row, now);
    return item && !(await madeSince(ctx, startedBy(access), row)) ? item : null;
  },
  timeOf: (row) => row.updatedAt,
  upTo: (starter, time) =>
    ctx.db
      .query("passengerExportOperations")
      .withIndex("by_initiatedBy_updatedAt", (q) =>
        q.eq("initiatedBy", starter).lte("updatedAt", time)
      )
      .order("desc"),
});

const startedDeletions = (
  ctx: QueryCtx,
  now: number
): StartedWork<Doc<"jobCardDeletionOperations">> => ({
  after: (starter) =>
    ctx.db
      .query("jobCardDeletionOperations")
      .withIndex("by_initiatedBy_startedAt", (q) => q.gt("initiatedBy", starter))
      .first(),
  stuck: async (row) => stuckDeletion(row, now),
  timeOf: (row) => row.startedAt,
  upTo: (starter, time) =>
    ctx.db
      .query("jobCardDeletionOperations")
      .withIndex("by_initiatedBy_startedAt", (q) =>
        q.eq("initiatedBy", starter).lte("startedAt", time)
      )
      .order("desc"),
});

/** One read looks through this much of deleted colleagues' work, and at this many starters. */
const LEFT_ROWS = 200;
const LEFT_STARTERS = 200;
const LATEST = Number.MAX_SAFE_INTEGER;

/** The caller made the same sheet for the trip since. Nothing else would end the line. */
async function madeSince(ctx: QueryCtx, mine: string, operation: Doc<"passengerExportOperations">) {
  const own = await ctx.db
    .query("passengerExportOperations")
    .withIndex("by_initiatedBy_exportKind_jobCardId_commandId", (q) =>
      q
        .eq("initiatedBy", mine)
        .eq("exportKind", operation.exportKind)
        .eq("jobCardId", operation.jobCardId)
    )
    .take(LEFT_ROWS);
  return own.some((one) => one.completedAt !== undefined && one.startedAt > operation.updatedAt);
}

const isOnStaffList = async (ctx: QueryCtx, { initiatedByStaffId }: StartedRow) =>
  initiatedByStaffId !== undefined && (await ctx.db.get("staffUsers", initiatedByStaffId)) !== null;

/**
 * Nobody on the staff list answers to this starter: not by a sign-in linked to theirs, and not by
 * the staff record on their latest work, which stays the same when a sign-in changes. Work from
 * before that record was kept has only the sign-in to go by.
 */
async function isDeletedStarter(ctx: QueryCtx, latest: StartedRow) {
  if (await isOnStaffList(ctx, latest)) {
    return false;
  }
  const { ids } = await linkedIdentities(ctx, latest.initiatedBy);
  const found = await Promise.all([
    ...ids.map((id) =>
      ctx.db
        .query("staffUsers")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", id))
        .first()
    ),
    ctx.db
      .query("staffUsers")
      .withIndex("by_emailNormalized", (q) =>
        q.eq("emailNormalized", normalizeEmail(latest.initiatedBy))
      )
      .first(),
  ]);
  return !found.some(Boolean);
}

/** Where the next read goes on: after this starter, or in their work up to a moment. */
interface LeftPlace {
  starter: string;
  upTo: number | null;
}
const LEFT_START: LeftPlace = { starter: "", upTo: null };
const LEFT_CURSOR = /^left:(\d*):(.*)$/s;
const leftCursor = ({ starter, upTo }: LeftPlace) => `left:${upTo ?? ""}:${starter}`;
function leftPlace(cursor: string | null | undefined): LeftPlace | null {
  const found = LEFT_CURSOR.exec(cursor ?? "");
  return found && { starter: found[2], upTo: found[1] ? Number(found[1]) : null };
}

/** Up to `room` of one starter's work. Work of the same moment stays together between two reads. */
async function rowsOfStarter<Row>(
  work: StartedWork<Row>,
  { starter, upTo }: LeftPlace,
  room: number
) {
  const rows = await work.upTo(starter, upTo ?? LATEST).take(room + 1);
  const over: Row | undefined = rows[room];
  if (!over) {
    return { place: { starter, upTo: null }, rows };
  }
  const cut = work.timeOf(over);
  const before = rows.filter((row) => work.timeOf(row) > cut);
  if (before.length > 0) {
    return { place: { starter, upTo: cut }, rows: before };
  }
  // All of one moment: a whole read takes them, a part of one leaves them to the next.
  return room < LEFT_ROWS ? null : { place: { starter, upTo: cut - 1 }, rows };
}

/** The next starter after this one: in their work when they were deleted, past it when not. */
async function nextStarter<Row extends StartedRow>(
  ctx: QueryCtx,
  work: StartedWork<Row>,
  mine: string,
  after: string
): Promise<LeftPlace | null> {
  const first = await work.after(after);
  if (!first) {
    return null;
  }
  const starter = first.initiatedBy;
  const [latest] = await work.upTo(starter, LATEST).take(1);
  const isLeft = starter !== mine && latest && (await isDeletedStarter(ctx, latest));
  return { starter, upTo: isLeft ? LATEST : null };
}

/**
 * What deleted colleagues left unfinished, one starter after the other, as far as one read looks.
 * It steps from starter to starter in the index, so it never walks the table. Null: that was all.
 */
async function leftUnfinished<Row extends StartedRow>(
  ctx: QueryCtx,
  access: PortalAccess,
  work: StartedWork<Row>,
  from: LeftPlace
): Promise<{ items: Item[]; next: LeftPlace | null }> {
  const mine = startedBy(access);
  const read = async (
    place: LeftPlace | null,
    steps: number,
    sofar: readonly Row[]
  ): Promise<{ next: LeftPlace | null; rows: readonly Row[] }> => {
    if (!place || steps === 0 || sofar.length >= LEFT_ROWS) {
      return { next: place, rows: sofar };
    }
    if (place.upTo === null) {
      return await read(await nextStarter(ctx, work, mine, place.starter), steps - 1, sofar);
    }
    const found = await rowsOfStarter(work, place, LEFT_ROWS - sofar.length);
    return found
      ? await read(found.place, steps, [...sofar, ...found.rows])
      : { next: place, rows: sofar };
  };
  const { next, rows } = await read(from, LEFT_STARTERS, []);
  // One sign-in can have had two staff records, and only the work of a deleted one is left over.
  const left = await Promise.all(
    rows.map(async (row) => ((await isOnStaffList(ctx, row)) ? null : row))
  );
  const items = await Promise.all(
    compactPageItems(left).map(async (row): Promise<Item | null> => {
      const item = await work.stuck(row);
      // Only who started it may go on with it, so there is nothing to press.
      return item && { ...item, retry: null, startedByDeleted: true };
    })
  );
  return { items: compactPageItems(items), next };
}

async function leftOfKind(
  ctx: QueryCtx,
  access: PortalAccess,
  kind: StartedKind,
  from: LeftPlace,
  now: number
) {
  switch (kind) {
    case "exports":
      return await leftUnfinished(ctx, access, startedExports(ctx, access, now), from);
    case "imports":
      return await leftUnfinished(ctx, access, startedImports(ctx, access, now), from);
    case "job_card_clean_up":
      return await leftUnfinished(ctx, access, startedDeletions(ctx, now), from);
    default:
      return kind satisfies never;
  }
}

async function pageOf(
  ctx: QueryCtx,
  access: PortalAccess,
  kind: Infer<typeof listedKindValidator>,
  options: PaginationOptions,
  now: number
) {
  const opts = boundedPaginationOptions(options);
  const mine = startedBy(access);
  switch (kind) {
    case "imports": {
      const page = await newestOf.imports(ctx, mine).paginate(opts);
      const items = await Promise.all(page.page.map((row) => stuckImport(ctx, access, row, now)));
      return { ...page, page: items };
    }
    case "exports": {
      const page = await newestOf.exports(ctx, mine).paginate(opts);
      const items = await Promise.all(page.page.map((row) => stuckExport(ctx, access, row, now)));
      return { ...page, page: items };
    }
    case "job_card_clean_up": {
      const page = await newestOf.job_card_clean_up(ctx, mine).paginate(opts);
      return { ...page, page: page.page.map((row) => stuckDeletion(row, now)) };
    }
    case "reminders": {
      const page = await newestOf.reminders(ctx).paginate(opts);
      return { ...page, page: page.page.map((row) => stuckReminders(row, now)) };
    }
    case "passport_clean_up": {
      const page = await newestOf.passport_clean_up(ctx).paginate(opts);
      return { ...page, page: page.page.map(stuckPassportFile) };
    }
    default:
      return kind satisfies never;
  }
}

/** Newest first. A page can come back short, since it holds only what is stuck. */
export const list = query({
  args: {
    kind: listedKindValidator,
    paginationOpts: paginationOptsValidator,
    referenceNow: v.number(),
  },
  handler: async (ctx, args) => {
    const access = await requireKind(ctx, args.kind);
    const now = assertReferenceNow(args.referenceNow);
    const { kind, paginationOpts } = args;
    if (!(isStartedKind(kind) && readsDeletedColleaguesWork(access))) {
      const result = await pageOf(ctx, access, kind, paginationOpts, now);
      return { ...result, page: compactPageItems(result.page) };
    }
    // Their own first, as for everybody, then what deleted colleagues left.
    const place = leftPlace(paginationOpts.cursor);
    const own = place
      ? null
      : await pageOf(
          ctx,
          access,
          kind,
          {
            ...paginationOpts,
            endCursor: leftPlace(paginationOpts.endCursor) ? null : paginationOpts.endCursor,
          },
          now
        );
    const ownItems = compactPageItems(own?.page ?? []);
    if (own && !own.isDone) {
      return { ...own, page: ownItems };
    }
    const { items, next } = await leftOfKind(ctx, access, kind, place ?? LEFT_START, now);
    return {
      continueCursor: next ? leftCursor(next) : (own?.continueCursor ?? "left:end"),
      isDone: next === null,
      page: [...ownItems, ...items],
      pageStatus: null,
      splitCursor: null,
    };
  },
  returns: paginationResultValidator(itemValidator),
});

/** The list itself looks this far before it says that nothing recent is stuck. */
const COUNT_FROM = 200;

async function countOf(ctx: QueryCtx, access: PortalAccess, kind: RecoveryKind, now: number) {
  const own = await countOwn(ctx, access, kind, now);
  if (!(isStartedKind(kind) && readsDeletedColleaguesWork(access))) {
    return own;
  }
  const left = await leftOfKind(ctx, access, kind, LEFT_START, now);
  return {
    complete: own.complete && left.next === null,
    count: own.count + left.items.length,
  };
}

async function countOwn(ctx: QueryCtx, access: PortalAccess, kind: RecoveryKind, now: number) {
  const mine = startedBy(access);
  const count = async <Row>(
    newest: { take: (limit: number) => Promise<Row[]> },
    stuck: (row: Row) => Item | null | Promise<Item | null>
  ) => {
    const rows = await newest.take(COUNT_FROM + 1);
    const items = await Promise.all(rows.slice(0, COUNT_FROM).map(stuck));
    return { complete: rows.length <= COUNT_FROM, count: compactPageItems(items).length };
  };
  switch (kind) {
    case "email":
      return await countStuckEmails(ctx, access, COUNT_FROM);
    case "imports":
      return await count(newestOf.imports(ctx, mine), (row) => stuckImport(ctx, access, row, now));
    case "exports":
      return await count(newestOf.exports(ctx, mine), (row) => stuckExport(ctx, access, row, now));
    case "job_card_clean_up":
      return await count(newestOf.job_card_clean_up(ctx, mine), (row) => stuckDeletion(row, now));
    case "reminders":
      return await count(newestOf.reminders(ctx), (row) => stuckReminders(row, now));
    case "passport_clean_up":
      return await count(newestOf.passport_clean_up(ctx), stuckPassportFile);
    default:
      return kind satisfies never;
  }
}

/** How much is stuck of each kind this person may see, in the order of the page. */
export const counts = query({
  args: { referenceNow: v.number() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx);
    const now = assertReferenceNow(args.referenceNow);
    return await Promise.all(
      recoveryKindsFor(access).map(async (kind) => ({
        kind,
        ...(await countOf(ctx, access, kind, now)),
      }))
    );
  },
  returns: v.array(
    v.object({
      /** False when older work was not looked at. */
      complete: v.boolean(),
      count: v.number(),
      kind: v.union(listedKindValidator, v.literal("email")),
    })
  ),
});

/**
 * Lets the next Google Drive clean-up try a temporary passport file once more, after it gave up. It
 * deletes nothing here: the job does, with the account that made the file.
 */
export const retryPassportFile = mutation({
  args: { tempDocId: v.id("passportNameScanTempDocs") },
  handler: async (ctx, { tempDocId }) => {
    const access = await requireKind(ctx, "passport_clean_up");
    const doc = await ctx.db.get("passportNameScanTempDocs", tempDocId);
    if (!doc?.exhausted) {
      return null;
    }
    await ctx.db.patch("passportNameScanTempDocs", tempDocId, {
      // One failure more ends it again, so a file Drive keeps refusing comes straight back here.
      attempts: Math.max(0, doc.attempts - 1),
      exhausted: false,
      nextAttemptAt: Date.now(),
    });
    await createActivity(ctx, access, {
      action: "passport_file_clean_up_retried",
      entityId: tempDocId,
      entityType: "googleDrive",
      message: "Clean-up of a temporary passport file was asked for again",
    });
    return null;
  },
  returns: v.null(),
});
