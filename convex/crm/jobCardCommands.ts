import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { scheduleCrmMetricSync, scheduleJobInvoiceMetricSync } from "./financeMetricSync";

import { JOB_CARD_STATUS as JOB_CARD_STATUS_DEFINITION } from "./jobCardConstants";

export const JOB_CARD_STATUS = JOB_CARD_STATUS_DEFINITION;

import {
  assertDateRangeOrder,
  canEditContractingRecord,
  canEditOperationsRecord,
  canSeeJobCardRecord,
  createActivity,
  deleteJobCardCascade,
  editorPatch,
  PERMISSIONS,
  publishWorkflowNotification,
  requireAnyPermission,
  requireHeadOrAdmin,
  requireStaff,
} from "./lib";
import { patchWithE2eOwnership } from "./lib/e2eOwnership";
import { tripEndMark } from "./lib/retentionSchedule";
import { buildJobCardListSearchText, markListSearchDirty } from "./listSearch";
import { assertJobCardHasNoLinkMoney } from "./paymentLinkGuards";
import { enqueueQueryCommercialProjections } from "./queryCommercialProjection";
import { notifyJobCardTripChange } from "./queryNotifications";
import { tripDetailsChange } from "./queryStatusPolicy";
import { assertStillAsSeen, type SeenValues, seenDate, seenNumber, seenText } from "./seenValues";
import { assertWholeJobCard } from "./tourManagerGroupScope";
import { wantTripFolder } from "./tripPassportFolders";

interface JobCardTripDetails {
  clientName?: string;
  confirmedPax?: number;
  destination?: string;
  roomCount?: number;
  travelEndDate?: string;
  travelStartDate?: string;
}

/** Only the details the office sent, ready to store: one left out keeps what the Job Card has. */
function enteredTripDetails(args: JobCardTripDetails) {
  const patch: JobCardTripDetails = {};
  if (args.clientName !== undefined) {
    patch.clientName = args.clientName.trim();
  }
  if (args.destination !== undefined) {
    patch.destination = args.destination.trim();
  }
  if (args.confirmedPax !== undefined) {
    patch.confirmedPax = args.confirmedPax;
  }
  if (args.roomCount !== undefined) {
    patch.roomCount = args.roomCount;
  }
  if (args.travelStartDate !== undefined) {
    patch.travelStartDate = args.travelStartDate;
  }
  if (args.travelEndDate !== undefined) {
    patch.travelEndDate = args.travelEndDate;
  }
  return patch;
}

export async function handleJobCardUpdate(
  ctx: MutationCtx,
  args: {
    clientName?: string;
    confirmedPax?: number;
    destination?: string;
    jobCardId: string;
    roomCount?: number;
    seen?: SeenValues;
    travelEndDate?: string;
    travelStartDate?: string;
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.MANAGE_JOB_CARDS,
    PERMISSIONS.MANAGE_OPERATIONS,
  ]);
  const id = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!id) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await ctx.db.get("jobCards", id);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!(canEditOperationsRecord(access, job) || canEditContractingRecord(access, job))) {
    throw new ConvexError("Only assigned SPOCs, collaborators, and heads can edit this Job Card");
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  if (args.confirmedPax !== undefined && args.confirmedPax < 1) {
    throw new ConvexError("Confirmed pax must be greater than zero");
  }
  assertStillAsSeen(args, {
    clientName: seenText("Client", job.clientName),
    confirmedPax: seenNumber("Confirmed Pax", job.confirmedPax || 1),
    destination: seenText("Destination", job.destination),
    roomCount: seenNumber("Room Count", job.roomCount ?? 0),
    travelEndDate: seenDate("Travel End", job.travelEndDate),
    travelStartDate: seenDate("Travel Start", job.travelStartDate),
  });
  assertDateRangeOrder(
    args.travelStartDate ?? job.travelStartDate,
    args.travelEndDate ?? job.travelEndDate,
    "Travel start date",
    "Travel end date"
  );

  const patch: RuntimeObject = { ...editorPatch(access), ...enteredTripDetails(args) };
  Object.assign(patch, tripEndMark(job, { ...job, ...patch }, Date.now()));
  patch.listSearchText = buildJobCardListSearchText({ ...job, ...patch });

  await patchWithE2eOwnership(ctx, "jobCards", id, patch);
  if (job.sacredSiteIds && patch.travelEndDate !== undefined) {
    await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncJobCardStamps, {
      jobCardId: id,
    });
  }
  await markListSearchDirty(ctx, "jobCards", String(id));
  await scheduleCrmMetricSync(ctx, "jobCards", String(id));
  await createActivity(ctx, access, {
    action: "updated",
    entityId: id,
    entityType: "jobCard",
    message: `${job.jobCode} updated`,
  });
  if (tripDetailsChange(job, args)) {
    await notifyJobCardTripChange(ctx, access, job, args);
  }
  if (patch.clientName !== undefined && patch.clientName !== job.clientName) {
    await wantTripFolder(ctx, id);
  }
  return { id };
}

export async function handleJobCardUpdateStatus(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
    status: "Open" | "In Operations" | "Ready for Departure" | "On Tour" | "Closed";
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.MANAGE_JOB_CARDS,
    PERMISSIONS.MANAGE_OPERATIONS,
    PERMISSIONS.MANAGE_FINANCE,
  ]);
  const id = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!id) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await ctx.db.get("jobCards", id);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!canEditOperationsRecord(access, job)) {
    throw new ConvexError(
      "Only assigned Operations SPOC, collaborators, and heads can update status"
    );
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  await patchWithE2eOwnership(ctx, "jobCards", id, {
    status: args.status,
    ...editorPatch(access),
  });
  await Promise.all([
    createActivity(ctx, access, {
      action: "status_updated",
      entityId: id,
      entityType: "jobCard",
      message: `${job.jobCode} moved to ${args.status}`,
    }),
    scheduleJobInvoiceMetricSync(ctx, id),
  ]);
  return { id };
}

export async function handleAddCollaborator(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
    staffId: string;
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.MANAGE_JOB_CARDS,
    PERMISSIONS.MANAGE_OPERATIONS,
    PERMISSIONS.MANAGE_CONTRACTING,
  ]);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff id");
  }
  const [job, staff] = await Promise.all([
    ctx.db.get("jobCards", jobCardId),
    ctx.db.get("staffUsers", staffId),
  ]);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  if (!staff?.active) {
    throw new ConvexError("Staff member not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!(canEditOperationsRecord(access, job) || canEditContractingRecord(access, job))) {
    throw new ConvexError("Only assigned SPOCs and heads can add collaborators");
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  const collaborators = new Set((job.collaboratorStaffIds ?? []).map(String));
  collaborators.add(String(staffId));
  await Promise.all([
    patchWithE2eOwnership(ctx, "jobCards", jobCardId, {
      collaboratorStaffIds: Array.from(collaborators).flatMap((id) => {
        const normalizedId = ctx.db.normalizeId("staffUsers", id);
        return normalizedId ? [normalizedId] : [];
      }),
      ...editorPatch(access),
    }),
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: {
        body: `${job.jobCode} was shared with you for collaboration.`,
        entityId: jobCardId,
        entityType: "jobCard",
        title: "Job Card access shared",
      },
      emailTargets: { kind: "staff", staffIds: [staffId] },
    }),
  ]);
  await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
  return { id: jobCardId };
}

export async function handleRemoveCollaborator(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
    staffId: string;
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.MANAGE_JOB_CARDS,
    PERMISSIONS.MANAGE_OPERATIONS,
    PERMISSIONS.MANAGE_CONTRACTING,
  ]);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff id");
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
    throw new ConvexError("Only assigned SPOCs and heads can remove collaborators");
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  await patchWithE2eOwnership(ctx, "jobCards", jobCardId, {
    collaboratorStaffIds: (job.collaboratorStaffIds ?? []).filter(
      (id) => String(id) !== String(staffId)
    ),
    ...editorPatch(access),
  });
  await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
  return { id: jobCardId };
}

export async function handleAssignOperationsOwner(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
    staffId: string;
  }
) {
  const access = await requireHeadOrAdmin(ctx, ["Operations Head"]);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff id");
  }
  const staff = await ctx.db.get("staffUsers", staffId);
  if (!staff?.active) {
    throw new ConvexError("Staff member not found");
  }
  const isOpsTeam = staff.roles.some((role) => ["Operations", "Operations Head"].includes(role));
  if (!isOpsTeam) {
    throw new ConvexError("Selected staff member is not on the operations team");
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  const ownerName = staff.name.trim();
  await Promise.all([
    patchWithE2eOwnership(ctx, "jobCards", jobCardId, {
      operationsOwnerId: staffId,
      operationsOwnerName: ownerName,
      updatedAt: Date.now(),
    }),
    createActivity(ctx, access, {
      action: "assigned_operations",
      entityId: jobCardId,
      entityType: "jobCard",
      message: `${job.jobCode} assigned to ${ownerName} (Operations)`,
    }),
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: {
        body: `You were assigned as operations owner for ${job.jobCode}.`,
        entityId: jobCardId,
        entityType: "jobCard",
        title: "Operations assignment",
      },
      emailRecipientPurpose: { field: "operationsOwnerId", kind: "assignment" },
      emailTargets: { kind: "staff", staffIds: [staffId] },
    }),
  ]);
  await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
  return { id: jobCardId };
}

export async function handleAssignContractingOwner(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
    staffId: string;
  }
) {
  const access = await requireHeadOrAdmin(ctx, ["Contracting Head", "Operations Head"]);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
  if (!staffId) {
    throw new ConvexError("Invalid staff id");
  }
  const staff = await ctx.db.get("staffUsers", staffId);
  if (!staff?.active) {
    throw new ConvexError("Staff member not found");
  }
  const isContractingTeam = staff.roles.some((role) =>
    ["Contracting", "Contracting Head"].includes(role)
  );
  if (!isContractingTeam) {
    throw new ConvexError("Selected staff member is not on the contracting team");
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  const ownerName = staff.name.trim();
  await Promise.all([
    patchWithE2eOwnership(ctx, "jobCards", jobCardId, {
      contractingOwnerId: staffId,
      contractingOwnerName: ownerName,
      updatedAt: Date.now(),
    }),
    createActivity(ctx, access, {
      action: "assigned_contracting",
      entityId: jobCardId,
      entityType: "jobCard",
      message: `${job.jobCode} assigned to ${ownerName} (Contracting)`,
    }),
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: {
        body: `You were assigned as contracting SPOC for ${job.jobCode}.`,
        entityId: jobCardId,
        entityType: "jobCard",
        title: "Contracting assignment",
      },
      emailRecipientPurpose: { field: "contractingOwnerId", kind: "assignment" },
      emailTargets: { kind: "staff", staffIds: [staffId] },
    }),
  ]);
  await scheduleCrmMetricSync(ctx, "jobCards", String(jobCardId));
  return { id: jobCardId };
}

export async function handleJobCardRemove(
  ctx: MutationCtx,
  args: {
    jobCardId: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_JOB_CARDS);
  const id = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!id) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await ctx.db.get("jobCards", id);
  if (!job) {
    const initiatedBy = access.authUserId ?? access.email;
    const existingOperation = await ctx.db
      .query("jobCardDeletionOperations")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", args.jobCardId))
      .order("desc")
      .first();
    if (existingOperation?.initiatedBy === initiatedBy) {
      return {
        id,
        operationId: existingOperation._id,
        status: existingOperation.status,
      };
    }
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  await assertJobCardHasNoLinkMoney(ctx, id);
  await createActivity(ctx, access, {
    action: "deleted",
    entityId: id,
    entityType: "jobCard",
    message: `${job.jobCode} deleted`,
  });
  const operationId = await deleteJobCardCascade(ctx, id, {
    initiatedBy: access.authUserId ?? access.email,
    initiatedByStaffId: access.staffId,
    jobCode: job.jobCode,
  });
  if (job.queryId) {
    await enqueueQueryCommercialProjections(ctx, [job.queryId]);
  }
  return { id, operationId, status: "running" as const };
}
