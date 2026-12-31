import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { resolveCommandReceipt, storeCommandReceipt } from "./commandReceipts";
import { snapshotNewlyConfirmedOffer } from "./confirmedOffer";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  assertCementQueryTypeAllowed,
  assertDateRangeOrder,
  assertMaxWordCount,
  canSeeQueryRecord,
  createActivity,
  MAX_QUERY_NOTES_WORDS,
  PERMISSIONS,
  publishWorkflowNotification,
  requireHeadOrAdmin,
  requireStaff,
} from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { buildQueryListSearchText, markListSearchDirty } from "./listSearch";
import { refreshProposalLinkProjections } from "./proposalLinkProjection";
import {
  handleQueryCreate as handleQueryCreateImplementation,
  resolveSalesOwnerSelection,
} from "./queryCreation";
import {
  notifyAssignedQueryOwners,
  notifyJobCardCreators,
  notifyOrderConfirmedWorkflow,
  notifyQueryAssignmentHeads,
  notifyQueryPaxChange,
  notifyQueryTripChange,
  publishQueryStatusNotifications,
  tellEachPersonOnce,
} from "./queryNotifications";
import {
  assertConfirmedQueryIsTerminal,
  assertRevisionHasActualChange,
  assertSalesDecisionFieldsAllowed,
  buildContractingProgressPatch,
  buildQueryStatusNotificationPlan,
  buildSalesDecisionPatch,
  type ContractingProgressCommand,
  describeTripDetailsChange,
  type SalesDecisionCommand,
  stageChangeStamps,
  tripDetailsChange,
} from "./queryStatusPolicy";
import {
  assertStillAsSeen,
  type SeenValues,
  seenDate,
  seenFlag,
  seenMoney,
  seenNumber,
  seenText,
} from "./seenValues";

export const handleQueryCreate = handleQueryCreateImplementation;

export function assertInboundQuerySourceUnchanged(
  current: Pick<Doc<"queries">, "inboundIntentId" | "source">,
  nextSource: string | undefined
) {
  if (current.inboundIntentId && nextSource !== undefined && nextSource !== current.source) {
    throw new ConvexError("Inbound Query source is immutable");
  }
}

interface QueryUpdateArgs {
  batchingNotes?: string;
  budgetAmount?: number;
  clientName?: string;
  contactMobile?: string;
  contactPerson?: string;
  destination?: string;
  notes?: string;
  paxCount?: number;
  queryId: string;
  queryType?: string;
  salesOwnerName?: string;
  salesOwnerStaffId?: string;
  seen?: SeenValues;
  source?: string;
  travelEndDate?: string;
  travelInBatches?: boolean;
  travelStartDate?: string;
  travelType?: string;
}

/** Where a form shows a stand-in for a missing value, that stand-in is what the person saw. */
function seenTripFields(query: Doc<"queries">) {
  return {
    destination: seenText("Destination", query.destination),
    travelEndDate: seenDate("Travel Date To", query.travelEndDate),
    travelStartDate: seenDate("Travel Date From", query.travelStartDate),
  };
}

function seenQueryFields(query: Doc<"queries">) {
  return {
    ...seenTripFields(query),
    batchingNotes: seenText("Series Details", query.batchingNotes),
    budgetAmount: seenMoney("Budget per Person", query.budgetAmount),
    clientName: seenText("Client / Company", query.clientName),
    contactMobile: seenText("Mobile", query.contactMobile),
    contactPerson: seenText("Contact Person", query.contactPerson),
    notes: seenText("Notes", query.notes),
    paxCount: seenNumber("No. of Pax", query.paxCount || 1),
    queryType: seenText("Query Type", query.queryType || "MICE"),
    salesOwnerName: seenText("Sales Rep", query.salesOwnerName),
    source: seenText("Source", query.source),
    travelInBatches: seenFlag("Travel in Series", query.travelInBatches),
    travelType: seenText("Travel Type", query.travelType || "International Travel"),
  };
}

function validateQueryUpdate(
  access: Awaited<ReturnType<typeof requireStaff>>,
  args: QueryUpdateArgs
) {
  if (args.clientName !== undefined && !args.clientName.trim()) {
    throw new ConvexError("Client name is required");
  }
  if (args.paxCount !== undefined && args.paxCount < 1) {
    throw new ConvexError("Pax count must be greater than zero");
  }
  assertMaxWordCount(args.notes, MAX_QUERY_NOTES_WORDS, "Notes");
  if (args.queryType !== undefined) {
    assertCementQueryTypeAllowed(access, args.queryType);
  }
}

function buildQueryUpdatePatch(args: QueryUpdateArgs) {
  const patch: RuntimeObject = { updatedAt: Date.now() };
  const trimmedFields = {
    batchingNotes: args.batchingNotes,
    clientName: args.clientName,
    contactMobile: args.contactMobile,
    contactPerson: args.contactPerson,
    destination: args.destination,
    notes: args.notes,
  };
  for (const [field, value] of Object.entries(trimmedFields)) {
    if (value !== undefined) {
      patch[field] = value.trim();
    }
  }
  const directFields = {
    paxCount: args.paxCount,
    queryType: args.queryType,
    source: args.source,
    travelEndDate: args.travelEndDate,
    travelInBatches: args.travelInBatches,
    travelStartDate: args.travelStartDate,
    travelType: args.travelType,
  };
  for (const [field, value] of Object.entries(directFields)) {
    if (value !== undefined) {
      patch[field] = value;
    }
  }
  if (args.budgetAmount !== undefined) {
    patch.budgetAmount = Math.max(args.budgetAmount, 0);
  }
  return patch;
}

/** Contracting or Ticketing has begun: the status moved on, or there is a proposal or a cost. */
async function proposalWorkHasStarted(ctx: MutationCtx, query: Doc<"queries">) {
  if (query.contractingStatus !== "Query Received") {
    return true;
  }
  if (query.contractingLandCost || query.contractingAirlinesCost || query.contractingVisaCost) {
    return true;
  }
  const [link, proposal] = await Promise.all([
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_queryId", (q) => q.eq("queryId", query._id))
      .first(),
    ctx.db
      .query("proposals")
      .withIndex("by_queryId", (q) => q.eq("queryId", query._id))
      .first(),
  ]);
  return Boolean(link || proposal);
}

/**
 * New dates or a new destination on work that has begun are the Sales Decision "Date/Destination
 * Change Required", also when Sales types them into the Query itself.
 */
async function revisionFromEdit(ctx: MutationCtx, current: Doc<"queries">, args: QueryUpdateArgs) {
  if (finalOrderOutcome(current) || !(await proposalWorkHasStarted(ctx, current))) {
    return null;
  }
  return {
    destination: args.destination,
    queryId: args.queryId,
    salesStatus: "Date/Destination Change Required",
    travelEndDate: args.travelEndDate,
    travelStartDate: args.travelStartDate,
  } satisfies SalesDecisionCommand;
}

export async function handleQueryUpdate(ctx: MutationCtx, args: QueryUpdateArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_QUERIES);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    throw new ConvexError("Invalid query id");
  }
  const current = await ctx.db.get("queries", queryId);
  if (!current) {
    throw new ConvexError("Query not found");
  }
  if (!canSeeQueryRecord(access, current)) {
    throw new ConvexError("FORBIDDEN");
  }
  assertInboundQuerySourceUnchanged(current, args.source);
  validateQueryUpdate(access, args);
  assertStillAsSeen(args, seenQueryFields(current));
  assertDateRangeOrder(
    args.travelStartDate ?? current.travelStartDate,
    args.travelEndDate ?? current.travelEndDate,
    "Travel start date",
    "Travel end date"
  );

  const patch = buildQueryUpdatePatch(args);
  const tripChanged = tripDetailsChange(current, args);
  const revision = tripChanged ? await revisionFromEdit(ctx, current, args) : null;
  if (revision) {
    const now = Date.now();
    const decision = buildSalesDecisionPatch({ args: revision, now });
    Object.assign(patch, decision, stageChangeStamps(current, decision, now));
  }
  if (args.salesOwnerName !== undefined || args.salesOwnerStaffId !== undefined) {
    const salesOwnerStaff = await resolveSalesOwnerSelection(
      ctx,
      access,
      args.salesOwnerStaffId,
      args.salesOwnerName
    );
    patch.salesOwnerId = salesOwnerStaff.authUserId;
    patch.salesOwnerName = salesOwnerStaff.name.trim();
  }
  patch.listSearchText = buildQueryListSearchText({ ...current, ...patch });

  await patchWithE2eOwnership(ctx, "queries", queryId, patch);
  await markListSearchDirty(ctx, "queries", String(queryId));
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  await refreshProposalLinkProjections(ctx, queryId);
  await createActivity(ctx, access, {
    action: "updated",
    entityId: queryId,
    entityType: "query",
    message: `${current.queryCode} updated`,
  });
  if (revision) {
    await tellEachPersonOnce(
      ctx,
      access,
      buildQueryStatusNotificationPlan({
        args: revision,
        current,
        isNewlyConfirmed: false,
        wasConfirmed: false,
      }),
      queryId
    );
  } else if (tripChanged) {
    await notifyQueryTripChange(ctx, access, current, args);
  }
  // A form shows a missing head count as 1, so saving that 1 changes nothing.
  if (
    args.paxCount !== undefined &&
    args.paxCount !== (current.paxCount || 1) &&
    finalOrderOutcome(current) !== "Order Lost" &&
    (await proposalWorkHasStarted(ctx, current))
  ) {
    await notifyQueryPaxChange(ctx, access, current, args.paxCount);
  }
  return { id: queryId };
}

export async function handleAssignJobCardCreator(
  ctx: MutationCtx,
  args: {
    queryId: string;
    staffId: string;
  }
) {
  const access = await requireHeadOrAdmin(ctx, ["Accounts Head"]);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    throw new ConvexError("Invalid query id");
  }
  const query = await ctx.db.get("queries", queryId);
  if (!query) {
    throw new ConvexError("Query not found");
  }
  if (!canSeeQueryRecord(access, query)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (query.salesStatus !== "Order Confirmed" && query.contractingStatus !== "Order Confirmed") {
    throw new ConvexError("Assign a Job Card creator only after order confirmation");
  }
  const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff id");
  }
  const staff = await ctx.db.get("staffUsers", staffId);
  if (!staff?.active) {
    throw new ConvexError("Staff member not found");
  }
  if (!staff.roles.some((role) => ["Accounts", "Accounts Head"].includes(role))) {
    throw new ConvexError("Selected staff member is not in Accounts");
  }
  const now = Date.now();
  await Promise.all([
    patchWithE2eOwnership(ctx, "queries", queryId, {
      jobCardCreatorName: staff.name.trim(),
      jobCardCreatorStaffId: staffId,
      updatedAt: now,
    }),
    createActivity(ctx, access, {
      action: "assigned_job_card_creator",
      entityId: queryId,
      entityType: "query",
      message: `${query.queryCode} Job Card creator assigned to ${staff.name.trim()}`,
    }),
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: {
        body: `${query.queryCode} is assigned to you for Job Card creation.`,
        entityId: queryId,
        entityType: "query",
        title: "Job Card assigned",
      },
      emailTargets: { kind: "staff", staffIds: [staffId] },
    }),
  ]);
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  return { id: queryId };
}

export async function handleSubmitToContracting(
  ctx: MutationCtx,
  args: {
    queryId: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_QUERIES);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    throw new ConvexError("Invalid query id");
  }
  const current = await ctx.db.get("queries", queryId);
  if (!current) {
    throw new ConvexError("Query not found");
  }
  if (!canSeeQueryRecord(access, current)) {
    throw new ConvexError("FORBIDDEN");
  }
  const outcome = finalOrderOutcome(current);
  if (outcome) {
    throw new ConvexError(
      `${current.queryCode} is already ${outcome === "Order Confirmed" ? "confirmed" : "lost"}, so it can't be submitted to Contracting.`
    );
  }
  const now = Date.now();
  const stages = {
    contractingStatus: "Query Received" as const,
    leadStage: current.leadStage === "Inquiry" ? ("Proposal" as const) : current.leadStage,
  };
  await patchWithE2eOwnership(ctx, "queries", queryId, {
    ...stages,
    submittedToContractingAt: now,
    updatedAt: now,
    ...stageChangeStamps(current, stages, now),
  });
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  await refreshProposalLinkProjections(ctx, queryId);
  const hasAssignedTeam = Boolean(
    current.contractingOwnerId || current.ticketingOwnerId || current.ticketingScope
  );
  await Promise.all([
    createActivity(ctx, access, {
      action: "submitted_to_contracting",
      entityId: queryId,
      entityType: "query",
      message: `${current.queryCode} submitted to Contracting`,
    }),
    notifyQueryAssignmentHeads(ctx, current, {
      body: hasAssignedTeam
        ? `${current.queryCode} was submitted by Sales and is ready for assigned proposal work.`
        : `${current.queryCode} was submitted by Sales. Review and assign contracting and ticketing teams.`,
      entityId: queryId,
      entityType: "query",
      title: hasAssignedTeam ? "Query submitted to Contracting" : "Query ready for assignment",
    }),
    ...(hasAssignedTeam ? [notifyAssignedQueryOwners(ctx, current, queryId)] : []),
  ]);
  return { id: queryId };
}

export async function handleUpdateContractingProgress(
  ctx: MutationCtx,
  args: ContractingProgressCommand & { seen?: SeenValues }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_CONTRACTING);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    throw new ConvexError("Invalid query id");
  }
  const current = await ctx.db.get("queries", queryId);
  if (!current) {
    throw new ConvexError("Query not found");
  }
  if (!canSeeQueryRecord(access, current)) {
    throw new ConvexError("FORBIDDEN");
  }

  assertConfirmedQueryIsTerminal(current, args);
  assertStillAsSeen(args, {
    contractingAirlinesCost: seenMoney("Airlines Cost", current.contractingAirlinesCost),
    contractingLandCost: seenMoney("Land Cost", current.contractingLandCost),
    contractingStatus: seenText("Contracting Status", current.contractingStatus),
    contractingVisaCost: seenMoney("Visa Cost", current.contractingVisaCost),
  });
  const now = Date.now();
  const patch = buildContractingProgressPatch({ args, now });
  await patchWithE2eOwnership(ctx, "queries", queryId, {
    ...patch,
    ...stageChangeStamps(current, patch, now),
  });
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  await Promise.all([
    refreshProposalLinkProjections(ctx, queryId),
    createActivity(ctx, access, {
      action: "contracting_progress_updated",
      entityId: queryId,
      entityType: "query",
      message: `${current.queryCode} contracting progress updated`,
      metadata: patch,
    }),
  ]);
  return { id: queryId };
}

/** Sales can confirm with other dates than the ones everybody has been working with, so they are told. */
async function tellOfConfirmation(
  ctx: MutationCtx,
  query: Doc<"queries">,
  args: SalesDecisionCommand,
  plan: Parameters<typeof publishQueryStatusNotifications>[1]
) {
  const tripChange = tripDetailsChange(query, args)
    ? ` It was confirmed with a change. ${describeTripDetailsChange(query, args)}`
    : "";
  await Promise.all([
    notifyJobCardCreators(ctx, query, query._id, tripChange),
    notifyOrderConfirmedWorkflow(ctx, query, query._id, tripChange),
    publishQueryStatusNotifications(ctx, plan, query._id),
  ]);
}

export async function handleApplySalesDecision(
  ctx: MutationCtx,
  { seen, ...args }: SalesDecisionCommand & { seen?: SeenValues }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_QUERIES);
  assertSalesDecisionFieldsAllowed(args);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  if (!queryId) {
    throw new ConvexError("Invalid query id");
  }
  const { commandId: _commandId, ...commandPayload } = args;
  const current = await ctx.db.get("queries", queryId);
  if (!current) {
    throw new ConvexError("Query not found");
  }
  if (!canSeeQueryRecord(access, current)) {
    throw new ConvexError("FORBIDDEN");
  }
  const confirmationRequested = args.salesStatus === "Order Confirmed";
  const receipt =
    confirmationRequested && args.commandId
      ? await resolveCommandReceipt(ctx, {
          access,
          commandId: args.commandId,
          operation: "query.order_confirmed.v2",
          payload: commandPayload,
          targetId: String(queryId),
        })
      : null;
  if (receipt?.replayedResultId) {
    const replayedId = ctx.db.normalizeId("queries", receipt.replayedResultId);
    if (!replayedId) {
      throw new ConvexError("Stored command result is no longer valid");
    }
    return { id: replayedId };
  }

  assertConfirmedQueryIsTerminal(current, args);
  const seenDecision = { ...args, seen };
  assertStillAsSeen(seenDecision, {
    ...seenTripFields(current),
    confirmedPax: seenNumber("Pax", current.paxCount),
    salesStatus: seenText("Sales Decision", current.salesStatus),
  });
  assertRevisionHasActualChange(current, args);
  assertDateRangeOrder(
    args.travelStartDate ?? current.travelStartDate,
    args.travelEndDate ?? current.travelEndDate,
    "Travel start date",
    "Travel end date"
  );
  const now = Date.now();
  const patch = buildSalesDecisionPatch({ args, now });
  const isNewlyConfirmed = args.salesStatus === "Order Confirmed";

  const confirmedOfferId = await snapshotNewlyConfirmedOffer(ctx, access, current, args, now);
  if (confirmedOfferId) {
    patch.confirmedOfferId = confirmedOfferId;
    patch.acceptedProposalId = ctx.db.normalizeId("proposals", args.proposalId ?? "") ?? undefined;
  }

  await patchWithE2eOwnership(ctx, "queries", queryId, {
    ...patch,
    ...stageChangeStamps(current, patch, now),
  });
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  await refreshProposalLinkProjections(ctx, queryId);

  const isLost = args.salesStatus === "Order Lost";
  const notificationPlan = buildQueryStatusNotificationPlan({
    args,
    current,
    isNewlyConfirmed,
    wasConfirmed: false,
  });
  let activityAction = "status_updated";
  if (isNewlyConfirmed) {
    activityAction = "confirmed";
  } else if (isLost) {
    activityAction = "lost";
  }
  await Promise.all([
    createActivity(ctx, access, {
      action: activityAction,
      entityId: queryId,
      entityType: "query",
      message: `${current.queryCode} status updated`,
      metadata: { ...patch, confirmedOfferId },
    }),
    isNewlyConfirmed
      ? tellOfConfirmation(ctx, current, args, notificationPlan)
      : tellEachPersonOnce(ctx, access, notificationPlan, queryId),
  ]);

  if (receipt && args.commandId) {
    await storeCommandReceipt(ctx, {
      actorKey: receipt.actorKey,
      commandId: args.commandId,
      operation: "query.order_confirmed.v2",
      payloadDigest: receipt.payloadDigest,
      resultId: String(queryId),
      targetId: String(queryId),
    });
  }

  return { id: queryId };
}
