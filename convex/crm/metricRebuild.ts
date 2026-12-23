import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation, internalQuery } from "../_generated/server";
import { migrationRegistryState, startedMigrationRegistry } from "../lib/migrationRegistry";
import {
  beginMetricGeneration,
  countSourcePage,
  dropGoneRecordsPage,
  loadMetricPublication,
  loadMetricReadiness,
  METRIC_VERSION,
  markReconciliationSourceComplete,
  reconciliationActiveUntil,
} from "./metricAggregates";
import { scheduleMetricDirtyWorker } from "./metricDirty";
import {
  isMetricRebuildRunning,
  loadMetricRebuild,
  METRIC_REBUILD_KEY,
  scheduleRebuildStep,
} from "./metricRebuildState";
import { METRIC_SOURCE_TYPES, type MetricSourceType } from "./metricTypes";

const CONFIRMATION = "clear and rebuild the stored totals";
const CLEAR_PAGE_SIZE = 200;
const CHECK_PAGE_SIZE = 100;

type Rebuild = Doc<"dataMigrationRegistry">;
type Stage =
  | "clearTotals"
  | "clearRecords"
  | "complete"
  | `check:${MetricSourceType}`
  | `count:${MetricSourceType}`;
interface StepResult {
  cursor: string | null;
  handled: number;
  stage: Stage;
}

const FIRST_COUNT = `count:${METRIC_SOURCE_TYPES[0]}` as const;

const progressFields = {
  /** Stored rows deleted, records counted and records checked, together. */
  handled: v.number(),
  lastStepAt: v.union(v.string(), v.null()),
  sourcesDone: v.number(),
  sourcesTotal: v.number(),
  /** clearTotals, clearRecords, then count and check for each kind of record, then complete. */
  stage: v.string(),
  startedAt: v.union(v.string(), v.null()),
  state: v.union(v.literal("finished"), v.literal("never started"), v.literal("running")),
  steps: v.number(),
};

function sourceOfStage(stage: string) {
  return METRIC_SOURCE_TYPES.find((source) => stage.endsWith(`:${source}`));
}

function sourcesDone(rebuild: Rebuild) {
  if (!isMetricRebuildRunning(rebuild)) {
    return METRIC_SOURCE_TYPES.length;
  }
  const source = sourceOfStage(rebuild.stage);
  return source ? METRIC_SOURCE_TYPES.indexOf(source) : 0;
}

function describeProgress(rebuild: Rebuild | null) {
  if (!rebuild) {
    return {
      handled: 0,
      lastStepAt: null,
      sourcesDone: 0,
      sourcesTotal: METRIC_SOURCE_TYPES.length,
      stage: "",
      startedAt: null,
      state: "never started" as const,
      steps: 0,
    };
  }
  return {
    handled: rebuild.converted,
    lastStepAt: new Date(rebuild.updatedAt).toISOString(),
    sourcesDone: sourcesDone(rebuild),
    sourcesTotal: METRIC_SOURCE_TYPES.length,
    stage: rebuild.stage,
    startedAt: new Date(rebuild.startedAt).toISOString(),
    state: isMetricRebuildRunning(rebuild) ? ("running" as const) : ("finished" as const),
    steps: rebuild.processed,
  };
}

/** From here to the last step every reader finds no published totals and says they are not ready. */
async function unpublishStoredTotals(ctx: MutationCtx) {
  const publication = await loadMetricPublication(ctx);
  if (publication) {
    await ctx.db.delete("crmMetricPublications", publication._id);
  }
  await beginMetricGeneration(ctx, await loadMetricReadiness(ctx), {
    lastCompletedGeneration: undefined,
    lastCompletedMetricVersion: undefined,
  });
}

/**
 * Deletes every stored total and counts all records again. It repairs totals `reconcileAll` cannot,
 * because that one only adds differences to what is stored. It changes no business record.
 *
 * Only the owner may order it on Production: RELEASE.md says when. Running it again while it works,
 * or after it stopped half way, goes on from the last finished step.
 */
export const clearAndRebuildStoredTotals = internalMutation({
  args: { confirm: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (args.confirm !== CONFIRMATION) {
      throw new ConvexError(
        `Nothing was changed. This deletes all stored totals and counts them again; until it ends, Home, Finance and Reports say their totals are not ready. To run it, pass {"confirm": "${CONFIRMATION}"}`
      );
    }
    const current = await loadMetricRebuild(ctx);
    if (current && isMetricRebuildRunning(current)) {
      await scheduleRebuildStep(ctx, current.processed);
      return { ...describeProgress(current), started: false };
    }
    const activeUntil = reconciliationActiveUntil(await loadMetricReadiness(ctx));
    if (activeUntil !== null) {
      throw new ConvexError(
        `Nothing was changed. The ordinary recount (reconcileAll) is running. Run this again when it has finished, or after ${new Date(activeUntil).toISOString()} if it has stopped.`
      );
    }
    await unpublishStoredTotals(ctx);
    const now = Date.now();
    if (current) {
      await ctx.db.patch("dataMigrationRegistry", current._id, {
        ...startedMigrationRegistry("clearTotals", now),
      });
    } else {
      await ctx.db.insert("dataMigrationRegistry", {
        key: METRIC_REBUILD_KEY,
        ...startedMigrationRegistry("clearTotals", now),
      });
    }
    await scheduleRebuildStep(ctx, 0);
    return { ...describeProgress(await loadMetricRebuild(ctx)), started: true };
  },
  returns: v.object({ ...progressFields, started: v.boolean() }),
});

export const rebuildProgress = internalQuery({
  args: {},
  handler: async (ctx) => describeProgress(await loadMetricRebuild(ctx)),
  returns: v.object(progressFields),
});

async function clearTotalsPage(ctx: MutationCtx): Promise<StepResult> {
  const rows = await ctx.db.query("crmMetricBuckets").take(CLEAR_PAGE_SIZE);
  await Promise.all(rows.map((row) => ctx.db.delete("crmMetricBuckets", row._id)));
  return {
    cursor: null,
    handled: rows.length,
    stage: rows.length < CLEAR_PAGE_SIZE ? "clearRecords" : "clearTotals",
  };
}

async function clearRecordsPage(ctx: MutationCtx): Promise<StepResult> {
  const rows = await ctx.db.query("crmMetricProjections").take(CLEAR_PAGE_SIZE);
  await Promise.all(rows.map((row) => ctx.db.delete("crmMetricProjections", row._id)));
  if (rows.length === CLEAR_PAGE_SIZE) {
    return { cursor: null, handled: rows.length, stage: "clearRecords" };
  }
  // Changes made since the start waited in the queue; from here on they can be counted.
  await scheduleMetricDirtyWorker(ctx);
  return { cursor: null, handled: rows.length, stage: FIRST_COUNT };
}

async function countPage(
  ctx: MutationCtx,
  source: MetricSourceType,
  cursor: string | null
): Promise<StepResult> {
  const page = await countSourcePage(ctx, source, cursor);
  return page.isDone
    ? { cursor: null, handled: page.processed, stage: `check:${source}` }
    : { cursor: page.continueCursor, handled: page.processed, stage: `count:${source}` };
}

async function checkPage(
  ctx: MutationCtx,
  source: MetricSourceType,
  cursor: string | null,
  generation: number
): Promise<StepResult> {
  const page = await dropGoneRecordsPage(ctx, source, cursor, CHECK_PAGE_SIZE);
  if (!page.isDone) {
    return { cursor: page.continueCursor, handled: page.processed, stage: `check:${source}` };
  }
  // The last source publishes the totals again.
  const { nextSourceType } = await markReconciliationSourceComplete(
    ctx,
    generation,
    METRIC_VERSION,
    source
  );
  return {
    cursor: null,
    handled: page.processed,
    stage: nextSourceType ? `count:${nextSourceType}` : "complete",
  };
}

async function runStage(ctx: MutationCtx, rebuild: Rebuild): Promise<StepResult> {
  if (rebuild.stage === "clearTotals") {
    return await clearTotalsPage(ctx);
  }
  if (rebuild.stage === "clearRecords") {
    return await clearRecordsPage(ctx);
  }
  const readiness = await loadMetricReadiness(ctx);
  if (!readiness || readiness.metricVersion !== METRIC_VERSION) {
    // A deploy changed what is counted, so every record is read once more.
    await beginMetricGeneration(ctx, readiness);
    return { cursor: null, handled: 0, stage: FIRST_COUNT };
  }
  const source = sourceOfStage(rebuild.stage);
  if (!source) {
    throw new Error(`Unknown stage of the stored totals rebuild: ${rebuild.stage}`);
  }
  return rebuild.stage.startsWith("count:")
    ? await countPage(ctx, source, rebuild.cursor)
    : await checkPage(ctx, source, rebuild.cursor, readiness.generation);
}

/** One page of the rebuild, stored together with where the next one starts. */
export const rebuildStep = internalMutation({
  args: { step: v.number() },
  handler: async (ctx, { step }) => {
    const rebuild = await loadMetricRebuild(ctx);
    if (!(rebuild && isMetricRebuildRunning(rebuild)) || rebuild.processed !== step) {
      return { handled: 0, skipped: true };
    }
    const { cursor, handled, stage } = await runStage(ctx, rebuild);
    const complete = stage === "complete";
    await ctx.db.patch("dataMigrationRegistry", rebuild._id, {
      converted: rebuild.converted + handled,
      processed: step + 1,
      ...migrationRegistryState(
        { cursor, legacyRemaining: 0, stage, status: complete ? "verified" : "running" },
        Date.now()
      ),
    });
    if (!complete) {
      await scheduleRebuildStep(ctx, step + 1);
    }
    return { handled, skipped: false };
  },
  returns: v.object({ handled: v.number(), skipped: v.boolean() }),
});
