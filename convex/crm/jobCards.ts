/**
 * Stable public API entry for CRM job cards.
 * Canonical implementations live in focused jobCard* and travelBatch* modules.
 */

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  appPilotStateValidator,
  appSurfaceValidator,
  handleGetAppPilot,
  handleSetAppPilot,
} from "./appPilot";
import {
  handleCreateChecklistTask,
  handleRemoveChecklistTask,
  handleUpdateChecklist,
  handleUpdateChecklistTask,
} from "./jobCardChecklistCommands";
import { handleGetCommandCenter } from "./jobCardCommandCenter";
import {
  handleAddCollaborator,
  handleAssignContractingOwner,
  handleAssignOperationsOwner,
  handleJobCardRemove,
  handleJobCardUpdate,
  handleJobCardUpdateStatus,
  handleRemoveCollaborator,
  JOB_CARD_STATUS,
} from "./jobCardCommands";
import { handleCreateFromQuery } from "./jobCardCreation";
import {
  isFinanceHeadStaff as isFinanceHeadStaffImplementation,
  queryRequiresTicketingWork as queryRequiresTicketingWorkImplementation,
} from "./jobCardNotifications";
import {
  handleJobCardGetDetail,
  handleJobCardGetListRow,
  handleJobCardIdForTourManagerAssignment,
  handleJobCardListPage,
  handleListTravelBatches,
  handleMyAssignedJobCardsPage,
} from "./jobCardReads";
import { handleCreateTravelBatch, handleUpdateTravelBatch } from "./jobCardTravelBatchCommands";
import { PERMISSIONS, requireStaff } from "./lib";
import { isOperationStalled } from "./operationTimePolicy";
import { assertReferenceNow } from "./referenceTimePolicy";
import {
  assignedJobCardsPageResultValidator,
  checklistTaskIdResultValidator,
  jobCardCommandCenterResultValidator,
  jobCardCreateResultValidator,
  jobCardDeletionOperationListValidator,
  jobCardDeletionResultValidator,
  jobCardGetListRowResultValidator,
  jobCardIdResultValidator,
  jobCardListPageResultValidator,
  travelBatchCreateResultValidator,
  travelBatchIdResultValidator,
  travelBatchListPageResultValidator,
} from "./returnContracts";
import { seenArgs } from "./seenValues";
import { assertWholeJobCard } from "./tourManagerGroupScope";
import {
  buildTravelBatchReference as buildTravelBatchReferenceImplementation,
  formatTravelBatchCode as formatTravelBatchCodeImplementation,
  nextTravelBatchIdentity as nextTravelBatchIdentityImplementation,
  parseTravelBatchSequence as parseTravelBatchSequenceImplementation,
} from "./travelBatchPolicy";
import { hasOwnFolder } from "./tripPassportFolders";

export const buildTravelBatchReference = buildTravelBatchReferenceImplementation;
export const formatTravelBatchCode = formatTravelBatchCodeImplementation;
export const isFinanceHeadStaff = isFinanceHeadStaffImplementation;
export const nextTravelBatchIdentity = nextTravelBatchIdentityImplementation;
export const parseTravelBatchSequence = parseTravelBatchSequenceImplementation;
export const queryRequiresTicketingWork = queryRequiresTicketingWorkImplementation;

export const listPage = query({
  args: {
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    paginationOpts: paginationOptsValidator,
    queryType: v.optional(v.string()),
    /** The reader's own day, YYYY-MM-DD, which "departing" counts from. */
    referenceDate: v.optional(v.string()),
    search: v.optional(v.string()),
    show: v.optional(v.union(v.literal("departing"), v.literal("open"))),
    status: v.optional(JOB_CARD_STATUS),
  },
  handler: handleJobCardListPage,
  returns: jobCardListPageResultValidator,
});

/** Citius Connect: the caller's own Tour Manager assignments, one row per Job Card. */
export const listMyAssignedPage = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(JOB_CARD_STATUS),
  },
  handler: handleMyAssignedJobCardsPage,
  returns: assignedJobCardsPageResultValidator,
});

export const getListRow = query({
  args: {
    jobCardId: v.optional(v.string()),
    queryId: v.optional(v.string()),
  },
  handler: handleJobCardGetListRow,
  returns: jobCardGetListRowResultValidator,
});

export const getDetail = query({
  args: {
    jobCardId: v.optional(v.string()),
    queryId: v.optional(v.string()),
    surface: appSurfaceValidator,
  },
  handler: handleJobCardGetDetail,
  returns: jobCardGetListRowResultValidator,
});

/** The Job Card a Tour Manager allocation notification opens; null when the caller may not see it. */
export const getJobCardIdForTourManagerAssignment = query({
  args: { assignmentId: v.string() },
  handler: handleJobCardIdForTourManagerAssignment,
  returns: v.union(v.null(), v.id("jobCards")),
});

export const listTravelBatches = query({
  args: {
    jobCardId: v.string(),
    paginationOpts: paginationOptsValidator,
    surface: appSurfaceValidator,
  },
  handler: handleListTravelBatches,
  returns: travelBatchListPageResultValidator,
});

export const getCommandCenter = query({
  args: { jobCardId: v.string(), surface: appSurfaceValidator },
  handler: handleGetCommandCenter,
  returns: jobCardCommandCenterResultValidator,
});

/** The Job Card's tour manager app pilot, for a caller who can see the Job Card; else null. */
export const getAppPilot = query({
  args: { jobCardId: v.string() },
  handler: handleGetAppPilot,
  returns: v.union(v.null(), appPilotStateValidator),
});

/**
 * Starts (`enabled: true`) or stops the tour manager app pilot for one Job Card. Operations Head,
 * Directors, Director Cement, Admin and the Job Card's Operations owner; `FORBIDDEN` otherwise.
 */
export const setAppPilot = mutation({
  args: { enabled: v.boolean(), jobCardId: v.string() },
  handler: handleSetAppPilot,
  returns: appPilotStateValidator,
});

export const listMyDeletionOperations = query({
  args: { referenceNow: v.number() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_JOB_CARDS);
    const initiatedBy = access.authUserId ?? access.email;
    const operations = await ctx.db
      .query("jobCardDeletionOperations")
      .withIndex("by_initiatedBy_startedAt", (q) => q.eq("initiatedBy", initiatedBy))
      .order("desc")
      .take(12);
    const referenceNow = assertReferenceNow(args.referenceNow);
    return operations.map((operation) => ({
      completedAt: operation.completedAt,
      deletedCount: operation.deletedCount,
      failedAt: operation.failedAt,
      failureSummary: operation.failureSummary,
      id: operation._id,
      jobCardId: operation.jobCardId,
      jobCode: operation.jobCode,
      lastProgressAt: operation.lastProgressAt,
      stage: operation.stage,
      stageCounts: operation.stageCounts,
      stalled: isOperationStalled(operation.status, operation.lastProgressAt, referenceNow),
      startedAt: operation.startedAt,
      status: operation.status,
    }));
  },
  returns: jobCardDeletionOperationListValidator,
});

export const createFromQuery = mutation({
  args: {
    clientName: v.optional(v.string()),
    confirmedPax: v.number(),
    destination: v.optional(v.string()),
    proposalId: v.optional(v.string()),
    queryId: v.optional(v.string()),
    roomCount: v.optional(v.number()),
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
  },
  handler: (ctx, args) => handleCreateFromQuery(ctx, args),
  returns: jobCardCreateResultValidator,
});

export const update = mutation({
  args: {
    clientName: v.optional(v.string()),
    confirmedPax: v.optional(v.number()),
    destination: v.optional(v.string()),
    jobCardId: v.string(),
    roomCount: v.optional(v.number()),
    ...seenArgs,
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
  },
  handler: handleJobCardUpdate,
  returns: jobCardIdResultValidator,
});

export const createTravelBatch = mutation({
  args: {
    confirmedPax: v.optional(v.number()),
    contractingOwnerId: v.optional(v.string()),
    contractingOwnerName: v.optional(v.string()),
    destination: v.optional(v.string()),
    jobCardId: v.string(),
    operationsOwnerId: v.optional(v.string()),
    operationsOwnerName: v.optional(v.string()),
    roomCount: v.optional(v.number()),
    status: v.optional(JOB_CARD_STATUS),
    ticketingOwnerId: v.optional(v.string()),
    ticketingOwnerName: v.optional(v.string()),
    tourManagerName: v.optional(v.string()),
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
  },
  handler: (ctx, args) => handleCreateTravelBatch(ctx, args),
  returns: travelBatchCreateResultValidator,
});

export const updateTravelBatch = mutation({
  args: {
    confirmedPax: v.optional(v.number()),
    contractingOwnerId: v.optional(v.string()),
    contractingOwnerName: v.optional(v.string()),
    destination: v.optional(v.string()),
    operationsOwnerId: v.optional(v.string()),
    operationsOwnerName: v.optional(v.string()),
    roomCount: v.optional(v.number()),
    ...seenArgs,
    status: v.optional(JOB_CARD_STATUS),
    ticketingOwnerId: v.optional(v.string()),
    ticketingOwnerName: v.optional(v.string()),
    tourManagerName: v.optional(v.string()),
    travelBatchId: v.string(),
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
  },
  handler: handleUpdateTravelBatch,
  returns: travelBatchIdResultValidator,
});

export const updateChecklist = mutation({
  args: {
    checklist: v.any(),
    jobCardId: v.string(),
  },
  handler: handleUpdateChecklist,
  returns: jobCardIdResultValidator,
});

export const updateChecklistTask = mutation({
  args: {
    completed: v.boolean(),
    dueDate: v.optional(v.string()),
    ownerRole: v.optional(v.string()),
    taskId: v.string(),
  },
  handler: handleUpdateChecklistTask,
  returns: checklistTaskIdResultValidator,
});

export const createChecklistTask = mutation({
  args: {
    category: v.string(),
    dueDate: v.optional(v.string()),
    jobCardId: v.string(),
    ownerRole: v.optional(v.string()),
    title: v.string(),
  },
  handler: handleCreateChecklistTask,
  returns: checklistTaskIdResultValidator,
});

export const removeChecklistTask = mutation({
  args: { taskId: v.string() },
  handler: handleRemoveChecklistTask,
  returns: checklistTaskIdResultValidator,
});

export const updateStatus = mutation({
  args: {
    jobCardId: v.string(),
    status: JOB_CARD_STATUS,
  },
  handler: handleJobCardUpdateStatus,
  returns: jobCardIdResultValidator,
});

export const addCollaborator = mutation({
  args: {
    jobCardId: v.string(),
    staffId: v.string(),
  },
  handler: handleAddCollaborator,
  returns: jobCardIdResultValidator,
});

export const removeCollaborator = mutation({
  args: {
    jobCardId: v.string(),
    staffId: v.string(),
  },
  handler: handleRemoveCollaborator,
  returns: jobCardIdResultValidator,
});

export const assignOperationsOwner = mutation({
  args: {
    jobCardId: v.string(),
    staffId: v.string(),
  },
  handler: handleAssignOperationsOwner,
  returns: jobCardIdResultValidator,
});

export const assignContractingOwner = mutation({
  args: {
    jobCardId: v.string(),
    staffId: v.string(),
  },
  handler: handleAssignContractingOwner,
  returns: jobCardIdResultValidator,
});

/** For the question before a Job Card is deleted, and for whoever may delete it: a yes or a no. */
export const hasTripFolder = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_JOB_CARDS);
    const id = ctx.db.normalizeId("jobCards", args.jobCardId);
    const job = id && (await ctx.db.get("jobCards", id));
    if (!job) {
      return false;
    }
    const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
    await assertWholeJobCard(ctx, access, job, linkedQuery);
    return await hasOwnFolder(ctx, job._id);
  },
  returns: v.boolean(),
});

export const remove = mutation({
  args: {
    jobCardId: v.string(),
  },
  handler: handleJobCardRemove,
  returns: jobCardDeletionResultValidator,
});
