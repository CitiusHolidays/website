import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  CONTRACTING_PIPELINE_COLUMNS,
  resolveContractingPipelineColumn,
} from "./contractingPipelinePolicy";
import {
  CLOSED_SALES_STATUSES,
  COSTING_STATUSES,
  type LIST_SETS,
  listSet,
  QUERY_SET_LANES,
} from "./figureLists";
import { canCreateJobCardFromConfirmedQuery } from "./jobCardNotifications";
import {
  canSeeQueryRecord,
  optionalIsoTimestamp,
  PERMISSIONS,
  type PortalAccess,
  publicQuery,
  requireAnyPermission,
} from "./lib";
import { assertListSearchReady } from "./listSearch";
import { aggregateMetric, loadMetricTotals } from "./metricAggregates";
import { hasPendingMetricSource } from "./metricDirty";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  applyCrmDateIndexRange,
  CRM_LIST_MAX_ROWS_READ,
  type CrmDateRange,
  compactPageItems,
  mapInBoundedBatches,
  paginateRanges,
} from "./paginationPolicy";
import { queryActionFlags } from "./queryActions";
import { QUERY_COMMERCIAL_PROJECTION_VERSION } from "./queryCommercialProjection";
import { isInLane, laneRanges, readsDepartment } from "./queryLanes";
import { LEAD_STAGES, type LeadStage } from "./queryValidators";
import { assertReferenceDate, isCalendarDate, shiftCalendarDate } from "./referenceTimePolicy";
import type { StageTotal } from "./returnContracts";
import {
  resolveSalesPipelineStage,
  SALES_PIPELINE_BOARD_STAGES,
  type SalesPipelineBoardStage,
} from "./salesPipelinePolicy";

const STAGE_TOTAL_ROW_LIMIT = 500;

/** The rule the stage totals count by: rows without a Lead Stage belong to one all the same. */
function isInLeadStage(row: Doc<"queries">, leadStage: string | undefined) {
  return leadStage === undefined || resolveSalesPipelineStage(row) === leadStage;
}

async function requireQueryReader(ctx: QueryCtx) {
  return await requireAnyPermission(ctx, [
    PERMISSIONS.VIEW_QUERIES,
    PERMISSIONS.VIEW_CONTRACTING,
    PERMISSIONS.VIEW_JOB_CARDS,
  ]);
}

function queryCommercialProjection(
  row: Parameters<typeof publicQuery>[0] &
    Pick<
      Doc<"queries">,
      | "acceptedProposalId"
      | "commercialProjectionState"
      | "commercialProjectionVersion"
      | "jobCardPreview"
      | "proposalDocumentPreview"
      | "proposalPreview"
    >
) {
  const ready =
    row.commercialProjectionState === "ready" &&
    row.commercialProjectionVersion === QUERY_COMMERCIAL_PROJECTION_VERSION;
  return {
    acceptedProposalId: ready ? (row.acceptedProposalId ?? null) : null,
    commercialProjectionState: ready ? ("ready" as const) : ("preparing" as const),
    jobCardCode: ready ? (row.jobCardPreview?.jobCardCode ?? null) : null,
    jobCardId: ready ? (row.jobCardPreview?.jobCardId ?? null) : null,
    proposalDocument:
      ready && row.proposalDocumentPreview
        ? {
            fileName: row.proposalDocumentPreview.fileName,
            proposalId: row.proposalDocumentPreview.proposalId,
            uploadedAt: row.proposalDocumentPreview.uploadedAt
              ? new Date(row.proposalDocumentPreview.uploadedAt).toISOString()
              : null,
          }
        : null,
    proposalPreview:
      ready && row.proposalPreview
        ? {
            ...row.proposalPreview,
            handedOffRevision: row.proposalPreview.handedOffRevision ?? null,
            proposalRevision: row.proposalPreview.proposalRevision ?? 1,
          }
        : null,
  };
}

export function projectQueryListRow(row: Parameters<typeof publicQuery>[0]) {
  const query = publicQuery(row);
  return {
    approxMargin: query.approxMargin,
    batchingNotes: query.batchingNotes,
    budgetAmount: query.budgetAmount,
    clientName: query.clientName,
    confirmedAt: query.confirmedAt,
    contractingAirlinesCost: query.contractingAirlinesCost,
    contractingLandCost: query.contractingLandCost,
    contractingOwnerId: query.contractingOwnerId,
    contractingOwnerName: query.contractingOwnerName,
    contractingStageChangedAt: optionalIsoTimestamp(row.contractingStageChangedAt),
    contractingStatus: query.contractingStatus,
    contractingVisaCost: query.contractingVisaCost,
    createdAt: query.createdAt,
    destination: query.destination,
    id: query.id,
    leadStage: query.leadStage,
    lostReason: query.lostReason,
    notes: query.notes,
    paxCount: query.paxCount,
    queryCode: query.queryCode,
    queryType: query.queryType,
    salesOwnerName: query.salesOwnerName,
    salesStageChangedAt: optionalIsoTimestamp(row.salesStageChangedAt),
    salesStatus: query.salesStatus,
    submittedToContractingAt: query.submittedToContractingAt,
    ticketingOwnerId: query.ticketingOwnerId,
    ticketingOwnerName: query.ticketingOwnerName,
    ticketingScope: query.ticketingScope,
    travelEndDate: query.travelEndDate,
    travelInBatches: query.travelInBatches,
    travelStartDate: query.travelStartDate,
    travelType: query.travelType,
  };
}

export function buildQueryListSource(
  ctx: QueryCtx,
  args: {
    contractingStatus?: string;
    createdAtFrom?: number;
    createdAtTo?: number;
    /** Only for a stage whose every row has it stored; see `hasOnlyStoredStage`. */
    leadStage?: string;
    needsJobCard?: boolean;
    queryType?: string;
    salesStatus?: string;
  },
  search?: string
) {
  if (search) {
    return ctx.db
      .query("queries")
      .withSearchIndex("search_list", (q) => q.search("listSearchText", search));
  }
  if (args.needsJobCard) {
    return ctx.db
      .query("queries")
      .withIndex("by_salesStatus_and_jobCardId_and_createdAt", (q) =>
        applyCrmCreatedAtIndexRange(
          q.eq("salesStatus", "Order Confirmed").eq("jobCardPreview.jobCardId", undefined),
          args
        )
      )
      .order("desc");
  }
  if (args.contractingStatus) {
    return ctx.db
      .query("queries")
      .withIndex("by_contractingStatus_and_createdAt", (q) =>
        applyCrmCreatedAtIndexRange(
          // SAFETY: contractingStatus is validated by the public query validator before reaching here.
          q.eq("contractingStatus", args.contractingStatus as Doc<"queries">["contractingStatus"]),
          args
        )
      )
      .order("desc");
  }
  if (args.leadStage) {
    return ctx.db
      .query("queries")
      .withIndex("by_leadStage_and_createdAt", (q) =>
        applyCrmCreatedAtIndexRange(
          // SAFETY: leadStage is validated by the public query validator before reaching here.
          q.eq("leadStage", args.leadStage as Doc<"queries">["leadStage"]),
          args
        )
      )
      .order("desc");
  }
  if (args.salesStatus) {
    return ctx.db
      .query("queries")
      .withIndex("by_salesStatus_and_createdAt", (q) =>
        applyCrmCreatedAtIndexRange(
          // SAFETY: salesStatus is validated by the public query validator before reaching here.
          q.eq("salesStatus", args.salesStatus as Doc<"queries">["salesStatus"]),
          args
        )
      )
      .order("desc");
  }
  if (args.queryType) {
    return ctx.db
      .query("queries")
      .withIndex("by_queryType_createdAt", (q) =>
        applyCrmCreatedAtIndexRange(
          // SAFETY: queryType is validated by the public query validator before reaching this index builder.
          q.eq("queryType", args.queryType as Doc<"queries">["queryType"]),
          args
        )
      )
      .order("desc");
  }
  return ctx.db
    .query("queries")
    .withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args))
    .order("desc");
}

/**
 * Whether the stage can be read straight from its index. An older row may have no Lead Stage, or the
 * retired "Closed", and still belong to a stage: while one exists, the list has to look at every row.
 */
async function hasOnlyStoredStage(ctx: QueryCtx, leadStage: string) {
  const hasRow = async (stage: "Closed" | undefined) =>
    (await ctx.db
      .query("queries")
      .withIndex("by_leadStage_and_createdAt", (q) => q.eq("leadStage", stage))
      .first()) !== null;
  return !((await hasRow(undefined)) || (leadStage === "Lost" && (await hasRow("Closed"))));
}

/**
 * `jobCardPreview` is a copy and can be missing on older rows. The Job Card itself decides, as it
 * does when creation refuses a second one.
 */
async function withoutJobCards(ctx: QueryCtx, rows: Doc<"queries">[]) {
  return compactPageItems(
    await mapInBoundedBatches(rows, async (row) => {
      const jobCard = await ctx.db
        .query("jobCards")
        .withIndex("by_queryId", (q) => q.eq("queryId", row._id))
        .first();
      return jobCard ? null : row;
    })
  );
}

/** The most orders a count of the Job Card queue walks. */
const JOB_CARD_QUEUE_WALK_LIMIT = 100;

/**
 * The orders the Job Card queue page lists for this reader, newest first. `complete: false` means the
 * walk stopped before the last one, so there may be more.
 */
export async function readJobCardQueue(
  ctx: QueryCtx,
  access: PortalAccess,
  created: { createdAtFrom?: number; createdAtTo?: number }
) {
  const rows = await buildQueryListSource(ctx, { ...created, needsJobCard: true }).take(
    JOB_CARD_QUEUE_WALK_LIMIT + 1
  );
  const readable = rows
    .slice(0, JOB_CARD_QUEUE_WALK_LIMIT)
    .filter((row) => canSeeQueryRecord(access, row));
  return {
    complete: rows.length <= JOB_CARD_QUEUE_WALK_LIMIT,
    rows: await withoutJobCards(ctx, readable),
  };
}

interface QueryListFilters {
  contractingStatus?: string;
  createdAtFrom?: number;
  createdAtTo?: number;
  historyScope?: "active" | "lost";
  leadStage?: string;
  queryType?: string;
  salesStatus?: string;
  search?: string;
  show?: keyof typeof LIST_SETS.queries;
}

/** One Queries list row, exactly as `listPage` returns it. */
export function toQueryListRow(row: Doc<"queries">) {
  return {
    ...projectQueryListRow(row),
    attachmentCount: row.attachmentCount ?? row.attachmentPreview?.length ?? 0,
    attachments: (row.attachmentPreview ?? []).map((attachment) => ({
      ...attachment,
      createdAt: new Date(attachment.createdAt).toISOString(),
    })),
    ...queryCommercialProjection(row),
  };
}

/** The conditions the index range of a source does not carry. */
function filterQueryList(
  source: ReturnType<typeof buildQueryListSource>,
  args: QueryListFilters & { needsJobCard?: boolean },
  search: string | undefined
) {
  const { leadStage } = args;
  let rows = source;
  if (args.historyScope) {
    rows = rows.filter((q) =>
      args.historyScope === "lost"
        ? q.eq(q.field("salesStatus"), "Order Lost")
        : q.neq(q.field("salesStatus"), "Order Lost")
    );
  }
  if (args.show && args.show !== "costing" && args.show !== "toCost") {
    rows = rows.filter((q) =>
      q.and(...CLOSED_SALES_STATUSES.map((status) => q.neq(q.field("salesStatus"), status)))
    );
  }
  // The search index cannot carry the queue's own conditions.
  if (search && args.needsJobCard) {
    rows = rows.filter((q) =>
      q.and(
        q.eq(q.field("salesStatus"), "Order Confirmed"),
        q.eq(q.field("jobCardPreview"), undefined)
      )
    );
  }
  rows = applyCrmCursorFilters(rows, {
    createdAtFrom: search ? args.createdAtFrom : undefined,
    createdAtTo: search ? args.createdAtTo : undefined,
    equals: {
      contractingStatus: args.contractingStatus,
      queryType: args.queryType,
      salesStatus: args.salesStatus,
    },
  });
  // The database passes on every row that may be in the stage; `isInLeadStage` decides.
  return leadStage
    ? rows.filter((q) =>
        q.or(
          q.eq(q.field("leadStage"), leadStage),
          q.eq(q.field("leadStage"), undefined),
          q.and(leadStage === "Lost", q.eq(q.field("leadStage"), "Closed"))
        )
      )
    : rows;
}

/** A set can be one person's work; then it is also decided by whose the query is. */
function isInShownSet(access: PortalAccess, row: Doc<"queries">, show: QueryListFilters["show"]) {
  const lane = setLane(show);
  return (
    (listSet("queries", show)?.holds(row, "") ?? true) && (!lane || isInLane(access, row, lane))
  );
}

function setLane(show: QueryListFilters["show"]) {
  return show && show !== "active" && show !== "costing" ? QUERY_SET_LANES[show] : undefined;
}

/** Where the list is read from: one source, or several ranges of an index for some sets. */
function queryListSources(
  ctx: QueryCtx,
  access: PortalAccess,
  args: QueryListFilters & { needsJobCard?: boolean }
) {
  const lane = setLane(args.show);
  const isNarrowed = Boolean(args.search || args.needsJobCard);
  if (lane && !(isNarrowed || readsDepartment(access))) {
    return laneRanges(ctx, access, lane, args);
  }
  // Queries that wait in Contracting have one of two statuses, each with an index range of its own.
  const waits = args.show === "costing" || args.show === "toCost";
  const statuses =
    waits && !(isNarrowed || args.contractingStatus) ? COSTING_STATUSES : [args.contractingStatus];
  return statuses.map((contractingStatus) =>
    buildQueryListSource(ctx, { ...args, contractingStatus }, args.search)
  );
}

export async function handleQueryListPage(
  ctx: QueryCtx,
  args: QueryListFilters & {
    needsJobCard?: boolean;
    paginationOpts: { numItems: number; cursor: string | null };
  }
) {
  const access = await requireQueryReader(ctx);
  const search = args.search?.trim();
  await assertListSearchReady(ctx, "queries", search);
  const { leadStage } = args;
  // A lost Query keeps the contracting status it had, so the archive does not ask for this one.
  const contractingStatus =
    args.historyScope === "lost" && args.contractingStatus === "Order Lost"
      ? undefined
      : args.contractingStatus;
  const readsStageIndex = Boolean(
    leadStage &&
      !(search || args.needsJobCard || contractingStatus) &&
      (await hasOnlyStoredStage(ctx, leadStage))
  );
  const sources = queryListSources(ctx, access, {
    ...args,
    contractingStatus,
    leadStage: readsStageIndex ? leadStage : undefined,
    search,
  });
  const ranges = sources.map((source) =>
    filterQueryList(source, { ...args, contractingStatus }, search)
  );
  const sourcePage = await paginateRanges(ranges, args.paginationOpts);
  const readableRows = sourcePage.page.filter(
    (row) =>
      canSeeQueryRecord(access, row) &&
      isInLeadStage(row, leadStage) &&
      isInShownSet(access, row, args.show)
  );
  const visibleRows = args.needsJobCard ? await withoutJobCards(ctx, readableRows) : readableRows;
  const page = await mapInBoundedBatches(visibleRows, async (row) => ({
    ...toQueryListRow(row),
    ...(await queryActionFlags(ctx, access, row)),
  }));
  return { ...sourcePage, page };
}

export async function handleQueryGetListRow(
  ctx: QueryCtx,
  args: {
    queryId: string;
  }
) {
  const access = await requireQueryReader(ctx);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    return null;
  }
  const row = await ctx.db.get("queries", queryId);
  if (!(row && canSeeQueryRecord(access, row))) {
    return null;
  }
  const confirmedOffer = row.confirmedOfferId
    ? await ctx.db.get("confirmedOffers", row.confirmedOfferId)
    : null;
  const canManageJobCards = access.permissions.includes(PERMISSIONS.MANAGE_JOB_CARDS);
  const creatorStaff =
    canManageJobCards && access.staffId ? await ctx.db.get("staffUsers", access.staffId) : null;
  const canReadCreationMargin =
    canManageJobCards && canCreateJobCardFromConfirmedQuery(access, creatorStaff);
  return {
    ...publicQuery(row),
    ...(await queryActionFlags(ctx, access, row)),
    attachmentCount: row.attachmentCount ?? row.attachmentPreview?.length ?? 0,
    attachments: (row.attachmentPreview ?? []).map((attachment) => ({
      ...attachment,
      createdAt: new Date(attachment.createdAt).toISOString(),
    })),
    confirmedOffer: confirmedOffer
      ? {
          airfarePerPax: confirmedOffer.airfarePerPax,
          approxMargin: canReadCreationMargin ? (confirmedOffer.approxMargin ?? null) : null,
          confirmedPax: confirmedOffer.confirmedPax,
          destination: confirmedOffer.destination ?? "",
          landCostPerPax: confirmedOffer.landCostPerPax,
          profitPerPax: confirmedOffer.profitPerPax,
          proposalId: confirmedOffer.proposalId,
          sellingPricePerPax: confirmedOffer.sellingPricePerPax,
          travelEndDate: confirmedOffer.travelEndDate ?? "",
          travelStartDate: confirmedOffer.travelStartDate,
          visaCostPerPax: confirmedOffer.visaCostPerPax,
        }
      : null,
    ...queryCommercialProjection(row),
  };
}

type StageRows = Doc<"queries">[] | "tooManyRows";
type UnavailableTotal = Extract<StageTotal, { status: "notAvailable" }>;
type ClosedSalesCounts =
  | UnavailableTotal
  | { counts: { Confirmation: number; Lost: number }; status: "available" };

const available = (count: number): StageTotal => ({ count, status: "available" });
const notAvailable = (reason: UnavailableTotal["reason"]): UnavailableTotal => ({
  reason,
  status: "notAvailable",
});

async function takeStageRows(source: {
  take: (limit: number) => Promise<Doc<"queries">[]>;
}): Promise<StageRows> {
  const rows = await source.take(STAGE_TOTAL_ROW_LIMIT + 1);
  return rows.length > STAGE_TOTAL_ROW_LIMIT ? "tooManyRows" : rows;
}

async function loadContractingStageTotals(ctx: QueryCtx, access: PortalAccess) {
  return await Promise.all(
    CONTRACTING_PIPELINE_COLUMNS.map(async (stage) => {
      if (stage === "Order Confirmed" || stage === "Order Lost") {
        return { stage, total: notAvailable("notTracked") };
      }
      const rows = await takeStageRows(
        ctx.db
          .query("queries")
          .withIndex("by_contractingStatus_and_createdAt", (q) => q.eq("contractingStatus", stage))
      );
      if (rows === "tooManyRows") {
        return { stage, total: notAvailable(rows) };
      }
      const shown = rows.filter(
        (row) => resolveContractingPipelineColumn(row) === stage && canSeeQueryRecord(access, row)
      );
      return { stage, total: available(shown.length) };
    })
  );
}

/**
 * Metric counts are written by a scheduled job after the Query changes, so they are used only when
 * nothing is queued and their open-stage counts equal the live rows.
 */
async function loadClosedSalesCounts(
  ctx: QueryCtx,
  openCounts: { count: number; stage: SalesPipelineBoardStage }[]
): Promise<ClosedSalesCounts> {
  // The reference time only grades staleness, which is not read here.
  const { complete, values } = await loadMetricTotals(ctx, "all", undefined, { referenceNow: 0 });
  if (!complete) {
    return notAvailable("countsNotReady");
  }
  const metric = (stage: string) => aggregateMetric(values, `queries.stage.${stage}.count`);
  const settled =
    openCounts.every(({ count, stage }) => metric(stage) === count) &&
    !(await hasPendingMetricSource(ctx, "queries"));
  return settled
    ? {
        counts: { Confirmation: metric("Confirmation"), Lost: metric("Lost") + metric("Closed") },
        status: "available",
      }
    : notAvailable("countsCatchingUp");
}

async function loadSalesStageTotals(ctx: QueryCtx, access: PortalAccess, scope: "all" | "own") {
  const loadStage = (stage: SalesPipelineBoardStage | undefined) =>
    takeStageRows(
      ctx.db
        .query("queries")
        .withIndex("by_leadStage_and_createdAt", (q) => q.eq("leadStage", stage))
    );
  const [unstagedRows, ...openStages] = await Promise.all([
    loadStage(undefined),
    ...SALES_PIPELINE_BOARD_STAGES.map(async (stage) => ({ rows: await loadStage(stage), stage })),
  ]);
  if (unstagedRows === "tooManyRows") {
    // Rows without a Lead Stage can belong to any column.
    return LEAD_STAGES.map((stage) => ({ stage, total: notAvailable(unstagedRows) }));
  }
  const visible = (rows: Doc<"queries">[]) =>
    rows.filter((row) => canSeeQueryRecord(access, row)).length;
  const unstagedIn = (stage: LeadStage) =>
    visible(unstagedRows.filter((row) => resolveSalesPipelineStage(row) === stage));

  const openTotals = openStages.map(({ rows, stage }) => ({
    stage,
    total:
      rows === "tooManyRows" ? notAvailable(rows) : available(visible(rows) + unstagedIn(stage)),
  }));
  const loadClosedCounts = async (): Promise<ClosedSalesCounts> => {
    if (scope === "own") {
      return notAvailable("notCountedForScope");
    }
    // Metrics place a Query without a Lead Stage as this read does, whoever may see it.
    const unstagedCount = (stage: LeadStage) =>
      unstagedRows.filter((row) => resolveSalesPipelineStage(row) === stage).length;
    const openCounts = openStages.flatMap(({ rows, stage }) =>
      rows === "tooManyRows" ? [] : [{ count: rows.length + unstagedCount(stage), stage }]
    );
    return openCounts.length < openStages.length
      ? notAvailable("tooManyRows")
      : await loadClosedSalesCounts(ctx, openCounts);
  };
  const closed = await loadClosedCounts();
  const closedTotals = (["Confirmation", "Lost"] as const).map((stage) => ({
    stage,
    total: closed.status === "available" ? available(closed.counts[stage]) : closed,
  }));
  return [...openTotals, ...closedTotals];
}

export async function handleQueryStageTotals(
  ctx: QueryCtx,
  args: { pipeline: "contracting" | "sales" }
) {
  const access = await requireQueryReader(ctx);
  // Only a reader of every Query can see one with no owner.
  const scope = canSeeQueryRecord(access, {}) ? ("all" as const) : ("own" as const);
  return args.pipeline === "sales"
    ? {
        pipeline: args.pipeline,
        scope,
        stages: await loadSalesStageTotals(ctx, access, scope),
      }
    : { pipeline: args.pipeline, scope, stages: await loadContractingStageTotals(ctx, access) };
}

const TRAVEL_CALENDAR_MAX_DAYS = 62;
const TRAVEL_CALENDAR_MAX_ROWS = 200;
/** How long before the shown range a trip may start and still be found when it also ends after it. */
const TRAVEL_CALENDAR_LOOKBACK_DAYS = 92;
/** Stored dates outside these bounds sort away from every month a calendar shows. */
const FIRST_CALENDAR_YEAR = "2000-";
const AFTER_CALENDAR_YEARS = "21";

/** The filters `handleQueryListPage` gives the database, for rows read by travel date. */
function matchesQueryListFilters(row: Doc<"queries">, args: QueryListFilters) {
  const lost = row.salesStatus === "Order Lost";
  if (args.historyScope && lost !== (args.historyScope === "lost")) {
    return false;
  }
  const contractingStatus =
    args.historyScope === "lost" && args.contractingStatus === "Order Lost"
      ? undefined
      : args.contractingStatus;
  return (
    (contractingStatus === undefined || row.contractingStatus === contractingStatus) &&
    isInLeadStage(row, args.leadStage) &&
    (!args.queryType || row.queryType === args.queryType) &&
    (args.salesStatus === undefined || row.salesStatus === args.salesStatus) &&
    (args.createdAtFrom === undefined || row.createdAt >= args.createdAtFrom) &&
    (args.createdAtTo === undefined || row.createdAt <= args.createdAtTo)
  );
}

/** The days a query occupies. With one usable date, or an end before its start, it is one day. */
function travelDays(row: Doc<"queries">) {
  const start = row.travelStartDate && isCalendarDate(row.travelStartDate) && row.travelStartDate;
  const end = row.travelEndDate && isCalendarDate(row.travelEndDate) && row.travelEndDate;
  const firstDay = start || end;
  if (!firstDay) {
    return null;
  }
  return { firstDay, lastDay: end && end > firstDay ? end : firstDay };
}

/** Reads each source up to the list read limit and keeps the rows the Queries list would show. */
async function readTravelRows(
  ctx: QueryCtx,
  args: QueryListFilters,
  sources: () => { take: (count: number) => Promise<Doc<"queries">[]> }[]
) {
  const access = await requireQueryReader(ctx);
  const search = args.search?.trim();
  await assertListSearchReady(ctx, "queries", search);
  const reads = await Promise.all(
    (search ? [buildQueryListSource(ctx, args, search)] : sources()).map((source) =>
      source.take(CRM_LIST_MAX_ROWS_READ + 1)
    )
  );
  const rows = new Map<string, Doc<"queries">>();
  for (const row of reads.flatMap((read) => read.slice(0, CRM_LIST_MAX_ROWS_READ))) {
    if (
      matchesQueryListFilters(row, args) &&
      isInShownSet(access, row, args.show) &&
      canSeeQueryRecord(access, row)
    ) {
      rows.set(row._id, row);
    }
  }
  return {
    limitReached: reads.some((read) => read.length > CRM_LIST_MAX_ROWS_READ),
    rows: [...rows.values()],
  };
}

export async function handleQueryTravelCalendar(
  ctx: QueryCtx,
  args: QueryListFilters & { from: string; to: string }
) {
  const from = assertReferenceDate(args.from);
  const to = assertReferenceDate(args.to);
  if (from > to || shiftCalendarDate(from, TRAVEL_CALENDAR_MAX_DAYS - 1) < to) {
    throw new ConvexError(`Choose a calendar range of 1 to ${TRAVEL_CALENDAR_MAX_DAYS} days`);
  }
  const before = shiftCalendarDate(to, 1);
  const startingIn = (range: CrmDateRange) =>
    ctx.db
      .query("queries")
      .withIndex("by_travelStartDate", (q) => applyCrmDateIndexRange(q, "travelStartDate", range));
  const { limitReached, rows } = await readTravelRows(ctx, args, () => [
    startingIn({ before, from }),
    ctx.db
      .query("queries")
      .withIndex("by_travelEndDate", (q) =>
        applyCrmDateIndexRange(q, "travelEndDate", { before, from })
      ),
    startingIn({ before: from, from: shiftCalendarDate(from, -TRAVEL_CALENDAR_LOOKBACK_DAYS) }),
  ]);
  const storedInRange = (date = "") => date >= from && date < before;
  let unreadable = 0;
  const trips = rows.flatMap((row) => {
    const days = travelDays(row);
    if (!days) {
      unreadable += Number(storedInRange(row.travelStartDate) || storedInRange(row.travelEndDate));
      return [];
    }
    if (days.firstDay > to || days.lastDay < from) {
      return [];
    }
    const listRow = projectQueryListRow(row);
    return [
      {
        clientName: listRow.clientName,
        contractingStatus: listRow.contractingStatus,
        destination: listRow.destination,
        ...days,
        id: listRow.id,
        leadStage: listRow.leadStage,
        paxCount: listRow.paxCount,
        queryCode: listRow.queryCode,
        queryType: listRow.queryType,
        salesOwnerName: listRow.salesOwnerName,
        salesStatus: listRow.salesStatus,
      },
    ];
  });
  trips.sort(
    (left, right) =>
      left.firstDay.localeCompare(right.firstDay) || left.queryCode.localeCompare(right.queryCode)
  );
  return {
    moreExist: limitReached || trips.length > TRAVEL_CALENDAR_MAX_ROWS,
    rows: trips.slice(0, TRAVEL_CALENDAR_MAX_ROWS),
    unreadable,
  };
}

/** Queries no calendar month can show: no usable date, and none that sorts inside a month. */
export async function handleQueryTravelCalendarUndated(ctx: QueryCtx, args: QueryListFilters) {
  const { limitReached, rows } = await readTravelRows(ctx, args, () => [
    // A missing or blank date sorts before every written one.
    ctx.db
      .query("queries")
      .withIndex("by_travelStartDate", (q) => q.lt("travelStartDate", FIRST_CALENDAR_YEAR)),
    ctx.db
      .query("queries")
      .withIndex("by_travelStartDate", (q) => q.gte("travelStartDate", AFTER_CALENDAR_YEARS)),
  ]);
  const undated = rows.filter(({ travelEndDate, travelStartDate }) =>
    [travelStartDate, travelEndDate].every(
      (date = "") => date < FIRST_CALENDAR_YEAR || date >= AFTER_CALENDAR_YEARS
    )
  );
  return { count: undated.length, moreExist: limitReached };
}
