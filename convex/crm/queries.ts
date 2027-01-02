/**
 * Stable public API entry for CRM queries.
 * Canonical implementations live in focused query* modules.
 */

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { handleMoveContractingPipelineStage } from "./contractingPipelineCommands";
import {
  assertContractingPipelineBoardMove as assertContractingPipelineBoardMoveImplementation,
  getAllowedContractingPipelineBoardTargets as getAllowedContractingPipelineBoardTargetsImplementation,
  isContractingPipelineBoardLocked as isContractingPipelineBoardLockedImplementation,
  resolveContractingPipelineStage as resolveContractingPipelineStageImplementation,
} from "./contractingPipelinePolicy";
import { requireHeadOrAdmin, requireStaff } from "./lib";
import {
  handleApplySalesDecision,
  handleAssignJobCardCreator,
  handleQueryCreate,
  handleQueryUpdate,
  handleSubmitToContracting,
  handleUpdateContractingProgress,
} from "./queryCommands";
import { handleQueryRemove } from "./queryDeletion";
import {
  isJobCardCreatorNotificationTarget as isJobCardCreatorNotificationTargetImplementation,
  queryAssignmentHeadRoles as queryAssignmentHeadRolesImplementation,
} from "./queryNotifications";
import {
  handleQueryGetListRow,
  handleQueryListPage,
  handleQueryStageTotals,
  handleQueryTravelCalendar,
  handleQueryTravelCalendarUndated,
} from "./queryReads";
import {
  assertConfirmedQueryIsTerminal as assertConfirmedQueryIsTerminalImplementation,
  buildQueryStatusNotificationPlan as buildQueryStatusNotificationPlanImplementation,
  buildQueryStatusPatch as buildQueryStatusPatchImplementation,
} from "./queryStatusPolicy";
import { applyQueryTeamAssignments } from "./queryTeamAssignment";
import {
  type ContractingProgress as ContractingProgressType,
  type ContractingStatus as ContractingStatusType,
  contractingProgressValidator,
  contractingStatusValidator,
  type LeadStage as LeadStageType,
  type LostReason as LostReasonType,
  leadStageValidator,
  lostReasonValidator,
  type QueryStatusArgs as QueryStatusArgsType,
  querySourceValidator,
  queryTypeValidator,
  type SalesDecision as SalesDecisionType,
  type SalesStatus as SalesStatusType,
  salesDecisionValidator,
  salesStatusValidator,
  ticketingScopeValidator,
  travelTypeValidator,
} from "./queryValidators";
import {
  contractingPipelineMoveResultValidator,
  queryCreateResultValidator,
  queryGetListRowResultValidator,
  queryIdResultValidator,
  queryListPageResultValidator,
  queryStageTotalsResultValidator,
  queryTravelCalendarResultValidator,
  queryTravelUndatedResultValidator,
  salesPipelineMoveResultValidator,
} from "./returnContracts";
import { handleMoveSalesPipelineStage } from "./salesPipelineCommands";
import {
  assertSalesPipelineBoardMove as assertSalesPipelineBoardMoveImplementation,
  getAllowedSalesPipelineBoardTargets as getAllowedSalesPipelineBoardTargetsImplementation,
  isSalesPipelineBoardLocked as isSalesPipelineBoardLockedImplementation,
  resolveSalesPipelineStage as resolveSalesPipelineStageImplementation,
  salesPipelineBoardStageValidator,
} from "./salesPipelinePolicy";
import { seenMutation } from "./seenValues";

export const assertConfirmedQueryIsTerminal = assertConfirmedQueryIsTerminalImplementation;
export const assertContractingPipelineBoardMove = assertContractingPipelineBoardMoveImplementation;
export const assertSalesPipelineBoardMove = assertSalesPipelineBoardMoveImplementation;
export const buildQueryStatusNotificationPlan = buildQueryStatusNotificationPlanImplementation;
export const buildQueryStatusPatch = buildQueryStatusPatchImplementation;
export const getAllowedContractingPipelineBoardTargets =
  getAllowedContractingPipelineBoardTargetsImplementation;
export const getAllowedSalesPipelineBoardTargets =
  getAllowedSalesPipelineBoardTargetsImplementation;
export const isContractingPipelineBoardLocked = isContractingPipelineBoardLockedImplementation;
export const isJobCardCreatorNotificationTarget = isJobCardCreatorNotificationTargetImplementation;
export const isSalesPipelineBoardLocked = isSalesPipelineBoardLockedImplementation;
export const queryAssignmentHeadRoles = queryAssignmentHeadRolesImplementation;
export const resolveContractingPipelineStage = resolveContractingPipelineStageImplementation;
export const resolveSalesPipelineStage = resolveSalesPipelineStageImplementation;
export type ContractingProgress = ContractingProgressType;
export type ContractingStatus = ContractingStatusType;
export type LeadStage = LeadStageType;
export type LostReason = LostReasonType;
export type QueryStatusArgs = QueryStatusArgsType;
export type SalesDecision = SalesDecisionType;
export type SalesStatus = SalesStatusType;

const queryListFilterArgs = {
  contractingStatus: v.optional(contractingStatusValidator),
  createdAtFrom: v.optional(v.number()),
  createdAtTo: v.optional(v.number()),
  historyScope: v.optional(v.union(v.literal("active"), v.literal("lost"))),
  leadStage: v.optional(leadStageValidator),
  queryType: v.optional(queryTypeValidator),
  salesStatus: v.optional(salesStatusValidator),
  search: v.optional(v.string()),
  /** Records no single status names: orders still open, or waiting for Contracting. */
  show: v.optional(
    v.union(
      v.literal("active"),
      v.literal("costing"),
      v.literal("needsYou"),
      v.literal("toCost"),
      v.literal("yours")
    )
  ),
};

export const listPage = query({
  args: {
    ...queryListFilterArgs,
    /** Only confirmed orders that have no Job Card yet. */
    needsJobCard: v.optional(v.boolean()),
    paginationOpts: paginationOptsValidator,
  },
  handler: handleQueryListPage,
  returns: queryListPageResultValidator,
});

/** Queries per column of an unfiltered pipeline board, for the rows `listPage` would show. */
export const stageTotals = query({
  args: { pipeline: v.union(v.literal("contracting"), v.literal("sales")) },
  handler: handleQueryStageTotals,
  returns: queryStageTotalsResultValidator,
});

export const travelCalendar = query({
  args: { ...queryListFilterArgs, from: v.string(), to: v.string() },
  handler: handleQueryTravelCalendar,
  returns: queryTravelCalendarResultValidator,
});

export const travelCalendarUndated = query({
  args: queryListFilterArgs,
  handler: handleQueryTravelCalendarUndated,
  returns: queryTravelUndatedResultValidator,
});

export const getListRow = query({
  args: {
    queryId: v.string(),
  },
  handler: handleQueryGetListRow,
  returns: queryGetListRowResultValidator,
});

export const getDetail = query({
  args: {
    queryId: v.string(),
  },
  handler: handleQueryGetListRow,
  returns: queryGetListRowResultValidator,
});

export const moveContractingPipelineStage = mutation({
  args: {
    commandId: v.string(),
    expectedContractingStatus: v.string(),
    proposalId: v.string(),
    proposalRevision: v.number(),
    queryId: v.string(),
    targetStage: v.literal("Proposal sent"),
  },
  handler: handleMoveContractingPipelineStage,
  returns: contractingPipelineMoveResultValidator,
});

export const create = mutation({
  args: {
    batchingNotes: v.optional(v.string()),
    budgetAmount: v.optional(v.number()),
    clientName: v.string(),
    contactMobile: v.optional(v.string()),
    contactPerson: v.optional(v.string()),
    contractingStaffId: v.optional(v.string()),
    destination: v.optional(v.string()),
    notes: v.optional(v.string()),
    paxCount: v.number(),
    queryType: queryTypeValidator,
    salesOwnerName: v.optional(v.string()),
    salesOwnerStaffId: v.optional(v.string()),
    source: v.optional(querySourceValidator),
    ticketingScope: v.optional(ticketingScopeValidator),
    travelEndDate: v.optional(v.string()),
    travelInBatches: v.optional(v.boolean()),
    travelStartDate: v.optional(v.string()),
    travelType: travelTypeValidator,
  },
  handler: handleQueryCreate,
  returns: queryCreateResultValidator,
});

export const update = seenMutation({
  args: {
    batchingNotes: v.optional(v.string()),
    budgetAmount: v.optional(v.number()),
    clientName: v.optional(v.string()),
    contactMobile: v.optional(v.string()),
    contactPerson: v.optional(v.string()),
    destination: v.optional(v.string()),
    notes: v.optional(v.string()),
    paxCount: v.optional(v.number()),
    queryId: v.string(),
    queryType: v.optional(queryTypeValidator),
    salesOwnerName: v.optional(v.string()),
    salesOwnerStaffId: v.optional(v.string()),
    source: v.optional(querySourceValidator),
    travelEndDate: v.optional(v.string()),
    travelInBatches: v.optional(v.boolean()),
    travelStartDate: v.optional(v.string()),
    travelType: v.optional(travelTypeValidator),
  },
  handler: handleQueryUpdate,
  returns: queryIdResultValidator,
});

export const assignContracting = seenMutation({
  args: { queryId: v.string(), staffId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireHeadOrAdmin(ctx, ["Contracting Head", "Operations Head"]);
    return await applyQueryTeamAssignments(ctx, access, {
      contractingStaffId: args.staffId,
      queryId: args.queryId,
      seen: args.seen,
      seenAsStaffId: "contractingStaffId",
    });
  },
  returns: queryIdResultValidator,
});

export const assignQueryTicketing = seenMutation({
  args: { queryId: v.string(), staffId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireHeadOrAdmin(ctx, [
      "Contracting Head",
      "Operations Head",
      "Head of Ticketing",
    ]);
    return await applyQueryTeamAssignments(ctx, access, {
      queryId: args.queryId,
      seen: args.seen,
      seenAsStaffId: "ticketingStaffId",
      ticketingStaffId: args.staffId,
    });
  },
  returns: queryIdResultValidator,
});

export const assignQueryTeams = seenMutation({
  args: {
    contractingStaffId: v.optional(v.string()),
    queryId: v.string(),
    ticketingScope: v.optional(ticketingScopeValidator),
    ticketingStaffId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx);
    return await applyQueryTeamAssignments(ctx, access, args);
  },
  returns: queryIdResultValidator,
});

export const assignJobCardCreator = mutation({
  args: {
    queryId: v.string(),
    staffId: v.string(),
  },
  handler: handleAssignJobCardCreator,
  returns: queryIdResultValidator,
});

export const submitToContracting = mutation({
  args: {
    queryId: v.string(),
  },
  handler: handleSubmitToContracting,
  returns: queryIdResultValidator,
});

export const moveSalesPipelineStage = mutation({
  args: {
    expectedLeadStage: leadStageValidator,
    queryId: v.string(),
    targetStage: salesPipelineBoardStageValidator,
  },
  handler: handleMoveSalesPipelineStage,
  returns: salesPipelineMoveResultValidator,
});

export const updateContractingProgress = seenMutation({
  args: {
    contractingAirlinesCost: v.optional(v.number()),
    contractingLandCost: v.optional(v.number()),
    /** Left out, the status stays as it is and only the costs change. */
    contractingStatus: v.optional(contractingProgressValidator),
    contractingVisaCost: v.optional(v.number()),
    queryId: v.string(),
  },
  handler: (ctx, args) => handleUpdateContractingProgress(ctx, args),
  returns: queryIdResultValidator,
});

export const applySalesDecision = seenMutation({
  args: {
    approxMargin: v.optional(v.number()),
    commandId: v.optional(v.string()),
    confirmedPax: v.optional(v.number()),
    destination: v.optional(v.string()),
    lostReason: v.optional(lostReasonValidator),
    lostReasonOther: v.optional(v.string()),
    proposalId: v.optional(v.string()),
    proposalRevision: v.optional(v.number()),
    queryId: v.string(),
    salesStatus: salesDecisionValidator,
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
  },
  handler: (ctx, args) => handleApplySalesDecision(ctx, args),
  returns: queryIdResultValidator,
});

export const remove = mutation({
  args: {
    queryId: v.string(),
  },
  handler: handleQueryRemove,
  returns: queryIdResultValidator,
});
