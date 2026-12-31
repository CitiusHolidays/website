import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { propertiesWhen } from "../lib/runtimeValues";
import { calendarWeek, LEAVE_LOOKBACK_DAYS, listSet } from "./figureLists";
import {
  canApproveLeaveAsHead,
  getLeaveApprovalActionsForApprover,
  notifyLeaveDecided,
  notifyLeaveReadyForFinalAuthority,
  notifyLeaveReadyForHr,
  notifyLeaveRequestSubmitted,
  primaryHeadRoleForStaff,
  resolveLeaveFinalAuthorityId,
  resolveLeaveHeadApproverId,
  resolveLeaveHrCopyStaffId,
} from "./leaveApprovers";
import { hasLapseEntry } from "./leaveLapse";
import {
  calculateLeaveDecision,
  fiscalYearForDate,
  inclusiveLeaveDays,
  initialBalanceRows,
  LEAVE_TYPES,
  type LeaveType,
  leaveTypeValidator,
} from "./leavePolicy";

function leaveReviewLabel(stage: string) {
  if (stage === "head_reviewed") {
    return "head review";
  }
  return stage === "final_reviewed" ? "final authority review" : "HR final review";
}

import {
  assertDateRangeOrder,
  canHeadReview,
  createActivity,
  getHeadReviewerRolesForStaff,
  isDefined,
  isHrReviewer,
  PERMISSIONS,
  type PortalAccess,
  requireAnyPermission,
  requireStaff,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";
import {
  leaveBalanceListResultValidator,
  leaveIdResultValidator,
  leaveListPageResultValidator,
  leaveListRowResultValidator,
} from "./peopleWorkflowReturnContracts";
import { assertReferenceDate, isCalendarDate, shiftCalendarDate } from "./referenceTimePolicy";
import { assertStillAsSeen, seenArgs, seenDate, seenText } from "./seenValues";

const leaveStatusValidator = v.union(
  v.literal("Pending"),
  v.literal("Approved"),
  v.literal("Rejected")
);

function ensureLeaveType(value: string): LeaveType {
  if (LEAVE_TYPES.some((candidate) => candidate === value)) {
    const leaveType = LEAVE_TYPES.find((candidate) => candidate === value);
    if (!leaveType) {
      throw new ConvexError("Invalid leave type");
    }
    return leaveType;
  }
  return "Casual";
}

interface EffectiveLeaveApprovers {
  finalAuthorityId: Id<"staffUsers"> | null;
  headApproverId: Id<"staffUsers"> | null;
}

/**
 * Who a leave request answers to: the approvers frozen on the record first, then the staff
 * member's current mapping. Visibility, list rows and decisions all read this same pair, so a
 * mapping change never hides a pending request from its named approver or shows it to a replacement.
 */
async function resolveLeaveApprovers(
  ctx: QueryCtx | MutationCtx,
  {
    approverCache,
    frozen,
    staff,
    staffRows,
  }: {
    approverCache?: Map<string, Id<"staffUsers"> | null>;
    frozen: Pick<Doc<"staffLeaveRecords">, "finalAuthorityStaffId" | "headApproverStaffId">;
    staff: Doc<"staffUsers">;
    staffRows?: Doc<"staffUsers">[];
  }
): Promise<EffectiveLeaveApprovers> {
  const cacheKey = String(staff._id);
  let resolvedHeadApproverId = approverCache?.get(cacheKey);
  if (resolvedHeadApproverId === undefined) {
    resolvedHeadApproverId = await resolveLeaveHeadApproverId(ctx, staff, staffRows);
    approverCache?.set(cacheKey, resolvedHeadApproverId);
  }
  const headApproverId = frozen.headApproverStaffId ?? resolvedHeadApproverId;
  const finalAuthorityId =
    frozen.finalAuthorityStaffId ??
    (await resolveLeaveFinalAuthorityId(ctx, staff, headApproverId, staffRows));
  return { finalAuthorityId, headApproverId };
}

function assertLeaveDate(value: string, label: string) {
  if (!isCalendarDate(value)) {
    throw new ConvexError(`${label} must be a valid calendar date.`);
  }
}

function assertLeaveDateRange(startDate: string, endDate: string) {
  assertLeaveDate(startDate, "Leave start date");
  assertLeaveDate(endDate, "Leave end date");
  assertDateRangeOrder(startDate, endDate, "Leave start date", "Leave end date");
}

async function balanceMapForStaff(
  ctx: QueryCtx,
  staff: Doc<"staffUsers">,
  fiscalYear: string,
  startDate: string
) {
  const balances = await ctx.db
    .query("staffLeaveBalances")
    .withIndex("by_staffId_and_fiscalYear", (q) =>
      q.eq("staffId", staff._id).eq("fiscalYear", fiscalYear)
    )
    .collect();
  const map: Record<string, number> = {};
  for (const row of initialBalanceRows(staff._id, staff, fiscalYear)) {
    map[row.leaveType] = row.availableDays;
  }
  for (const row of balances) {
    map[row.leaveType] = row.availableDays;
  }
  const ledger = await ctx.db
    .query("staffLeaveLedger")
    .withIndex("by_staffId_and_fiscalYear", (q) =>
      q.eq("staffId", staff._id).eq("fiscalYear", fiscalYear)
    )
    .collect();
  const debitEntryTypes = new Set(["usage", "lapse", "encashment"]);
  if (balances.length === 0 && ledger.length > 0) {
    for (const row of ledger) {
      const current = map[row.leaveType] ?? 0;
      const sign = debitEntryTypes.has(row.entryType) ? -1 : 1;
      map[row.leaveType] = current + row.days * sign;
    }
  }
  for (const leaveType of LEAVE_TYPES) {
    if (leaveType === "Leave Without Pay") {
      continue;
    }
    if (map[leaveType] === undefined) {
      const decision = calculateLeaveDecision({
        balances: {},
        endDate: startDate,
        leaveType,
        staff,
        startDate,
      });
      map[leaveType] = decision.allowed ? decision.balanceAfter + 1 : 0;
    }
  }
  return map;
}

async function upsertLeaveBalance(
  ctx: MutationCtx,
  staff: Doc<"staffUsers">,
  fiscalYear: string,
  leaveType: LeaveType,
  deltaUsedDays: number
) {
  if (leaveType === "Leave Without Pay") {
    return;
  }
  const existing = await ctx.db
    .query("staffLeaveBalances")
    .withIndex("by_staffId_and_fiscalYear_and_leaveType", (q) =>
      q.eq("staffId", staff._id).eq("fiscalYear", fiscalYear).eq("leaveType", leaveType)
    )
    .first();
  const base =
    existing ??
    initialBalanceRows(staff._id, staff, fiscalYear).find((row) => row.leaveType === leaveType);
  if (!base) {
    return;
  }
  const now = Date.now();
  const usedDays = Math.max((base.usedDays ?? 0) + deltaUsedDays, 0);
  // The lapse empties the balance without touching its other figures, so adding those up again
  // would hand back days that are gone.
  const lapsed = await hasLapseEntry(ctx, staff._id, fiscalYear, leaveType);
  // Carried forward and encashable say what may become of the opening days at the end of the year.
  // They are part of the opening days already, so they neither add to nor take from what is left.
  const availableDays = lapsed
    ? 0
    : Math.max((base.openingDays ?? 0) + (base.accruedDays ?? 0) - usedDays, 0);
  const patch = {
    accruedDays: base.accruedDays ?? 0,
    availableDays,
    carriedForwardDays: base.carriedForwardDays ?? 0,
    encashableDays: base.encashableDays ?? 0,
    openingDays: base.openingDays ?? 0,
    updatedAt: now,
    usedDays,
  };
  if (existing) {
    await patchWithE2eOwnership(ctx, "staffLeaveBalances", existing._id, patch);
    return;
  }
  await insertWithE2eOwnership(ctx, "staffLeaveBalances", {
    fiscalYear,
    leaveType,
    staffId: staff._id,
    ...patch,
  });
}

/**
 * One day off is one request. Two requests for the same day would take it from the balance twice,
 * so a day that is already asked for, or already granted, is refused.
 */
async function assertDaysNotTaken(
  ctx: MutationCtx,
  days: {
    endDate: string;
    exceptLeaveId?: Id<"staffLeaveRecords">;
    staffId: Id<"staffUsers">;
    startDate: string;
    statuses: readonly Doc<"staffLeaveRecords">["status"][];
  }
) {
  const records = await ctx.db
    .query("staffLeaveRecords")
    .withIndex("by_staffId", (q) => q.eq("staffId", days.staffId))
    .collect();
  const statuses = new Set(days.statuses);
  const other = records.find(
    (leave) =>
      leave._id !== days.exceptLeaveId &&
      statuses.has(leave.status) &&
      leave.startDate <= days.endDate &&
      leave.endDate >= days.startDate
  );
  if (other) {
    const range =
      other.startDate === other.endDate
        ? other.startDate
        : `${other.startDate} to ${other.endDate}`;
    throw new ConvexError(
      other.status === "Approved"
        ? `There is already approved leave for ${range}.`
        : `There is already a leave request for ${range}. Edit that one instead.`
    );
  }
}

/** The approved days this leave still holds: its usage entry, unless that was taken back. */
async function activeLeaveUsage(ctx: MutationCtx, leaveId: Id<"staffLeaveRecords">) {
  const entries = await ctx.db
    .query("staffLeaveLedger")
    .withIndex("by_leaveRecordId", (q) => q.eq("leaveRecordId", leaveId))
    .collect();
  const usages = entries.filter((entry) => entry.entryType === "usage");
  const reversals = entries.filter((entry) => entry.entryType === "reversal").length;
  const [latest] = usages.slice(-1);
  return latest && usages.length > reversals ? latest : null;
}

/** Whether a changed leave takes days that its approval has not already taken from the same balance. */
function needsMoreDays(
  usage: Pick<Doc<"staffLeaveLedger">, "days" | "fiscalYear" | "leaveType">,
  leave: Doc<"staffLeaveRecords">
) {
  return (
    ensureLeaveType(leave.leaveType ?? "Casual") !== usage.leaveType ||
    fiscalYearForDate(leave.startDate) !== usage.fiscalYear ||
    inclusiveLeaveDays(leave.startDate, leave.endDate) > usage.days
  );
}

async function ledgerUsageForApprovedLeave(
  ctx: MutationCtx,
  access: PortalAccess,
  leave: Doc<"staffLeaveRecords">,
  staff: Doc<"staffUsers">
) {
  const leaveType = ensureLeaveType(leave.leaveType ?? "Casual");
  const fiscalYear = fiscalYearForDate(leave.startDate);
  if (await activeLeaveUsage(ctx, leave._id)) {
    return;
  }
  const days = inclusiveLeaveDays(leave.startDate, leave.endDate);
  await insertWithE2eOwnership(ctx, "staffLeaveLedger", {
    createdAt: Date.now(),
    createdBy: access.authUserId ?? "system",
    days,
    entryType: "usage",
    fiscalYear,
    leaveRecordId: leave._id,
    leaveType,
    note: `Approved leave: ${leave.reason || ""}`.trim(),
    staffId: staff._id,
  });
  await upsertLeaveBalance(ctx, staff, fiscalYear, leaveType, days);
}

/**
 * Gives back the days an approved leave took. It takes back the entry that was written, not what
 * the record says now, so the days return to the year and type they came from.
 */
async function reverseLeaveUsage(
  ctx: MutationCtx,
  access: PortalAccess,
  leaveId: Id<"staffLeaveRecords">,
  staff: Doc<"staffUsers">,
  reason: string
) {
  const usage = await activeLeaveUsage(ctx, leaveId);
  if (!usage) {
    return;
  }
  await insertWithE2eOwnership(ctx, "staffLeaveLedger", {
    createdAt: Date.now(),
    createdBy: access.authUserId ?? "system",
    days: usage.days,
    entryType: "reversal",
    fiscalYear: usage.fiscalYear,
    leaveRecordId: leaveId,
    leaveType: usage.leaveType,
    note: reason,
    staffId: usage.staffId,
  });
  await upsertLeaveBalance(ctx, staff, usage.fiscalYear, usage.leaveType, -usage.days);
}

export async function canSeeLeave(
  ctx: QueryCtx,
  access: PortalAccess,
  leave: Doc<"staffLeaveRecords">,
  staff: Doc<"staffUsers">,
  staffRows: Doc<"staffUsers">[],
  approverCache: Map<string, Id<"staffUsers"> | null>
) {
  if (isHrReviewer(access)) {
    return true;
  }
  if (access.staffId && leave.staffId === access.staffId) {
    return true;
  }
  const { finalAuthorityId, headApproverId } = await resolveLeaveApprovers(ctx, {
    approverCache,
    frozen: leave,
    staff,
    staffRows,
  });
  if (
    access.staffId &&
    (access.staffId === headApproverId || access.staffId === finalAuthorityId)
  ) {
    return true;
  }
  const reviewerRole = leave.headReviewerRole ?? getHeadReviewerRolesForStaff(staff)[0] ?? "HR";
  return canHeadReview(access, reviewerRole);
}

function firstLeaveValue<Value>(...values: Array<Value | null | undefined>): Value | "" {
  return values.find((value) => value !== undefined && value !== null) ?? "";
}

function leaveFinalReviewStatus(
  leave: Doc<"staffLeaveRecords">,
  finalAuthorityId: Id<"staffUsers"> | ""
) {
  if (leave.finalReviewStatus) {
    return leave.finalReviewStatus;
  }
  return finalAuthorityId ? "Pending" : "Approved";
}

export async function loadVisibleLeaveListRow(
  ctx: QueryCtx,
  access: PortalAccess,
  leave: Doc<"staffLeaveRecords">,
  staffRows: Doc<"staffUsers">[],
  approverCache: Map<string, Id<"staffUsers"> | null>
) {
  const staff = await ctx.db.get("staffUsers", leave.staffId);
  if (!(staff && (await canSeeLeave(ctx, access, leave, staff, staffRows, approverCache)))) {
    return null;
  }
  const { finalAuthorityId, headApproverId } = await resolveLeaveApprovers(ctx, {
    approverCache,
    frozen: leave,
    staff,
    staffRows,
  });
  const hrCopyStaffId = firstLeaveValue(
    leave.hrCopyStaffId,
    await resolveLeaveHrCopyStaffId(ctx, staff, staffRows),
    undefined
  );
  const [headApprover, finalAuthority, hrCopyStaff] = await Promise.all([
    headApproverId ? ctx.db.get("staffUsers", headApproverId) : null,
    finalAuthorityId ? ctx.db.get("staffUsers", finalAuthorityId) : null,
    hrCopyStaffId ? ctx.db.get("staffUsers", hrCopyStaffId) : null,
  ]);
  return {
    days: inclusiveLeaveDays(leave.startDate, leave.endDate),
    decisionNote: firstLeaveValue(leave.decisionNote),
    department: firstLeaveValue(staff.department, "General"),
    endDate: leave.endDate,
    finalAuthorityName: firstLeaveValue(
      leave.finalAuthorityName,
      finalAuthority?.name,
      finalAuthorityId ? "Not assigned" : ""
    ),
    finalAuthorityStaffId: finalAuthorityId || undefined,
    finalDecisionNote: firstLeaveValue(leave.finalDecisionNote),
    finalReviewedByName: firstLeaveValue(leave.finalReviewedByName),
    finalReviewStatus: leaveFinalReviewStatus(leave, finalAuthorityId || ""),
    fiscalYear: fiscalYearForDate(leave.startDate),
    headApproverName: firstLeaveValue(leave.headApproverName, headApprover?.name, "Not assigned"),
    headApproverStaffId: headApproverId || undefined,
    headDecisionNote: firstLeaveValue(leave.headDecisionNote),
    headReviewedByName: firstLeaveValue(leave.headReviewedByName),
    headReviewerRole: firstLeaveValue(leave.headReviewerRole, primaryHeadRoleForStaff(staff)),
    headReviewStatus: leave.headReviewStatus ?? "Pending",
    hrCopyName: firstLeaveValue(leave.hrCopyName, hrCopyStaff?.name),
    hrCopyStaffId: hrCopyStaffId || undefined,
    hrReviewedByName: firstLeaveValue(leave.hrReviewedByName),
    hrReviewStatus: leave.hrReviewStatus ?? "Pending",
    id: leave._id,
    leaveType: leave.leaveType ?? "Casual",
    reason: leave.reason,
    staffEmail: staff.email,
    staffId: leave.staffId,
    staffName: staff.name,
    startDate: leave.startDate,
    status: leave.status ?? "Pending",
    ...getLeaveApprovalActionsForApprover(
      access,
      leave,
      staff,
      headApproverId,
      finalAuthorityId,
      isHrReviewer
    ),
    createdAt: new Date(leave.createdAt).toISOString(),
  };
}

/** The newest leave first. With a day, the leave that can touch its week, the latest start first. */
function leaveListSource(
  ctx: QueryCtx,
  status: Doc<"staffLeaveRecords">["status"] | undefined,
  weekOf: string
) {
  const records = ctx.db.query("staffLeaveRecords");
  if (weekOf) {
    const { weekEnd, weekStart } = calendarWeek(weekOf);
    return records
      .withIndex("by_startDate", (q) =>
        q
          .gte("startDate", shiftCalendarDate(weekStart, -LEAVE_LOOKBACK_DAYS))
          .lte("startDate", weekEnd)
      )
      .order("desc");
  }
  return status
    ? records.withIndex("by_status_and_createdAt", (q) => q.eq("status", status)).order("desc")
    : records.withIndex("by_createdAt").order("desc");
}

export const list = query({
  args: {
    paginationOpts: paginationOptsValidator,
    /** The reader's own day, YYYY-MM-DD, whose week "awayThisWeek" means. */
    referenceDate: v.optional(v.string()),
    show: v.optional(v.literal("awayThisWeek")),
    staffId: v.optional(v.string()),
    status: v.optional(leaveStatusValidator),
  },
  handler: async (ctx, args) => {
    const set = listSet("staffLeaveRecords", args.show);
    const today = set ? assertReferenceDate(args.referenceDate ?? "") : "";
    const [access, staffRows, page] = await Promise.all([
      requireStaff(ctx, PERMISSIONS.VIEW_LEAVE),
      ctx.db.query("staffUsers").withIndex("by_name").take(500),
      applyCrmCursorFilters(leaveListSource(ctx, args.status, today), {
        equals: { staffId: args.staffId, status: args.status },
      }).paginate(boundedPaginationOptions(args.paginationOpts)),
    ]);
    const approverCache = new Map<string, Id<"staffUsers"> | null>();

    const shown = set ? page.page.filter((leave) => set.holds(leave, today)) : page.page;
    const result = await mapInBoundedBatches(shown, (leave) =>
      loadVisibleLeaveListRow(ctx, access, leave, staffRows, approverCache)
    );

    return { ...page, page: compactPageItems(result.filter(isDefined)) };
  },
  returns: leaveListPageResultValidator,
});

export const getListRow = query({
  args: { leaveId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_LEAVE);
    const leaveId = ctx.db.normalizeId("staffLeaveRecords", args.leaveId);
    const leave = leaveId ? await ctx.db.get("staffLeaveRecords", leaveId) : null;
    if (!leave) {
      return null;
    }
    const staffRows = await ctx.db.query("staffUsers").withIndex("by_name").take(500);
    return await loadVisibleLeaveListRow(ctx, access, leave, staffRows, new Map());
  },
  returns: leaveListRowResultValidator,
});

interface CreateLeaveArgs {
  endDate: string;
  leaveType?: LeaveType;
  reason: string;
  staffId?: string;
  startDate: string;
  status?: "Pending" | "Approved" | "Rejected";
}

function resolveLeaveRequestStaffId(
  ctx: MutationCtx,
  access: Awaited<ReturnType<typeof requireStaff>>,
  requestedStaffId: string | undefined
) {
  if (!(isHrReviewer(access) && requestedStaffId)) {
    return access.staffId;
  }
  const staffId = ctx.db.normalizeId("staffUsers", requestedStaffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff member ID");
  }
  return staffId;
}

export async function createLeaveRequest(ctx: MutationCtx, args: CreateLeaveArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.REQUEST_LEAVE);
  const staffId = resolveLeaveRequestStaffId(ctx, access, args.staffId);

  if (!staffId) {
    throw new ConvexError("Staff profile not found for leave request");
  }

  const [staff, staffRows] = await Promise.all([
    ctx.db.get("staffUsers", staffId),
    ctx.db.query("staffUsers").collect(),
  ]);
  if (!staff) {
    throw new ConvexError("Staff member not found");
  }

  assertLeaveDateRange(args.startDate, args.endDate);
  const leaveType = ensureLeaveType(args.leaveType ?? "Casual");
  const now = Date.now();
  const [{ finalAuthorityId, headApproverId }, hrCopyStaffId] = await Promise.all([
    resolveLeaveApprovers(ctx, { frozen: {}, staff, staffRows }),
    resolveLeaveHrCopyStaffId(ctx, staff, staffRows),
  ]);
  const fiscalYear = fiscalYearForDate(args.startDate);
  const [headApprover, finalAuthority, hrCopyStaff, balances] = await Promise.all([
    headApproverId ? ctx.db.get("staffUsers", headApproverId) : Promise.resolve(null),
    finalAuthorityId ? ctx.db.get("staffUsers", finalAuthorityId) : Promise.resolve(null),
    hrCopyStaffId ? ctx.db.get("staffUsers", hrCopyStaffId) : Promise.resolve(null),
    balanceMapForStaff(ctx, staff, fiscalYear, args.startDate),
  ]);
  const headReviewerRole = headApprover
    ? primaryHeadRoleForStaff(headApprover)
    : primaryHeadRoleForStaff(staff);
  const decision = calculateLeaveDecision({
    balances,
    endDate: args.endDate,
    leaveType,
    staff,
    startDate: args.startDate,
  });
  if (!decision.allowed) {
    throw new ConvexError(decision.reason);
  }
  await assertDaysNotTaken(ctx, {
    endDate: args.endDate,
    staffId,
    startDate: args.startDate,
    statuses: ["Pending", "Approved"],
  });

  const id = await insertWithE2eOwnership(ctx, "staffLeaveRecords", {
    createdAt: now,
    createdBy: access.authUserId || "system",
    endDate: args.endDate,
    finalAuthorityName: finalAuthority?.name ?? "",
    finalAuthorityStaffId: finalAuthorityId ?? undefined,
    finalReviewStatus: finalAuthorityId ? "Pending" : "Approved",
    headApproverName: headApprover?.name ?? "",
    headApproverStaffId: headApproverId ?? undefined,
    headReviewerRole,
    headReviewStatus: "Pending",
    hrCopyName: hrCopyStaff?.name ?? "",
    hrCopyStaffId: hrCopyStaffId ?? undefined,
    hrReviewStatus: "Pending",
    leaveType,
    reason: args.reason.trim(),
    staffId,
    startDate: args.startDate,
    status: "Pending",
    updatedAt: now,
  });

  await Promise.all([
    createActivity(ctx, access, {
      action: "requested",
      entityId: id,
      entityType: "leave",
      message: `Leave requested for ${staff.name}: ${args.startDate} to ${args.endDate}`,
    }),
    notifyLeaveRequestSubmitted(ctx, {
      endDate: args.endDate,
      headApproverId,
      hrCopyStaffId,
      leaveId: id,
      leaveType: args.leaveType ?? "Casual",
      staff,
      startDate: args.startDate,
    }),
  ]);

  return { id };
}

export const create = mutation({
  args: {
    endDate: v.string(),
    leaveType: v.optional(leaveTypeValidator),
    reason: v.string(),
    staffId: v.optional(v.string()),
    startDate: v.string(),
    status: v.optional(leaveStatusValidator),
  },
  handler: (ctx, args) => createLeaveRequest(ctx, args),
  returns: leaveIdResultValidator,
});

interface DecideLeaveArgs {
  decisionNote?: string;
  leaveId: string;
  status: "Pending" | "Approved" | "Rejected";
}

type LeaveApprovalActions = ReturnType<typeof getLeaveApprovalActionsForApprover>;

interface LeaveDecisionValues {
  access: PortalAccess;
  actions: LeaveApprovalActions;
  args: DecideLeaveArgs;
  finalAuthorityId: Id<"staffUsers"> | null;
  finalStatus: "Approved" | "Pending" | "Rejected";
  headStatus: "Approved" | "Pending" | "Rejected";
  hrStatus: "Approved" | "Pending" | "Rejected";
  leave: Doc<"staffLeaveRecords">;
  note: string;
  now: number;
  resolvedApproverId: Id<"staffUsers"> | null;
  staff: Doc<"staffUsers">;
}

function buildHeadReviewPatch({
  access,
  actions,
  args,
  finalAuthorityId,
  headStatus,
  leave,
  note,
  now,
  resolvedApproverId,
  staff,
}: LeaveDecisionValues) {
  if (args.status === "Approved" && !actions.canApproveHead) {
    throw new ConvexError("Department head approval is required before HR review");
  }
  if (args.status === "Rejected" && !actions.canReject) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!canApproveLeaveAsHead(access, leave, staff, resolvedApproverId)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (headStatus !== "Pending") {
    throw new ConvexError("Head review has already been completed");
  }
  const rejected = args.status === "Rejected";
  let finalReviewStatus: "Approved" | "Pending" | "Rejected" = "Approved";
  if (rejected) {
    finalReviewStatus = "Rejected";
  } else if (finalAuthorityId) {
    finalReviewStatus = "Pending";
  }
  const patch: RuntimeObject = {
    ...propertiesWhen(rejected, () => ({ decisionNote: note })),
    finalReviewStatus,
    headDecisionNote: note,
    headReviewedAt: now,
    headReviewedBy: access.authUserId,
    headReviewedByName: access.name,
    headReviewStatus: args.status,
    hrReviewStatus: rejected ? "Rejected" : "Pending",
    status: rejected ? "Rejected" : "Pending",
    updatedAt: now,
  };
  return {
    patch,
    stage: "head_reviewed" as const,
  };
}

function buildFinalAuthorityReviewPatch({
  access,
  actions,
  args,
  finalStatus,
  note,
  now,
}: LeaveDecisionValues) {
  if (args.status === "Approved" && !actions.canApproveFinal) {
    throw new ConvexError("Final authority approval is required before HR review");
  }
  if (args.status === "Rejected" && !actions.canReject) {
    throw new ConvexError("FORBIDDEN");
  }
  if (finalStatus !== "Pending") {
    throw new ConvexError("Final authority review has already been completed");
  }
  const rejected = args.status === "Rejected";
  const patch: RuntimeObject = {
    ...propertiesWhen(rejected, () => ({ decisionNote: note })),
    finalDecisionNote: note,
    finalReviewedAt: now,
    finalReviewedBy: access.authUserId,
    finalReviewedByName: access.name,
    finalReviewStatus: args.status,
    hrReviewStatus: rejected ? "Rejected" : "Pending",
    status: rejected ? "Rejected" : "Pending",
    updatedAt: now,
  };
  return {
    patch,
    stage: "final_reviewed" as const,
  };
}

async function assertLeaveBalanceAllowsApproval(
  ctx: MutationCtx,
  leave: Doc<"staffLeaveRecords">,
  staff: Doc<"staffUsers">
) {
  const leaveType = ensureLeaveType(leave.leaveType ?? "Casual");
  const fiscalYear = fiscalYearForDate(leave.startDate);
  const balances = await balanceMapForStaff(ctx, staff, fiscalYear, leave.startDate);
  const decision = calculateLeaveDecision({
    balances,
    endDate: leave.endDate,
    leaveType,
    staff,
    startDate: leave.startDate,
  });
  if (!decision.allowed) {
    throw new ConvexError(decision.reason);
  }
}

async function buildHrReviewPatch(
  ctx: MutationCtx,
  {
    access,
    actions,
    args,
    finalAuthorityId,
    finalStatus,
    hrStatus,
    leave,
    note,
    now,
    staff,
  }: LeaveDecisionValues
) {
  if (finalAuthorityId && finalStatus !== "Approved") {
    throw new ConvexError("Final authority approval is required before HR review");
  }
  if (!(actions.canApproveHr || actions.canReject)) {
    throw new ConvexError("HR final approval is required");
  }
  if (hrStatus !== "Pending") {
    throw new ConvexError("HR review has already been completed");
  }
  if (args.status === "Approved") {
    await assertDaysNotTaken(ctx, {
      endDate: leave.endDate,
      exceptLeaveId: leave._id,
      staffId: leave.staffId,
      startDate: leave.startDate,
      statuses: ["Approved"],
    });
    await assertLeaveBalanceAllowsApproval(ctx, leave, staff);
  }
  const patch: RuntimeObject = {
    decisionNote: note,
    hrReviewedAt: now,
    hrReviewedBy: access.authUserId,
    hrReviewedByName: access.name,
    hrReviewStatus: args.status,
    status: args.status,
    updatedAt: now,
  };
  return {
    patch,
    stage: "hr_reviewed" as const,
  };
}

function buildLeaveDecisionPatch(ctx: MutationCtx, values: LeaveDecisionValues) {
  if (values.headStatus !== "Approved") {
    return buildHeadReviewPatch(values);
  }
  if (values.finalAuthorityId && values.finalStatus !== "Approved") {
    return buildFinalAuthorityReviewPatch(values);
  }
  return buildHrReviewPatch(ctx, values);
}

async function notifyNextLeaveReviewer(
  ctx: MutationCtx,
  {
    args,
    finalAuthorityId,
    hrCopyStaffId,
    leaveId,
    staff,
    stage,
  }: {
    args: DecideLeaveArgs;
    finalAuthorityId: Id<"staffUsers"> | null;
    hrCopyStaffId: Id<"staffUsers"> | null;
    leaveId: Id<"staffLeaveRecords">;
    staff: Doc<"staffUsers">;
    stage: "final_reviewed" | "head_reviewed" | "hr_reviewed";
  }
) {
  if (args.status !== "Approved") {
    return;
  }
  if (stage === "final_reviewed") {
    await notifyLeaveReadyForHr(ctx, { hrCopyStaffId, leaveId, staff });
    return;
  }
  if (stage !== "head_reviewed") {
    return;
  }
  if (finalAuthorityId) {
    await notifyLeaveReadyForFinalAuthority(ctx, { finalAuthorityId, leaveId, staff });
    return;
  }
  await notifyLeaveReadyForHr(ctx, { hrCopyStaffId, leaveId, staff });
}

export async function decideLeaveRequest(ctx: MutationCtx, args: DecideLeaveArgs) {
  if (args.status === "Pending") {
    throw new ConvexError("Choose Approved or Rejected");
  }
  // A named approver can hold any role: the Finance Head approves for Accounts, for one. Who may
  // decide this request is settled below, once its approvers are known.
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_LEAVE);
  const leaveId = ctx.db.normalizeId("staffLeaveRecords", args.leaveId);
  if (!leaveId) {
    throw new ConvexError("Invalid leave ID");
  }
  const leave = await ctx.db.get("staffLeaveRecords", leaveId);
  if (!leave) {
    throw new ConvexError("Leave record not found");
  }
  const staff = await ctx.db.get("staffUsers", leave.staffId);
  if (!staff) {
    throw new ConvexError("Staff member not found");
  }

  const now = Date.now();
  const staffRows = await ctx.db.query("staffUsers").collect();
  const { finalAuthorityId, headApproverId: resolvedApproverId } = await resolveLeaveApprovers(
    ctx,
    {
      frozen: leave,
      staff,
      staffRows,
    }
  );
  const hrCopyStaffId =
    leave.hrCopyStaffId ?? (await resolveLeaveHrCopyStaffId(ctx, staff, staffRows));
  const headStatus = leave.headReviewStatus ?? "Pending";
  const finalStatus = finalAuthorityId ? (leave.finalReviewStatus ?? "Pending") : "Approved";
  const hrStatus = leave.hrReviewStatus ?? "Pending";
  const overallStatus = leave.status ?? "Pending";
  const note = args.decisionNote?.trim() || "";

  if (overallStatus !== "Pending") {
    throw new ConvexError("This leave request has already been decided");
  }

  const actions = getLeaveApprovalActionsForApprover(
    access,
    leave,
    staff,
    resolvedApproverId,
    finalAuthorityId,
    isHrReviewer
  );
  const mayDecideNow =
    actions.canApproveHead || actions.canApproveFinal || actions.canApproveHr || actions.canReject;
  if (
    !(
      mayDecideNow ||
      access.permissions.includes(PERMISSIONS.APPROVE_LEAVE) ||
      access.permissions.includes(PERMISSIONS.MANAGE_LEAVE)
    )
  ) {
    throw new ConvexError("FORBIDDEN");
  }
  const { patch, stage } = await buildLeaveDecisionPatch(ctx, {
    access,
    actions,
    args,
    finalAuthorityId,
    finalStatus,
    headStatus,
    hrStatus,
    leave,
    note,
    now,
    resolvedApproverId,
    staff,
  });

  await patchWithE2eOwnership(ctx, "staffLeaveRecords", leaveId, patch);
  const patchedLeave = await ctx.db.get("staffLeaveRecords", leaveId);
  if (patchedLeave && patch.status === "Approved") {
    await ledgerUsageForApprovedLeave(ctx, access, patchedLeave, staff);
  }
  await createActivity(ctx, access, {
    action: stage,
    entityId: leaveId,
    entityType: "leave",
    message: `Leave for ${staff.name} ${args.status.toLowerCase()} at ${leaveReviewLabel(stage)}`,
    metadata: patch,
  });

  await notifyNextLeaveReviewer(ctx, {
    args,
    finalAuthorityId,
    hrCopyStaffId,
    leaveId,
    staff,
    stage,
  });
  if (patch.status === "Approved" || patch.status === "Rejected") {
    await notifyLeaveDecided(ctx, access, leave, patch.status, note);
  }

  return { id: leaveId };
}

export const decide = mutation({
  args: {
    decisionNote: v.optional(v.string()),
    leaveId: v.string(),
    status: leaveStatusValidator,
  },
  handler: (ctx, args) => decideLeaveRequest(ctx, args),
  returns: leaveIdResultValidator,
});

export const balances = query({
  args: {
    fiscalYear: v.optional(v.string()),
    referenceDate: v.string(),
    staffId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_LEAVE);
    const { staffId: requestedStaffId } = args;
    const fiscalYear =
      args.fiscalYear ?? fiscalYearForDate(assertReferenceDate(args.referenceDate));
    let { staffId } = access;
    if (requestedStaffId && isHrReviewer(access)) {
      const normalized = ctx.db.normalizeId("staffUsers", requestedStaffId);
      if (!normalized) {
        throw new ConvexError("Invalid staff member ID");
      }
      staffId = normalized;
    }
    if (!staffId) {
      return [];
    }
    const staff = await ctx.db.get("staffUsers", staffId);
    if (!staff) {
      return [];
    }
    const seeded = initialBalanceRows(staff._id, staff, fiscalYear);
    const existing = await ctx.db
      .query("staffLeaveBalances")
      .withIndex("by_staffId_and_fiscalYear", (q) =>
        q.eq("staffId", staff._id).eq("fiscalYear", fiscalYear)
      )
      .collect();
    const byType = new Map<
      string,
      Doc<"staffLeaveBalances"> | ReturnType<typeof initialBalanceRows>[number]
    >(seeded.map((row) => [row.leaveType, row]));
    for (const row of existing) {
      byType.set(row.leaveType, row);
    }
    return Array.from(byType.values()).map((row) => ({
      accruedDays: row.accruedDays,
      availableDays: row.availableDays,
      carriedForwardDays: row.carriedForwardDays,
      encashableDays: row.encashableDays,
      fiscalYear,
      leaveType: row.leaveType,
      openingDays: row.openingDays,
      staffId: staff._id,
      staffName: staff.name,
      usedDays: row.usedDays,
    }));
  },
  returns: leaveBalanceListResultValidator,
});

function withinDays(
  leave: Pick<Doc<"staffLeaveRecords">, "endDate" | "startDate">,
  startDate: string,
  endDate: string
) {
  return startDate >= leave.startDate && endDate <= leave.endDate;
}

/**
 * Whether an edit asks for something nobody has approved: a request that a head or the final
 * authority already approved, moved to other days, made longer or changed to another type. Fewer
 * of the same days need no second look.
 */
function asksForMore(
  leave: Doc<"staffLeaveRecords">,
  next: { endDate: string; leaveType: string; startDate: string }
) {
  return (
    leave.status === "Pending" &&
    leave.headReviewStatus === "Approved" &&
    !(
      withinDays(leave, next.startDate, next.endDate) &&
      next.leaveType === (leave.leaveType ?? "Casual")
    )
  );
}

const REVIEWS_START_OVER = {
  finalDecisionNote: undefined,
  finalReviewedAt: undefined,
  finalReviewedBy: undefined,
  finalReviewedByName: undefined,
  finalReviewStatus: undefined,
  headDecisionNote: undefined,
  headReviewedAt: undefined,
  headReviewedBy: undefined,
  headReviewedByName: undefined,
  headReviewStatus: "Pending" as const,
};

async function loadEditableLeave(ctx: MutationCtx, access: PortalAccess, id: string) {
  const leaveId = ctx.db.normalizeId("staffLeaveRecords", id);
  if (!leaveId) {
    throw new ConvexError("Invalid leave ID");
  }
  const leave = await ctx.db.get("staffLeaveRecords", leaveId);
  if (!leave) {
    throw new ConvexError("Leave record not found");
  }
  const canManage = isHrReviewer(access);
  if (!canManage && leave.staffId !== access.staffId) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!canManage && leave.status !== "Pending") {
    throw new ConvexError("Only pending leave requests can be edited");
  }
  return leave;
}

function editedLeaveFields(args: {
  endDate?: string;
  leaveType?: LeaveType;
  reason?: string;
  startDate?: string;
}) {
  const patch: RuntimeObject = {};
  if (args.leaveType !== undefined) {
    patch.leaveType = args.leaveType;
  }
  if (args.startDate !== undefined) {
    patch.startDate = args.startDate;
  }
  if (args.endDate !== undefined) {
    patch.endDate = args.endDate;
  }
  if (args.reason !== undefined) {
    patch.reason = args.reason.trim();
  }
  return patch;
}

export const update = mutation({
  args: {
    endDate: v.optional(v.string()),
    leaveId: v.string(),
    leaveType: v.optional(leaveTypeValidator),
    reason: v.optional(v.string()),
    ...seenArgs,
    startDate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.REQUEST_LEAVE);
    const leave = await loadEditableLeave(ctx, access, args.leaveId);
    const leaveId = leave._id;
    const startDate = args.startDate ?? leave.startDate;
    const endDate = args.endDate ?? leave.endDate;
    assertLeaveDateRange(startDate, endDate);
    assertStillAsSeen(args, {
      endDate: seenDate("End Date", leave.endDate),
      leaveType: seenText("Leave Type", leave.leaveType || "Casual"),
      reason: seenText("Reason for Leave", leave.reason),
      startDate: seenDate("Start Date", leave.startDate),
    });
    if (leave.status !== "Rejected" && !withinDays(leave, startDate, endDate)) {
      await assertDaysNotTaken(ctx, {
        endDate,
        exceptLeaveId: leaveId,
        staffId: leave.staffId,
        startDate,
        statuses: ["Pending", "Approved"],
      });
    }
    const askedAgain = asksForMore(leave, {
      endDate,
      leaveType: args.leaveType ?? leave.leaveType ?? "Casual",
      startDate,
    });
    await patchWithE2eOwnership(ctx, "staffLeaveRecords", leaveId, {
      ...editedLeaveFields(args),
      ...propertiesWhen(askedAgain, () => REVIEWS_START_OVER),
      updatedAt: Date.now(),
    });
    const [changed, staff] = await Promise.all([
      ctx.db.get("staffLeaveRecords", leaveId),
      ctx.db.get("staffUsers", leave.staffId),
    ]);
    const movesDays =
      changed &&
      (changed.leaveType !== leave.leaveType ||
        changed.startDate !== leave.startDate ||
        changed.endDate !== leave.endDate);
    const usage = movesDays ? await activeLeaveUsage(ctx, leaveId) : null;
    if (staff && changed && usage) {
      await reverseLeaveUsage(ctx, access, leaveId, staff, "Approved leave changed");
      if (needsMoreDays(usage, changed)) {
        await assertLeaveBalanceAllowsApproval(ctx, changed, staff);
      }
      await ledgerUsageForApprovedLeave(ctx, access, changed, staff);
    }
    if (staff && changed && askedAgain) {
      const approvers = await resolveLeaveApprovers(ctx, { frozen: leave, staff });
      await notifyLeaveRequestSubmitted(ctx, {
        endDate: changed.endDate,
        headApproverId: approvers.headApproverId,
        hrCopyStaffId: leave.hrCopyStaffId ?? (await resolveLeaveHrCopyStaffId(ctx, staff)),
        leaveId,
        leaveType: changed.leaveType ?? "Casual",
        staff,
        startDate: changed.startDate,
      });
    }
    await createActivity(ctx, access, {
      action: "updated",
      entityId: leaveId,
      entityType: "leave",
      message: `Leave record updated for ${leave.staffId}`,
    });
    return { id: leaveId };
  },
  returns: leaveIdResultValidator,
});

export const remove = mutation({
  args: {
    leaveId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireAnyPermission(ctx, [
      PERMISSIONS.MANAGE_LEAVE,
      PERMISSIONS.MANAGE_STAFF,
    ]);

    const leaveId = ctx.db.normalizeId("staffLeaveRecords", args.leaveId);
    if (!leaveId) {
      throw new ConvexError("Invalid leave ID");
    }

    const leave = await ctx.db.get("staffLeaveRecords", leaveId);
    if (!leave) {
      throw new ConvexError("Leave record not found");
    }

    const staff = await ctx.db.get("staffUsers", leave.staffId);
    if (staff) {
      await reverseLeaveUsage(ctx, access, leaveId, staff, "Approved leave deleted");
    }
    await ctx.db.delete("staffLeaveRecords", leaveId);

    await createActivity(ctx, access, {
      action: "deleted",
      entityId: leaveId,
      entityType: "leave",
      message: `Leave record deleted for ${staff?.name || "unknown staff"}`,
    });

    return { id: leaveId };
  },
  returns: leaveIdResultValidator,
});
