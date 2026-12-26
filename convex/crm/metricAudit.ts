import { type Infer, v } from "convex/values";
import { internal } from "../_generated/api";
import { type ActionCtx, internalAction, internalQuery } from "../_generated/server";
import { mergeValues, monthKey } from "./metricProjection";
import { isMetricRebuildRunning, loadMetricRebuild } from "./metricRebuildState";
import type { MetricValues } from "./metricTypes";

const PAGE_SIZE = 500;
const MAX_REPORTED = 50;
/** Amounts are added up in a different order here, so the last decimals may differ. */
const SAME_AMOUNT = 0.005;

const periodValidator = v.object({
  periodKey: v.string(),
  periodType: v.union(v.literal("day"), v.literal("month")),
  scope: v.string(),
  values: v.record(v.string(), v.number()),
});
type Period = Infer<typeof periodValidator>;

const pageArgs = { cursor: v.union(v.string(), v.null()) };
const pageValidator = v.object({
  cursor: v.string(),
  isDone: v.boolean(),
  periods: v.array(periodValidator),
  rows: v.number(),
});
type Page = Infer<typeof pageValidator>;

function periodId({ periodKey, periodType, scope }: Omit<Period, "values">) {
  return [scope, periodType, periodKey].join(" ");
}

function addPeriod(totals: Map<string, Period>, period: Period) {
  const id = periodId(period);
  const known = totals.get(id);
  if (known) {
    mergeValues(known.values, period.values);
  } else {
    totals.set(id, { ...period, values: { ...period.values } });
  }
}

/** A page of the totals the Staff Workspace shows. */
export const storedPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db.query("crmMetricBuckets").paginate({ cursor, numItems: PAGE_SIZE });
    return {
      cursor: page.continueCursor,
      isDone: page.isDone,
      periods: page.page.map(({ periodKey, periodType, scope, values }) => ({
        periodKey,
        periodType,
        scope,
        values,
      })),
      rows: page.page.length,
    };
  },
  returns: pageValidator,
});

/** What each record of a page adds to those totals, added up per scope and period. */
export const recordedPage = internalQuery({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const page = await ctx.db
      .query("crmMetricProjections")
      .paginate({ cursor, numItems: PAGE_SIZE });
    const totals = new Map<string, Period>();
    for (const { day, scopes, values } of page.page) {
      for (const scope of scopes) {
        addPeriod(totals, { periodKey: day, periodType: "day", scope, values });
        addPeriod(totals, { periodKey: monthKey(day), periodType: "month", scope, values });
      }
    }
    return {
      cursor: page.continueCursor,
      isDone: page.isDone,
      periods: [...totals.values()],
      rows: page.page.length,
    };
  },
  returns: pageValidator,
});

/** Changes or a rebuild not yet finished, which would show up as differences. */
export const hasPendingChanges = internalQuery({
  args: {},
  handler: async (ctx) =>
    Boolean(await ctx.db.query("crmMetricDirty").withIndex("by_updatedAt").first()) ||
    isMetricRebuildRunning(await loadMetricRebuild(ctx)),
  returns: v.boolean(),
});

async function readTotals(
  readPage: (cursor: string | null) => Promise<Page>,
  cursor: string | null = null,
  totals = new Map<string, Period>(),
  seen = 0
): Promise<{ rows: number; totals: Map<string, Period> }> {
  const page = await readPage(cursor);
  for (const period of page.periods) {
    addPeriod(totals, period);
  }
  const rows = seen + page.rows;
  return page.isDone ? { rows, totals } : await readTotals(readPage, page.cursor, totals, rows);
}

function differences(stored: Map<string, Period>, recorded: Map<string, Period>) {
  const none: MetricValues = {};
  return [...new Set([...stored.keys(), ...recorded.keys()])].sort().flatMap((period) => {
    const shown = stored.get(period)?.values ?? none;
    const correct = recorded.get(period)?.values ?? none;
    return [...new Set([...Object.keys(shown), ...Object.keys(correct)])]
      .sort()
      .flatMap((metric) =>
        Math.abs((shown[metric] ?? 0) - (correct[metric] ?? 0)) > SAME_AMOUNT
          ? [{ correct: correct[metric] ?? 0, metric, period, shown: shown[metric] ?? 0 }]
          : []
      );
  });
}

const resultValidator = v.object({
  duplicatePeriods: v.number(),
  examples: v.array(
    v.object({
      correct: v.number(),
      metric: v.string(),
      period: v.string(),
      shown: v.number(),
    })
  ),
  pendingChanges: v.boolean(),
  records: v.number(),
  storedPeriods: v.number(),
  wrongAmounts: v.number(),
});

async function compare(ctx: ActionCtx): Promise<Infer<typeof resultValidator>> {
  const [pendingBefore, stored, recorded] = await Promise.all([
    ctx.runQuery(internal.crm.metricAudit.hasPendingChanges, {}),
    readTotals((cursor) => ctx.runQuery(internal.crm.metricAudit.storedPage, { cursor })),
    readTotals((cursor) => ctx.runQuery(internal.crm.metricAudit.recordedPage, { cursor })),
  ]);
  const found = differences(stored.totals, recorded.totals);
  return {
    // Two stored rows for one period make the page that reads it fail.
    duplicatePeriods: stored.rows - stored.totals.size,
    examples: found.slice(0, MAX_REPORTED),
    pendingChanges:
      pendingBefore || (await ctx.runQuery(internal.crm.metricAudit.hasPendingChanges, {})),
    records: recorded.rows,
    storedPeriods: stored.rows,
    wrongAmounts: found.length,
  };
}

/**
 * Reads every stored total and says which do not match their records. It changes nothing.
 * Records saved while it runs can look like differences, so run it again before believing one.
 */
export const compareStoredTotals = internalAction({
  args: {},
  handler: compare,
  returns: resultValidator,
});
