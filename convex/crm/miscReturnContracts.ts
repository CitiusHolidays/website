import { v } from "convex/values";

export const expenseIdResultValidator = v.object({ id: v.id("expenseEntries") });
export const expenseAttachmentRecordResultValidator = v.union(
  v.null(),
  v.object({
    expenseId: v.id("expenseEntries"),
    fileName: v.string(),
    id: v.id("attachments"),
    mimeType: v.string(),
    storageId: v.string(),
  })
);

const shortcutValidator = v.object({
  dateLabel: v.string(),
  href: v.string(),
  id: v.string(),
  label: v.string(),
});
export const navShortcutListResultValidator = v.object({
  jobCards: v.array(shortcutValidator),
  proposals: v.array(shortcutValidator),
  queries: v.array(shortcutValidator),
  tickets: v.array(shortcutValidator),
});

const dueRowFields = {
  clientName: v.string(),
  code: v.string(),
  date: v.string(),
  href: v.string(),
  overdue: v.boolean(),
};
export const dueRowValidator = v.union(
  v.object({
    ...dueRowFields,
    destination: v.string(),
    id: v.union(v.id("jobCards"), v.id("travelBatches")),
    jobCardId: v.id("jobCards"),
    kind: v.literal("departure"),
  }),
  v.object({
    ...dueRowFields,
    destination: v.string(),
    id: v.id("queries"),
    kind: v.literal("query"),
  }),
  v.object({
    ...dueRowFields,
    balanceAmount: v.number(),
    id: v.id("invoices"),
    jobCode: v.string(),
    kind: v.literal("invoice"),
  })
);
export const dueGapValidator = v.union(v.literal("scanLimit"), v.literal("unreadableDate"));
export const dueSourceValidator = v.union(
  v.literal("departures"),
  v.literal("queries"),
  v.literal("invoices")
);
export const dueSoonResultValidator = v.object({
  complete: v.boolean(),
  gaps: v.array(dueGapValidator),
  moreExist: v.boolean(),
  rows: v.array(dueRowValidator),
  sources: v.array(dueSourceValidator),
});

export const reportsOverviewResultValidator = v.object({
  aggregateCoverage: v.object({
    bucketCount: v.number(),
    complete: v.boolean(),
    detailRowLimit: v.number(),
    dirty: v.object({
      hasPending: v.boolean(),
      oldestUpdatedAt: v.union(v.string(), v.null()),
    }),
    freshnessMinutes: v.number(),
    updatedAt: v.union(v.string(), v.null()),
  }),
  /** Which parts counted only the first `detailRowLimit` records, with more behind them. */
  cut: v.object({ headcount: v.boolean(), totals: v.boolean() }),
  locationHeadcount: v.array(v.object({ count: v.number(), id: v.string(), location: v.string() })),
  revenueByType: v.array(
    v.object({ count: v.number(), queryType: v.string(), revenue: v.number() })
  ),
  summary: v.object({
    confirmedOnly: v.boolean(),
    confirmedQueries: v.number(),
    confirmedRevenue: v.number(),
    lostQueries: v.number(),
    totalPipelineBudget: v.number(),
  }),
});

const searchReadinessDetailValidator = v.object({
  generation: v.number(),
  state: v.string(),
  updatedAt: v.union(v.number(), v.null()),
  version: v.union(v.number(), v.null()),
});
export const listSearchReadinessResultValidator = v.object({
  details: v.object({
    jobCards: searchReadinessDetailValidator,
    proposals: searchReadinessDetailValidator,
    queries: searchReadinessDetailValidator,
    travellers: searchReadinessDetailValidator,
  }),
  dirty: v.object({
    hasPending: v.boolean(),
    oldestUpdatedAt: v.union(v.number(), v.null()),
  }),
  errorSummary: v.null(),
  ready: v.boolean(),
  tables: v.object({
    jobCards: v.boolean(),
    proposals: v.boolean(),
    queries: v.boolean(),
    travellers: v.boolean(),
  }),
  version: v.number(),
});
