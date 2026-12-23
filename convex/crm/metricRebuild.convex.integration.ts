import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { seedEarlier } from "../seedClock.fixture";
import { type MetricHarness, metricHarness, NOW } from "./metric.fixture";
import { METRIC_VERSION } from "./metricAggregates";
import { METRIC_SOURCE_TYPES } from "./metricTypes";

const CONFIRM = { confirm: "clear and rebuild the stored totals" };
const { clearAndRebuildStoredTotals, rebuildProgress, rebuildStep } = internal.crm.metricRebuild;
/** Clearing twice, then counting and checking each kind of record, for less than a page of each. */
const SMALL_STEPS = 2 + 2 * METRIC_SOURCE_TYPES.length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const start = ({ t }: MetricHarness) => t.mutation(clearAndRebuildStoredTotals, CONFIRM);

/** Runs `count` steps by hand; nothing that is scheduled runs meanwhile. */
async function steps({ t }: MetricHarness, count: number, from = 0) {
  for (let step = from; step < from + count; step += 1) {
    await t.mutation(rebuildStep, { step });
  }
}

/** What a crash or a failed page leaves: nothing is scheduled any more. */
const loseScheduled = ({ t }: MetricHarness) =>
  t.run(async (ctx) => {
    for (const job of await ctx.db.system.query("_scheduled_functions").collect()) {
      if (job.state.kind === "pending") {
        await ctx.scheduler.cancel(job._id);
      }
    }
  });

async function seeded(invoices = 2) {
  const backToNow = seedEarlier();
  const h = metricHarness();
  const [admin, jobCardId] = await Promise.all([h.admin(), h.job(), h.expense(), h.enquiry()]);
  const ids: Id<"invoices">[] = [];
  for (let index = 0; index < invoices; index += 1) {
    ids.push(await h.invoice(jobCardId));
  }
  await h.recount();
  backToNow();
  const revenue = async () => {
    const { aggregateCoverage, summary } = await admin.query(
      api.crm.finance.getFinanceOverview,
      {}
    );
    return aggregateCoverage.complete ? summary.totalRevenue : "not ready";
  };
  return { admin, h, ids, jobCardId, revenue };
}

const clean = { duplicatePeriods: 0, examples: [], pendingChanges: false, wrongAmounts: 0 };

async function monthTotal(h: MetricHarness) {
  const month = await h.t.run(async (ctx) =>
    (await ctx.db.query("crmMetricBuckets").collect()).find(
      (row) => row.scope === "all" && row.periodType === "month"
    )
  );
  if (!month) {
    throw new Error("Fixture has no month");
  }
  return month;
}

describe("From each damaged start", () => {
  const damages = {
    "a month is missing": async (h) => {
      const month = await monthTotal(h);
      await h.t.run((ctx) => ctx.db.delete("crmMetricBuckets", month._id));
    },
    "a month is stored twice": async (h) => {
      const { _creationTime, _id, ...copy } = await monthTotal(h);
      await h.t.run(async (ctx) => {
        await ctx.db.insert("crmMetricBuckets", copy);
      });
    },
    "an amount is wrong": async (h) => {
      const month = await monthTotal(h);
      await h.t.run((ctx) =>
        ctx.db.patch("crmMetricBuckets", month._id, {
          values: { ...month.values, "invoices.expected": 500 },
        })
      );
    },
    "the record of a stored row is gone": async (h) => {
      await h.t.run(async (ctx) => {
        const jobCardId = await ctx.db.insert("jobCards", {
          clientName: "Gone",
          confirmedPax: 1,
          createdAt: NOW,
          createdBy: "admin",
          jobCode: "JC-GONE",
          status: "Open",
          updatedAt: NOW,
        });
        await ctx.db.insert("crmMetricProjections", {
          day: "2026-12-15",
          fingerprint: "gone",
          scopes: ["all"],
          sourceId: String(jobCardId),
          sourceType: "jobCards",
          updatedAt: NOW,
          values: { "jobCards.open": 1, "jobCards.total": 1 },
        });
        await ctx.db.delete("jobCards", jobCardId);
      });
    },
    "the totals have an old layout": async (h) => {
      await h.t.run(async (ctx) => {
        const rows = await Promise.all([
          ctx.db.query("crmMetricBuckets").collect(),
          ctx.db.query("crmMetricProjections").collect(),
          ctx.db.query("crmMetricPublications").collect(),
          ctx.db.query("crmMetricReadiness").collect(),
        ]);
        const [buckets, projections, publications, readiness] = rows;
        const old = { values: { invoiceCount: 2, revenue: 7 } };
        await Promise.all([
          ...buckets.map((row) => ctx.db.patch("crmMetricBuckets", row._id, old)),
          ...projections.map((row) =>
            ctx.db.patch("crmMetricProjections", row._id, { ...old, scopes: ["organisation"] })
          ),
          ...publications.map((row) =>
            ctx.db.patch("crmMetricPublications", row._id, { metricVersion: METRIC_VERSION - 1 })
          ),
          ...readiness.map((row) =>
            ctx.db.patch("crmMetricReadiness", row._id, {
              lastCompletedMetricVersion: METRIC_VERSION - 1,
              metricVersion: METRIC_VERSION - 1,
            })
          ),
        ]);
      });
    },
  } satisfies Record<string, (h: MetricHarness) => Promise<void>>;

  test.each(Object.entries(damages))(
    "when %s, the totals are right again",
    async (_name, damage) => {
      const { h, revenue } = await seeded();
      await damage(h);
      const records = () =>
        h.t.run((ctx) =>
          Promise.all(
            (["expenseEntries", "invoices", "jobCards", "queries"] as const).map((table) =>
              ctx.db.query(table).collect()
            )
          )
        );
      const before = await records();
      expect(await start(h)).toMatchObject({ started: true, state: "running" });
      await h.settle();
      expect(await h.audit()).toMatchObject(clean);
      expect(await revenue()).toBe(1000);
      expect(await records()).toEqual(before);
    }
  );

  test("an ordinary forced recount does not mend a wrong amount", async () => {
    const { h } = await seeded();
    await damages["an amount is wrong"](h);
    await h.recount({ force: true });
    expect((await h.audit()).wrongAmounts).toBe(1);
  });
});

describe("Refusals", () => {
  test.each([{}, { confirm: "" }, { confirm: "yes" }, { confirm: "Clear and rebuild" }])(
    "%o changes nothing and says what to type",
    async (args) => {
      const { h, revenue } = await seeded();
      const stored = () => h.t.run((ctx) => ctx.db.query("crmMetricBuckets").collect());
      const before = await stored();
      await expect(h.t.mutation(clearAndRebuildStoredTotals, args)).rejects.toThrow(
        CONFIRM.confirm
      );
      await h.settle();
      expect(await stored()).toEqual(before);
      expect(await revenue()).toBe(1000);
      expect(await h.t.query(rebuildProgress, {})).toMatchObject({ state: "never started" });
    }
  );

  test("two starts at once make one rebuild", async () => {
    const { h, revenue } = await seeded();
    const answers = await Promise.all([start(h), start(h)]);
    expect(answers.map(({ started }) => started).sort()).toEqual([false, true]);
    await h.settle();
    expect(await h.t.query(rebuildProgress, {})).toMatchObject({
      sourcesDone: METRIC_SOURCE_TYPES.length,
      state: "finished",
      steps: SMALL_STEPS,
    });
    expect(await h.audit()).toMatchObject(clean);
    expect(await revenue()).toBe(1000);
  });

  test("it does not start beside a recount or its sweep, and says when it can", async () => {
    const { h } = await seeded();
    const { generation } = await h.t.mutation(internal.crm.metricAggregates.reconcileAll, {
      force: true,
    });
    await expect(start(h)).rejects.toThrow("2026-12-15T07:00:00.000Z");
    const page = {
      cursor: null,
      generation,
      metricVersion: METRIC_VERSION,
      sourceType: METRIC_SOURCE_TYPES[0],
    };
    await h.t.mutation(internal.crm.metricAggregates.reconcileSourcePage, page);
    await h.t.mutation(internal.crm.metricAggregates.sweepProjectionPage, page);
    await expect(start(h)).rejects.toThrow("is running");
    await loseScheduled(h);
    // A step ran up to 1 ms after this frozen clock.
    vi.setSystemTime(NOW + 60 * 60 * 1000 + 1);
    expect(await start(h)).toMatchObject({ started: true });
    // A page of the stopped recount that still arrives counts nothing.
    expect(
      await h.t.mutation(internal.crm.metricAggregates.reconcileSourcePage, page)
    ).toMatchObject({ processed: 0, stale: true });
    await h.settle();
    expect(await h.audit()).toMatchObject(clean);
  });

  test("no recount starts beside it, forced or not", async () => {
    const { h, revenue } = await seeded();
    await start(h);
    await steps(h, 4);
    for (const force of [false, true]) {
      expect(
        await h.t.mutation(internal.crm.metricAggregates.reconcileAll, { force })
      ).toMatchObject({ alreadyRunning: true });
    }
    await h.settle();
    expect(await h.t.query(rebuildProgress, {})).toMatchObject({ steps: SMALL_STEPS });
    expect(await revenue()).toBe(1000);
  });
});

describe("Whether the forced recount of a release ended", () => {
  const { recountProgress, reconcileAll, reconcileSourcePage, sweepProjectionPage } =
    internal.crm.metricAggregates;

  test("one that broke off half way never reads as finished, and a new one mends it", async () => {
    const h = metricHarness();
    const progress = () => h.t.query(recountProgress, {});
    expect(await progress()).toEqual({
      generation: 0,
      lastStepAt: null,
      sourcesDone: 0,
      sourcesTotal: 10,
      state: "never started",
    });
    const backToNow = seedEarlier();
    await Promise.all([h.job(), h.expense(), h.enquiry()]);
    await h.recount();
    backToNow();
    expect(await progress()).toMatchObject({ generation: 1, sourcesDone: 10, state: "finished" });

    const { generation } = await h.t.mutation(reconcileAll, { force: true });
    expect(await progress()).toEqual({
      generation,
      lastStepAt: "2026-12-15T06:00:00.000Z",
      sourcesDone: 0,
      sourcesTotal: 10,
      state: "running",
    });
    const page = {
      cursor: null,
      generation,
      metricVersion: METRIC_VERSION,
      sourceType: METRIC_SOURCE_TYPES[0],
    };
    await h.t.mutation(reconcileSourcePage, page);
    await h.t.mutation(sweepProjectionPage, page);
    await loseScheduled(h);
    expect(await progress()).toMatchObject({ sourcesDone: 1, state: "running" });
    expect(await h.t.mutation(reconcileAll, { force: true })).toMatchObject({
      alreadyRunning: true,
    });

    // A step ran up to 1 ms after this frozen clock.
    vi.setSystemTime(NOW + 60 * 60 * 1000 + 1);
    // What the release step used to rely on: both look as if it had ended.
    expect(await h.t.mutation(reconcileAll, {})).toMatchObject({ alreadyRunning: false });
    expect(await h.audit()).toMatchObject(clean);
    await h.settle();
    expect(await progress()).toMatchObject({ generation, sourcesDone: 1, state: "stopped" });

    expect(await h.recount({ force: true })).toEqual({
      alreadyRunning: false,
      generation: generation + 1,
      scheduled: 1,
    });
    expect(await progress()).toMatchObject({
      generation: generation + 1,
      sourcesDone: 10,
      state: "finished",
    });
    expect(await h.audit()).toMatchObject(clean);
  });

  test("a recount under older rules does not count as one", async () => {
    const h = metricHarness();
    await h.recount();
    await h.t.run(async (ctx) => {
      const readiness = await ctx.db.query("crmMetricReadiness").unique();
      if (readiness) {
        await ctx.db.patch("crmMetricReadiness", readiness._id, {
          metricVersion: METRIC_VERSION - 1,
        });
      }
    });
    expect(await h.t.query(recountProgress, {})).toMatchObject({ state: "never started" });
  });
});

describe("Stopping and going on", () => {
  test("after any step, the same command goes on from there", async () => {
    const { h, revenue } = await seeded(45);
    const expected = SMALL_STEPS + 2;
    for (let stopAfter = 0; stopAfter < expected; stopAfter += 1) {
      await start(h);
      await steps(h, stopAfter);
      await loseScheduled(h);
      await h.settle();
      expect(await h.t.query(rebuildProgress, {})).toMatchObject({
        state: "running",
        steps: stopAfter,
      });
      expect(await revenue()).toBe("not ready");
      expect(await start(h)).toMatchObject({ started: false, steps: stopAfter });
      await h.settle();
      expect(await h.t.query(rebuildProgress, {})).toMatchObject({
        state: "finished",
        steps: expected,
      });
      expect(await h.audit()).toMatchObject(clean);
      expect(await revenue()).toBe(22_500);
    }
  });

  test("the 15 minute job goes on with one that stopped, but never starts one", async () => {
    const { h, revenue } = await seeded();
    await h.recount();
    expect(await h.t.query(rebuildProgress, {})).toMatchObject({ state: "never started" });
    await start(h);
    await steps(h, 5);
    await loseScheduled(h);
    await h.recount();
    expect(await revenue()).toBe(1000);
    await h.recount();
    expect(await h.t.query(rebuildProgress, {})).toMatchObject({ steps: SMALL_STEPS });
  });

  test("a deploy that changes what is counted makes it count from the first record", async () => {
    const { h, revenue } = await seeded();
    await start(h);
    await steps(h, 9);
    await h.t.run(async (ctx) => {
      const readiness = await ctx.db.query("crmMetricReadiness").unique();
      if (readiness) {
        await ctx.db.patch("crmMetricReadiness", readiness._id, {
          metricVersion: METRIC_VERSION - 1,
        });
      }
    });
    await h.settle();
    expect(await h.t.query(rebuildProgress, {})).toMatchObject({ steps: 9 + 1 + SMALL_STEPS - 2 });
    expect(await h.audit()).toMatchObject(clean);
    expect(await revenue()).toBe(1000);
  });
});

describe("Records saved while it runs", () => {
  /** Tells the totals about a change and lets their worker run, as every save does. */
  const saved = async ({ t }: MetricHarness, id: Id<"invoices">) => {
    await t.mutation(internal.crm.metricAggregates.enqueueDirtySources, {
      sourceIds: [id],
      sourceType: "invoices",
    });
    await t.mutation(internal.crm.metricAggregates.processDirtyUnit, {});
  };
  const change = {
    changed: async ({ h }, id) => {
      await h.t.run((ctx) => ctx.db.patch("invoices", id, { expectedAmount: 800 }));
      return id;
    },
    created: ({ h, jobCardId }) => h.invoice(jobCardId, { expectedAmount: 300 }),
    deleted: async ({ h }, id) => {
      await h.t.run((ctx) => ctx.db.delete("invoices", id));
      return id;
    },
  } satisfies Record<
    string,
    (context: Awaited<ReturnType<typeof seeded>>, id: Id<"invoices">) => Promise<Id<"invoices">>
  >;
  const right = { changed: 45 * 500 + 300, created: 45 * 500 + 300, deleted: 44 * 500 };

  // The first Invoice is on the first of three pages and the last one on the third, so the steps
  // cover a save before and after the page that counts it.
  test.each([
    ["changed", 0],
    ["changed", 44],
    ["created", 0],
    ["deleted", 0],
    ["deleted", 44],
  ] as const)("an Invoice %s (place %i) at any step is counted once", async (kind, place) => {
    const lastInvoiceStep = 2 + 2 * (METRIC_SOURCE_TYPES.indexOf("invoices") + 1) + 2;
    for (let at = 0; at <= lastInvoiceStep; at += 1) {
      const context = await seeded(45);
      const { h, ids, revenue } = context;
      await start(h);
      await steps(h, at);
      await saved(h, await change[kind](context, ids[place]));
      expect(await revenue()).toBe("not ready");
      await h.settle();
      expect(await h.audit()).toMatchObject(clean);
      expect(await revenue()).toBe(right[kind]);
    }
  });

  test("while totals are deleted, changes wait in the queue", async () => {
    const context = await seeded();
    const { h, ids } = context;
    await start(h);
    await steps(h, 1);
    await saved(h, await change.changed(context, ids[0]));
    await h.t.mutation(internal.crm.metricAggregates.syncEntity, {
      sourceId: ids[1],
      sourceType: "invoices",
    });
    await h.t.mutation(internal.crm.metricAggregates.syncJobInvoicePage, {
      cursor: null,
      jobCardId: context.jobCardId,
    });
    const { buckets, waiting } = await h.t.run(async (ctx) => ({
      buckets: await ctx.db.query("crmMetricBuckets").collect(),
      waiting: await ctx.db.query("crmMetricDirty").collect(),
    }));
    expect(buckets).toEqual([]);
    expect(waiting.map(({ kind }) => kind).sort()).toEqual(["jobContext", "source", "source"]);
    expect((await h.audit()).pendingChanges).toBe(true);
    await h.settle();
    expect(await h.audit()).toMatchObject(clean);
  });
});

test("every reader says the totals are not ready, and shows no part of them, until it ends", async () => {
  const { admin, h, jobCardId } = await seeded();
  const paginationOpts = { cursor: null, numItems: 10 };
  const read = async () => {
    const [summary, coverage, finance, pnl, reports, ticketing, stageTotals, rooms, capacity] =
      await Promise.all([
        admin.query(api.crm.dashboard.getPortalSummary, { referenceNow: NOW }),
        admin.query(api.crm.dashboard.getPortalMetricCoverage, { referenceNow: NOW }),
        admin.query(api.crm.finance.getFinanceOverview, {}),
        admin.query(api.crm.finance.listFinancePnl, { paginationOpts }),
        admin.query(api.crm.reports.overview, {}),
        admin.query(api.crm.ticketing.dashboard, { referenceNow: NOW }),
        admin.query(api.crm.queries.stageTotals, { pipeline: "sales" }),
        admin.query(api.crm.travellers.getRoomCountSummary, {
          jobCardPageComplete: true,
          visibleJobCardIds: [jobCardId],
        }),
        admin.query(api.crm.workflowNudges.getCapacityOverview, {}),
      ]);
    const lost = stageTotals.stages.find(({ stage }) => stage === "Lost")?.total;
    return {
      capacity: [capacity.aggregateCoverage.complete, capacity.counts.activeJobCards],
      coverage: [coverage.complete, coverage.state],
      finance: [finance.aggregateCoverage.complete, finance.summary.totalRevenue],
      pnl: pnl.page.length,
      reports: reports.aggregateCoverage.complete,
      rooms: rooms.complete,
      stages: lost?.status === "available" ? lost.count : lost?.reason,
      summary: summary.aggregateCoverage.complete,
      ticketing: ticketing.aggregateCoverage.complete,
    };
  };
  const ready = {
    capacity: [true, 1],
    coverage: [true, "ready"],
    finance: [true, 1000],
    pnl: 1,
    reports: true,
    rooms: true,
    stages: 0,
    summary: true,
    ticketing: true,
  };
  const notReady = {
    capacity: [false, 0],
    coverage: [false, "reconciling"],
    finance: [false, 0],
    pnl: 0,
    reports: false,
    rooms: false,
    stages: "countsNotReady",
    summary: false,
    ticketing: false,
  };
  expect(await read()).toEqual(ready);
  await start(h);
  for (let step = 0; step < SMALL_STEPS; step += 1) {
    expect(await read()).toEqual(notReady);
    await steps(h, 1, step);
  }
  expect(await read()).toEqual(ready);
});

test("each step handles one page, however much is stored", async () => {
  const { h } = await seeded(45);
  await h.t.run(async (ctx) => {
    const old: Omit<Doc<"crmMetricBuckets">, "_creationTime" | "_id"> = {
      periodKey: "2020-01",
      periodType: "month",
      scope: "old",
      updatedAt: NOW,
      values: { "invoices.expected": 1 },
    };
    await Promise.all(
      Array.from({ length: 450 }, (_, index) =>
        ctx.db.insert("crmMetricBuckets", { ...old, scope: `old:${index}` })
      )
    );
  });
  await start(h);
  const handled: number[] = [];
  for (let step = 0; ; step += 1) {
    const result = await h.t.mutation(rebuildStep, { step });
    if (result.skipped) {
      break;
    }
    handled.push(result.handled);
  }
  // 450 old totals and this fixture's own take three pages, 45 Invoices take three.
  expect(handled.slice(0, 2)).toEqual([200, 200]);
  expect(handled).toHaveLength(SMALL_STEPS + 2 + 2);
  expect(Math.max(...handled)).toBe(200);
  expect(await h.audit()).toMatchObject({ duplicatePeriods: 0, wrongAmounts: 0 });
});
