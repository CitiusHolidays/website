import { makeFunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import type { PortalDateRange } from "./lib";
import {
  enqueueDirtySourcesHandler,
  enqueueMetricContextDirty,
  enqueueMetricSourceDirty,
  processDirtyUnitHandler,
  scheduleMetricDirtyWorker,
} from "./metricDirty";
import {
  loadSourceDocument,
  mergeValues,
  monthKey,
  removeProjection,
  syncProjection,
} from "./metricProjection";
import {
  isClearingStoredTotals,
  isMetricRebuildRunning,
  loadMetricRebuild,
  scheduleRebuildStep,
} from "./metricRebuildState";
import {
  type AggregatePeriodType,
  METRIC_SOURCE_TYPES,
  type MetricSourceType,
  type MetricValues,
  metricSourceTypeValidator,
} from "./metricTypes";
import { mapInBoundedBatches } from "./paginationPolicy";

export interface AggregateSegment {
  from?: string;
  periodType: AggregatePeriodType;
  to?: string;
}

const RECONCILE_PAGE_SIZE = 20;
const MAX_MONTH_BUCKETS = 600;
const MAX_DAY_BUCKETS = 64;
const READINESS_KEY = "global";
export const METRIC_VERSION = 4;
const METRIC_RECONCILIATION_STALE_MS = 60 * 60 * 1000;

const syncJobInvoicePageRef = makeFunctionReference<
  "mutation",
  { cursor: string | null; jobCardId: Id<"jobCards"> },
  unknown
>("crm/metricAggregates:syncJobInvoicePage");
const reconcileSourcePageRef = makeFunctionReference<
  "mutation",
  {
    cursor: string | null;
    generation: number;
    metricVersion?: number;
    sourceType: MetricSourceType;
  },
  unknown
>("crm/metricAggregates:reconcileSourcePage");
const sweepProjectionPageRef = makeFunctionReference<
  "mutation",
  {
    cursor: string | null;
    generation: number;
    metricVersion?: number;
    sourceType: MetricSourceType;
  },
  unknown
>("crm/metricAggregates:sweepProjectionPage");

interface MetricReadinessRow {
  completedSourceTypes?: string[];
  generation?: number;
  lastCompletedAt?: number;
  lastCompletedGeneration?: number;
  lastCompletedMetricVersion?: number;
  metricVersion?: number;
  startedAt?: number;
  updatedAt?: number;
}

function metricReadinessState({
  complete,
  reconciling,
  stale,
}: {
  complete: boolean;
  reconciling: boolean;
  stale: boolean;
}) {
  if (stale) {
    return "stale" as const;
  }
  if (reconciling) {
    return "reconciling" as const;
  }
  return complete ? ("ready" as const) : ("pending" as const);
}

export function summarizeMetricReadiness(
  row: MetricReadinessRow | null | undefined,
  now = Date.now(),
  oldestDirty?: { updatedAt: number } | null
) {
  const complete = Boolean(
    row?.lastCompletedGeneration && row?.lastCompletedMetricVersion === METRIC_VERSION
  );
  const reconciling = Boolean(row && row.generation !== row.lastCompletedGeneration);
  const stale = Boolean(
    row &&
      !(complete && !reconciling) &&
      now - Number((complete ? row.lastCompletedAt : row.updatedAt) ?? row.startedAt ?? 0) >=
        METRIC_RECONCILIATION_STALE_MS
  );
  return {
    complete,
    completedSources: row?.completedSourceTypes ?? [],
    dirty: {
      hasPending: Boolean(oldestDirty),
      oldestUpdatedAt: oldestDirty ? oldestDirty.updatedAt : null,
    },
    errorSummary: null,
    generation: Number(row?.generation ?? 0),
    lastCompletedAt: row?.lastCompletedAt ?? null,
    state: metricReadinessState({ complete, reconciling, stale }),
    version: row?.metricVersion ?? null,
  };
}

function monthStart(day: string) {
  return `${monthKey(day)}-01`;
}

function monthEnd(day: string) {
  const [year, month] = monthKey(day).split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function shiftMonth(month: string, amount: number) {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthNumber - 1 + amount, 1));
  return date.toISOString().slice(0, 7);
}

export function buildAggregateSegments(
  dateRange: PortalDateRange | null | undefined
): AggregateSegment[] {
  const from = dateRange?.from || undefined;
  const to = dateRange?.to || undefined;
  if (!(from || to)) {
    return [{ periodType: "month" }];
  }
  if (from && to && monthKey(from) === monthKey(to)) {
    return [{ from, periodType: "day", to }];
  }

  const segments: AggregateSegment[] = [];
  let firstFullMonth = from ? monthKey(from) : undefined;
  let lastFullMonth = to ? monthKey(to) : undefined;

  if (from && from !== monthStart(from)) {
    segments.push({ from, periodType: "day", to: monthEnd(from) });
    firstFullMonth = shiftMonth(monthKey(from), 1);
  }
  if (to && to !== monthEnd(to)) {
    segments.push({ from: monthStart(to), periodType: "day", to });
    lastFullMonth = shiftMonth(monthKey(to), -1);
  }

  if (!(firstFullMonth && lastFullMonth && firstFullMonth > lastFullMonth)) {
    segments.push({ from: firstFullMonth, periodType: "month", to: lastFullMonth });
  }
  return segments;
}

/**
 * One record at a time. Records of the same month add to the same stored total, so two of them side by
 * side would both read the old total and one change would be lost.
 */
async function syncPageInOrder(
  ctx: MutationCtx,
  sourceType: MetricSourceType,
  sources: { _creationTime: number; _id: string }[]
) {
  const results = await mapInBoundedBatches(
    sources,
    (source) => syncProjection(ctx, sourceType, String(source._id), source),
    1
  );
  return results.filter((result) => result.changed).length;
}

async function loadSourcePage(
  ctx: MutationCtx,
  sourceType: MetricSourceType,
  cursor: string | null
) {
  const paginationOpts = { cursor, numItems: RECONCILE_PAGE_SIZE };
  switch (sourceType) {
    case "approvalRequests":
      return await ctx.db.query("approvalRequests").order("asc").paginate(paginationOpts);
    case "expenseEntries":
      return await ctx.db.query("expenseEntries").order("asc").paginate(paginationOpts);
    case "invoices":
      return await ctx.db.query("invoices").order("asc").paginate(paginationOpts);
    case "jobCards":
      return await ctx.db.query("jobCards").order("asc").paginate(paginationOpts);
    case "pnrs":
      return await ctx.db.query("pnrs").order("asc").paginate(paginationOpts);
    case "proposals":
      return await ctx.db.query("proposals").order("asc").paginate(paginationOpts);
    case "queries":
      return await ctx.db.query("queries").order("asc").paginate(paginationOpts);
    case "tickets":
      return await ctx.db.query("tickets").order("asc").paginate(paginationOpts);
    case "travellers":
      return await ctx.db.query("travellers").order("asc").paginate(paginationOpts);
    case "visaRecords":
      return await ctx.db.query("visaRecords").order("asc").paginate(paginationOpts);
    default: {
      const unreachable: never = sourceType;
      throw new Error(`Unsupported metric source: ${unreachable}`);
    }
  }
}

export async function countSourcePage(
  ctx: MutationCtx,
  sourceType: MetricSourceType,
  cursor: string | null
) {
  const page = await loadSourcePage(ctx, sourceType, cursor);
  const changed = await syncPageInOrder(ctx, sourceType, page.page);
  return {
    changed,
    continueCursor: page.continueCursor,
    isDone: page.isDone,
    processed: page.page.length,
  };
}

/** Takes records that no longer exist out of the totals. */
export async function dropGoneRecordsPage(
  ctx: MutationCtx,
  sourceType: MetricSourceType,
  cursor: string | null,
  numItems = RECONCILE_PAGE_SIZE
) {
  const page = await ctx.db
    .query("crmMetricProjections")
    .withIndex("by_sourceType", (q) => q.eq("sourceType", sourceType))
    .paginate({ cursor, numItems });
  // One at a time, for the same reason as syncPageInOrder.
  const removals = await mapInBoundedBatches(
    page.page,
    async (projection) => {
      if (await loadSourceDocument(ctx, sourceType, projection.sourceId)) {
        return false;
      }
      await removeProjection(ctx, projection);
      return true;
    },
    1
  );
  return {
    continueCursor: page.continueCursor,
    deleted: removals.filter(Boolean).length,
    isDone: page.isDone,
    processed: page.page.length,
  };
}

export const syncEntity = internalMutation({
  args: { sourceId: v.string(), sourceType: metricSourceTypeValidator },
  handler: async (ctx, args) => {
    if (await isClearingStoredTotals(ctx)) {
      await enqueueMetricSourceDirty(ctx, args.sourceType, args.sourceId);
      return { changed: false, deleted: false };
    }
    const source = await loadSourceDocument(ctx, args.sourceType, args.sourceId);
    return await syncProjection(ctx, args.sourceType, args.sourceId, source);
  },
  returns: v.object({ changed: v.boolean(), deleted: v.boolean() }),
});

export const processDirtyUnit = internalMutation({
  args: {},
  handler: processDirtyUnitHandler,
  returns: v.object({ changed: v.number(), processed: v.number(), scheduled: v.boolean() }),
});

export const enqueueDirtySources = internalMutation({
  args: { sourceIds: v.array(v.string()), sourceType: metricSourceTypeValidator },
  handler: enqueueDirtySourcesHandler,
  returns: v.object({ enqueued: v.number(), scheduled: v.boolean() }),
});

export const syncJobInvoicePage = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    jobCardId: v.id("jobCards"),
  },
  handler: async (ctx, args) => {
    if (await isClearingStoredTotals(ctx)) {
      await enqueueMetricContextDirty(ctx, "jobContext", args.jobCardId);
      return { changed: 0, isDone: true, processed: 0 };
    }
    const page = await ctx.db
      .query("invoices")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", args.jobCardId))
      .paginate({ cursor: args.cursor, numItems: RECONCILE_PAGE_SIZE });
    const changed = await syncPageInOrder(ctx, "invoices", page.page);
    if (!page.isDone) {
      // SAFETY: this internal function is declared in this module; generated API types update after codegen.
      await ctx.scheduler.runAfter(0, syncJobInvoicePageRef, {
        cursor: page.continueCursor,
        jobCardId: args.jobCardId,
      });
    }
    return { changed, isDone: page.isDone, processed: page.page.length };
  },
  returns: v.object({ changed: v.number(), isDone: v.boolean(), processed: v.number() }),
});

export async function loadMetricReadiness(ctx: QueryCtx | MutationCtx) {
  return await ctx.db
    .query("crmMetricReadiness")
    .withIndex("by_key", (q) => q.eq("key", READINESS_KEY))
    .unique();
}

export async function loadMetricPublication(ctx: QueryCtx | MutationCtx) {
  return await ctx.db
    .query("crmMetricPublications")
    .withIndex("by_key", (q) => q.eq("key", READINESS_KEY))
    .unique();
}

/** When a recount that has stopped is given up, or null when none is running. */
export function reconciliationActiveUntil(readiness: Doc<"crmMetricReadiness"> | null) {
  if (
    !readiness ||
    readiness.metricVersion !== METRIC_VERSION ||
    readiness.generation === readiness.lastCompletedGeneration
  ) {
    return null;
  }
  const activeUntil = readiness.updatedAt + METRIC_RECONCILIATION_STALE_MS;
  return Date.now() < activeUntil ? activeUntil : null;
}

/** Starts a new count. Pages of an earlier one stop at their next step. */
export async function beginMetricGeneration(
  ctx: MutationCtx,
  current: Doc<"crmMetricReadiness"> | null,
  forget: { lastCompletedGeneration?: undefined; lastCompletedMetricVersion?: undefined } = {}
) {
  const now = Date.now();
  const generation = (current?.generation ?? 0) + 1;
  const nextState = {
    completedSourceTypes: [],
    generation,
    key: READINESS_KEY,
    metricVersion: METRIC_VERSION,
    startedAt: now,
    updatedAt: now,
    ...forget,
  };
  if (current) {
    await ctx.db.patch("crmMetricReadiness", current._id, nextState);
  } else {
    await ctx.db.insert("crmMetricReadiness", nextState);
  }
  return generation;
}

async function startMetricReconciliation(ctx: MutationCtx, force = false) {
  const [current, rebuild] = await Promise.all([loadMetricReadiness(ctx), loadMetricRebuild(ctx)]);
  if (rebuild && isMetricRebuildRunning(rebuild)) {
    // A rebuild the owner started counts everything already. This helps it on if a step failed.
    await scheduleRebuildStep(ctx, rebuild.processed);
    return { alreadyRunning: true, generation: current?.generation ?? 0, scheduled: 1 };
  }
  if (reconciliationActiveUntil(current) !== null) {
    return { alreadyRunning: true, generation: current?.generation ?? 0, scheduled: 0 };
  }
  const currentComplete = Boolean(
    current?.lastCompletedGeneration && current.lastCompletedMetricVersion === METRIC_VERSION
  );
  if (currentComplete && !force) {
    return { alreadyRunning: false, generation: current?.generation ?? 0, scheduled: 0 };
  }
  const generation = await beginMetricGeneration(ctx, current);
  // SAFETY: this internal function is declared in this module; generated API types update after codegen.
  await ctx.scheduler.runAfter(0, reconcileSourcePageRef, {
    cursor: null,
    generation,
    metricVersion: METRIC_VERSION,
    sourceType: METRIC_SOURCE_TYPES[0],
  });
  return { alreadyRunning: false, generation, scheduled: 1 };
}

async function isRegisteredMetricGeneration(
  ctx: MutationCtx,
  generation: number,
  metricVersion: number
) {
  const state = await loadMetricReadiness(ctx);
  return Boolean(
    state &&
      state.generation === generation &&
      state.generation !== state.lastCompletedGeneration &&
      state.metricVersion === metricVersion &&
      metricVersion === METRIC_VERSION
  );
}

export const reconcileSourcePage = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    generation: v.number(),
    metricVersion: v.optional(v.number()),
    sourceType: metricSourceTypeValidator,
  },
  handler: async (ctx, args) => {
    if (
      args.metricVersion !== METRIC_VERSION ||
      !(await isRegisteredMetricGeneration(ctx, args.generation, args.metricVersion))
    ) {
      const restart = await startMetricReconciliation(ctx);
      return {
        changed: 0,
        isDone: false,
        processed: 0,
        restarted: !restart.alreadyRunning,
        stale: true,
      };
    }
    const page = await countSourcePage(ctx, args.sourceType, args.cursor);
    if (page.isDone) {
      // SAFETY: this internal function is declared in this module; generated API types update after codegen.
      await ctx.scheduler.runAfter(0, sweepProjectionPageRef, {
        cursor: null,
        generation: args.generation,
        metricVersion: args.metricVersion,
        sourceType: args.sourceType,
      });
    } else {
      // SAFETY: this internal function is declared in this module; generated API types update after codegen.
      await ctx.scheduler.runAfter(0, reconcileSourcePageRef, {
        cursor: page.continueCursor,
        generation: args.generation,
        metricVersion: args.metricVersion,
        sourceType: args.sourceType,
      });
    }
    return { changed: page.changed, isDone: page.isDone, processed: page.processed };
  },
  returns: v.object({
    changed: v.number(),
    isDone: v.boolean(),
    processed: v.number(),
    restarted: v.optional(v.boolean()),
    stale: v.optional(v.boolean()),
  }),
});

/** Notes that a kind of record is counted. After the last one the totals are published. */
export async function markReconciliationSourceComplete(
  ctx: MutationCtx,
  generation: number,
  metricVersion: number,
  sourceType: MetricSourceType
) {
  const state = await loadMetricReadiness(ctx);
  if (
    !state ||
    state.generation !== generation ||
    state.metricVersion !== metricVersion ||
    metricVersion !== METRIC_VERSION
  ) {
    return { nextSourceType: undefined };
  }
  const existing = await ctx.db
    .query("crmMetricReadinessSourceCompletions")
    .withIndex("by_generation_source", (q) =>
      q.eq("generation", generation).eq("sourceType", sourceType)
    )
    .unique();
  if (!existing) {
    await ctx.db.insert("crmMetricReadinessSourceCompletions", {
      completedAt: Date.now(),
      generation,
      metricVersion,
      sourceType,
    });
  }
  const completions = await ctx.db
    .query("crmMetricReadinessSourceCompletions")
    .withIndex("by_generation", (q) => q.eq("generation", generation))
    .collect();
  const completedSourceTypes = completions.map((row) => row.sourceType).sort();
  const nextSourceType = METRIC_SOURCE_TYPES.find(
    (candidate) => !completedSourceTypes.includes(candidate)
  );
  if (nextSourceType) {
    await ctx.db.patch("crmMetricReadiness", state._id, {
      completedSourceTypes,
      updatedAt: Date.now(),
    });
  } else {
    const now = Date.now();
    const publication = await loadMetricPublication(ctx);
    if (!publication) {
      await ctx.db.insert("crmMetricPublications", {
        generation,
        key: READINESS_KEY,
        metricVersion,
        publishedAt: now,
      });
    } else if (publication.metricVersion !== metricVersion) {
      await ctx.db.patch("crmMetricPublications", publication._id, {
        generation,
        metricVersion,
        publishedAt: now,
      });
    }
    await ctx.db.patch("crmMetricReadiness", state._id, {
      completedSourceTypes,
      lastCompletedAt: now,
      lastCompletedGeneration: generation,
      lastCompletedMetricVersion: metricVersion,
      updatedAt: now,
    });
  }
  return { nextSourceType };
}

export const sweepProjectionPage = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    generation: v.number(),
    metricVersion: v.optional(v.number()),
    sourceType: metricSourceTypeValidator,
  },
  handler: async (ctx, args) => {
    if (
      args.metricVersion !== METRIC_VERSION ||
      !(await isRegisteredMetricGeneration(ctx, args.generation, args.metricVersion))
    ) {
      const restart = await startMetricReconciliation(ctx);
      return {
        deleted: 0,
        isDone: false,
        processed: 0,
        restarted: !restart.alreadyRunning,
        stale: true,
      };
    }
    const page = await dropGoneRecordsPage(ctx, args.sourceType, args.cursor);
    if (page.isDone) {
      const { nextSourceType } = await markReconciliationSourceComplete(
        ctx,
        args.generation,
        args.metricVersion,
        args.sourceType
      );
      if (nextSourceType) {
        // SAFETY: this internal function is declared in this module; generated API types update after codegen.
        await ctx.scheduler.runAfter(0, reconcileSourcePageRef, {
          cursor: null,
          generation: args.generation,
          metricVersion: args.metricVersion,
          sourceType: nextSourceType,
        });
      }
    } else {
      // SAFETY: this internal function is declared in this module; generated API types update after codegen.
      await ctx.scheduler.runAfter(0, sweepProjectionPageRef, {
        cursor: page.continueCursor,
        generation: args.generation,
        metricVersion: args.metricVersion,
        sourceType: args.sourceType,
      });
    }
    return { deleted: page.deleted, isDone: page.isDone, processed: page.processed };
  },
  returns: v.object({
    deleted: v.number(),
    isDone: v.boolean(),
    processed: v.number(),
    restarted: v.optional(v.boolean()),
    stale: v.optional(v.boolean()),
  }),
});

export const reconcileAll = internalMutation({
  args: { force: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const dirty = await ctx.db.query("crmMetricDirty").withIndex("by_updatedAt").first();
    const reconciliation = await startMetricReconciliation(ctx, args.force === true);
    if (dirty) {
      await scheduleMetricDirtyWorker(ctx);
    }
    return {
      ...reconciliation,
      scheduled: reconciliation.scheduled + Number(Boolean(dirty)),
    };
  },
  returns: v.object({ alreadyRunning: v.boolean(), generation: v.number(), scheduled: v.number() }),
});

function recountState(readiness: Doc<"crmMetricReadiness"> | null) {
  if (readiness?.metricVersion !== METRIC_VERSION) {
    return "never started" as const;
  }
  if (readiness.generation === readiness.lastCompletedGeneration) {
    return "finished" as const;
  }
  return reconciliationActiveUntil(readiness) === null
    ? ("stopped" as const)
    : ("running" as const);
}

/**
 * Whether the newest recount went through every record. `reconcileAll` cannot say: its
 * `alreadyRunning` is false for one that ended and also for one that broke off an hour ago.
 */
export const recountProgress = internalQuery({
  args: {},
  handler: async (ctx) => {
    const readiness = await loadMetricReadiness(ctx);
    return {
      generation: readiness?.generation ?? 0,
      /** When it started, or when it last finished a kind of record. */
      lastStepAt: readiness ? new Date(readiness.updatedAt).toISOString() : null,
      sourcesDone: readiness?.completedSourceTypes.length ?? 0,
      sourcesTotal: METRIC_SOURCE_TYPES.length,
      state: recountState(readiness),
    };
  },
  returns: v.object({
    generation: v.number(),
    lastStepAt: v.union(v.string(), v.null()),
    sourcesDone: v.number(),
    sourcesTotal: v.number(),
    /** Stopped: no kind of record was finished for an hour. Only a new forced recount ends it. */
    state: v.union(
      v.literal("finished"),
      v.literal("never started"),
      v.literal("running"),
      v.literal("stopped")
    ),
  }),
});

async function loadSegment(ctx: QueryCtx, scope: string, segment: AggregateSegment) {
  const limit = segment.periodType === "day" ? MAX_DAY_BUCKETS : MAX_MONTH_BUCKETS;
  const rows = await ctx.db
    .query("crmMetricBuckets")
    .withIndex("by_scope_period", (q) => {
      const range = q.eq("scope", scope).eq("periodType", segment.periodType);
      if (segment.from && segment.to) {
        return range.gte("periodKey", segment.from).lte("periodKey", segment.to);
      }
      if (segment.from) {
        return range.gte("periodKey", segment.from);
      }
      if (segment.to) {
        return range.lte("periodKey", segment.to);
      }
      return range;
    })
    .take(limit + 1);
  if (rows.length > limit) {
    throw new ConvexError("Aggregate date range exceeds the bounded reporting window");
  }
  return rows;
}

/** What every scope's totals share. A read of many scopes loads it once and passes it on. */
export async function loadMetricPublicationState(ctx: QueryCtx) {
  const [publication, oldestDirty] = await Promise.all([
    loadMetricPublication(ctx),
    ctx.db.query("crmMetricDirty").withIndex("by_updatedAt").first(),
  ]);
  return { oldestDirty, publication };
}

type MetricPublicationState = Awaited<ReturnType<typeof loadMetricPublicationState>>;

/** The stored totals of a scope. While `complete` is false there are no values, never a part of them. */
export async function loadMetricTotals(
  ctx: QueryCtx,
  scope: string,
  dateRange: PortalDateRange | null | undefined,
  {
    publicationState,
    referenceNow,
  }: { publicationState?: MetricPublicationState; referenceNow?: number } = {}
) {
  const [{ oldestDirty, publication }, rows] = await Promise.all([
    publicationState ?? loadMetricPublicationState(ctx),
    Promise.all(
      buildAggregateSegments(dateRange).map((segment) => loadSegment(ctx, scope, segment))
    ).then((segments) => segments.flat()),
  ]);
  const stableReadiness = publication
    ? {
        completedSourceTypes: [...METRIC_SOURCE_TYPES],
        generation: publication.generation,
        lastCompletedAt: publication.publishedAt,
        lastCompletedGeneration: publication.generation,
        lastCompletedMetricVersion: publication.metricVersion,
        metricVersion: publication.metricVersion,
        startedAt: publication.publishedAt,
        updatedAt: publication.publishedAt,
      }
    : null;
  const readinessSummary = summarizeMetricReadiness(stableReadiness, referenceNow, oldestDirty);
  const values: MetricValues = {};
  if (readinessSummary.complete) {
    for (const row of rows) {
      mergeValues(values, row.values ?? {});
    }
  }
  return {
    bucketCount: rows.length,
    complete: readinessSummary.complete,
    readiness: readinessSummary,
    updatedAt: rows.reduce((latest, row) => Math.max(latest, row.updatedAt), 0),
    values,
  };
}

/** How many scopes are read side by side: the wait is one read long, not one read a scope. */
const SCOPE_READ_BATCH = 250;

/** Days alone cover a short period in one read of a scope; a longer one takes whole months too. */
function scopeSegments(dateRange: PortalDateRange | null | undefined): AggregateSegment[] {
  const { from, to } = dateRange ?? {};
  const days =
    from && to ? (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1 : Number.POSITIVE_INFINITY;
  return days <= MAX_DAY_BUCKETS
    ? [{ from, periodType: "day", to }]
    : buildAggregateSegments(dateRange);
}

/** Adds up the stored totals of several scopes. Only true while `loadMetricTotals` is complete. */
export async function sumMetricScopes(
  ctx: QueryCtx,
  scopes: readonly string[],
  dateRange: PortalDateRange | null | undefined
) {
  const segments = scopeSegments(dateRange);
  const rows = await mapInBoundedBatches(
    scopes,
    (scope) => Promise.all(segments.map((segment) => loadSegment(ctx, scope, segment))),
    SCOPE_READ_BATCH
  );
  const values: MetricValues = {};
  for (const row of rows.flat(2)) {
    mergeValues(values, row.values ?? {});
  }
  return values;
}

export async function loadMetricCoverage(
  ctx: QueryCtx,
  scope: string,
  dateRange: PortalDateRange | null | undefined,
  referenceNow?: number
) {
  const [totals, readiness] = await Promise.all([
    loadMetricTotals(ctx, scope, dateRange, { referenceNow }),
    loadMetricReadiness(ctx),
  ]);
  return {
    ...totals,
    readiness: summarizeMetricReadiness(
      readiness,
      referenceNow,
      totals.readiness.dirty.hasPending && totals.readiness.dirty.oldestUpdatedAt
        ? { updatedAt: totals.readiness.dirty.oldestUpdatedAt }
        : null
    ),
  };
}

export function aggregateMetric(values: MetricValues, key: string, fallback = 0) {
  return values[key] ?? fallback;
}
