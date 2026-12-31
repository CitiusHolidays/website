import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { DEFAULT_CHECKLIST } from "./jobCardConstants";
import {
  assertDateExists,
  assertDateRangeOrder,
  canEditContractingRecord,
  canEditOperationsRecord,
  canSeeJobCardRecord,
  createActivity,
  editorPatch,
  notifyStaffInApp,
  PERMISSIONS,
  type PortalAccess,
  requireAnyPermission,
} from "./lib";
import { tripEndMark } from "./lib/retentionSchedule";
import { describeTripDetailsChange, tripDetailsChange } from "./queryStatusPolicy";
import {
  assertStillAsSeen,
  type SeenValues,
  seenDate,
  seenLink,
  seenNumber,
  seenText,
} from "./seenValues";
import { assertWholeJobCard } from "./tourManagerGroupScope";
import {
  formatTravelBatchCode,
  loadTravelBatchCount,
  nextTravelBatchIdentity,
  parseTravelBatchSequence,
  travelBatchPatchFromArgs,
} from "./travelBatchPolicy";

interface CreateTravelBatchArgs {
  confirmedPax?: number;
  contractingOwnerId?: string;
  contractingOwnerName?: string;
  destination?: string;
  jobCardId: string;
  operationsOwnerId?: string;
  operationsOwnerName?: string;
  roomCount?: number;
  status?: Doc<"travelBatches">["status"];
  ticketingOwnerId?: string;
  ticketingOwnerName?: string;
  tourManagerName?: string;
  travelEndDate?: string;
  travelStartDate?: string;
}

function buildTravelBatchPayload(
  args: CreateTravelBatchArgs,
  job: Doc<"jobCards">,
  jobCardId: Id<"jobCards">,
  access: PortalAccess,
  identity: ReturnType<typeof nextTravelBatchIdentity>,
  confirmedPax: number,
  travelStartDate: string,
  travelEndDate: string,
  now: number
) {
  return {
    jobCardId,
    ...identity,
    confirmedPax,
    contractingOwnerId: args.contractingOwnerId ?? job.contractingOwnerId,
    contractingOwnerName: args.contractingOwnerName?.trim() ?? job.contractingOwnerName ?? "",
    destination: args.destination?.trim() ?? job.destination ?? "",
    operationsOwnerId: args.operationsOwnerId ?? job.operationsOwnerId,
    operationsOwnerName: args.operationsOwnerName?.trim() ?? job.operationsOwnerName ?? "",
    paymentTerms: job.paymentTerms ?? null,
    preDepartureChecklist: job.preDepartureChecklist ?? DEFAULT_CHECKLIST,
    queryType: job.queryType,
    roomCount: args.roomCount ?? job.roomCount ?? 0,
    status: args.status ?? job.status,
    ticketingOwnerId: args.ticketingOwnerId ?? job.ticketingOwnerId,
    ticketingOwnerName: args.ticketingOwnerName?.trim() ?? job.ticketingOwnerName ?? "",
    tourManagerName: args.tourManagerName?.trim() ?? job.tourManagerName ?? "",
    travelEndDate,
    travelStartDate,
    ...tripEndMark(null, { travelEndDate, travelStartDate }, now),
    ...editorPatch(access),
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    updatedAt: now,
  };
}

export async function handleCreateTravelBatch(ctx: MutationCtx, args: CreateTravelBatchArgs) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.MANAGE_JOB_CARDS,
    PERMISSIONS.MANAGE_OPERATIONS,
  ]);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!(canEditOperationsRecord(access, job) || canEditContractingRecord(access, job))) {
    throw new ConvexError(
      "Only assigned SPOCs, collaborators, and heads can create Travel Batches"
    );
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  const confirmedPax = args.confirmedPax ?? job.confirmedPax;
  if (confirmedPax < 1) {
    throw new ConvexError("Confirmed pax must be greater than zero");
  }
  const travelStartDate = args.travelStartDate ?? job.travelStartDate ?? "";
  const travelEndDate = args.travelEndDate ?? job.travelEndDate ?? "";
  assertDateExists("Travel start date", args.travelStartDate, job.travelStartDate);
  assertDateExists("Travel end date", args.travelEndDate, job.travelEndDate);
  assertDateRangeOrder(travelStartDate, travelEndDate, "Travel start date", "Travel end date");

  const currentBatchCount = await loadTravelBatchCount(ctx, job);
  const identity = nextTravelBatchIdentity(
    job.jobCode,
    currentBatchCount > 0 ? [{ batchCode: formatTravelBatchCode(currentBatchCount) }] : []
  );
  const now = Date.now();
  const batchPayload = buildTravelBatchPayload(
    args,
    job,
    jobCardId,
    access,
    identity,
    confirmedPax,
    travelStartDate,
    travelEndDate,
    now
  );
  const id = await ctx.db.insert("travelBatches", batchPayload);
  await ctx.db.patch("jobCards", jobCardId, {
    travelBatchCount: parseTravelBatchSequence(identity.batchCode),
  });
  await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
  await createActivity(ctx, access, {
    action: "travel_batch_created",
    entityId: jobCardId,
    entityType: "jobCard",
    message: `${identity.batchReference} created`,
  });
  return { id, ...identity };
}

export async function handleUpdateTravelBatch(
  ctx: MutationCtx,
  args: {
    confirmedPax?: number;
    contractingOwnerId?: string;
    contractingOwnerName?: string;
    destination?: string;
    operationsOwnerId?: string;
    operationsOwnerName?: string;
    roomCount?: number;
    seen?: SeenValues;
    status?: string;
    ticketingOwnerId?: string;
    ticketingOwnerName?: string;
    tourManagerName?: string;
    travelBatchId: string;
    travelEndDate?: string;
    travelStartDate?: string;
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.MANAGE_JOB_CARDS,
    PERMISSIONS.MANAGE_OPERATIONS,
  ]);
  const travelBatchId = ctx.db.normalizeId("travelBatches", args.travelBatchId);
  if (!travelBatchId) {
    throw new ConvexError("Invalid Travel Batch id");
  }
  const batch = await ctx.db.get("travelBatches", travelBatchId);
  if (!batch) {
    throw new ConvexError("Travel Batch not found");
  }
  const job = await ctx.db.get("jobCards", batch.jobCardId);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!(canEditOperationsRecord(access, job) || canEditContractingRecord(access, job))) {
    throw new ConvexError(
      "Only assigned SPOCs, collaborators, and heads can update Travel Batches"
    );
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  if (args.confirmedPax !== undefined && args.confirmedPax < 1) {
    throw new ConvexError("Confirmed pax must be greater than zero");
  }
  assertStillAsSeen(args, {
    confirmedPax: seenNumber("Confirmed Pax", batch.confirmedPax),
    contractingOwnerId: seenLink(
      "Contracting SPOC",
      batch.contractingOwnerId,
      batch.contractingOwnerName
    ),
    contractingOwnerName: seenText("Contracting SPOC", batch.contractingOwnerName),
    destination: seenText("Destination", batch.destination),
    operationsOwnerId: seenLink(
      "Operations SPOC",
      batch.operationsOwnerId,
      batch.operationsOwnerName
    ),
    operationsOwnerName: seenText("Operations SPOC", batch.operationsOwnerName),
    roomCount: seenNumber("Room Count", batch.roomCount ?? 0),
    status: seenText("Status", batch.status),
    ticketingOwnerId: seenLink("Ticketing SPOC", batch.ticketingOwnerId, batch.ticketingOwnerName),
    ticketingOwnerName: seenText("Ticketing SPOC", batch.ticketingOwnerName),
    tourManagerName: seenText("Tour Manager", batch.tourManagerName),
    travelEndDate: seenDate("Travel End", batch.travelEndDate),
    travelStartDate: seenDate("Travel Start", batch.travelStartDate),
  });
  assertDateRangeOrder(
    args.travelStartDate ?? batch.travelStartDate,
    args.travelEndDate ?? batch.travelEndDate,
    "Travel start date",
    "Travel end date"
  );

  const patch = {
    ...travelBatchPatchFromArgs(args),
    ...editorPatch(access),
  };
  Object.assign(patch, tripEndMark(batch, { ...batch, ...patch }, Date.now()));
  await ctx.db.patch("travelBatches", travelBatchId, patch);
  if (args.travelEndDate !== undefined) {
    await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncJobCardStamps, {
      jobCardId: batch.jobCardId,
    });
  }
  await createActivity(ctx, access, {
    action: "travel_batch_updated",
    entityId: batch.jobCardId,
    entityType: "jobCard",
    message: `${batch.batchReference} updated`,
  });
  if (tripDetailsChange(batch, args)) {
    await notifyStaffInApp(
      ctx,
      access,
      [
        batch.contractingOwnerId || job.contractingOwnerId,
        batch.ticketingOwnerId || job.ticketingOwnerId,
        batch.operationsOwnerId || job.operationsOwnerId,
      ],
      {
        body: `${batch.batchReference} of ${job.jobCode} was changed by ${access.name}. ${describeTripDetailsChange(batch, args)}`,
        entityId: job._id,
        entityType: "jobCard",
        title: "Travel dates or destination changed",
      }
    );
  }
  return { id: travelBatchId };
}
