import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internalMutation } from "../_generated/server";
import { forgetConsentTurns } from "../lib/customerAppConsent";
import { forgetTravellerPhones } from "../lib/customerPhoneConsent";
import { discardExpensePartUploads } from "../lib/partUploads";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  deleteStorageFile,
  flushDeferredNotificationCleanup,
  type NotificationEntityIdentity,
} from "./lib";
import { mapInBoundedBatches } from "./paginationPolicy";
import { forgetKeptOf } from "./personalHashKept";

const JOB_CARD_CASCADE_PAGE_SIZE = 32;

const stageDefinitions = [
  ["travellers", "travellers", "traveller"],
  ["travellerCountMarks", "travellerCountMarks", "travellerCountMark"],
  ["passportVisaDeskChecks", "passportVisaDeskChecks", "passportVisaDeskCheck"],
  ["tripCounts", "tripCounts", "tripCount"],
  ["tripRoomTexts", "tripRoomTexts", "tripRoomText"],
  ["roomFillRequests", "roomFillRequests", "roomFillRequest"],
  ["roomFillRuns", "roomFillRuns", "roomFillRun"],
  ["roomFillStarts", "roomFillStarts", "roomFillStart"],
  // The scan before its rows: without it, a step still under way records nothing more.
  ["passportNameScanRuns", "passportNameScanRuns", "passportNameScan"],
  ["passportNameScanResults", "passportNameScanResults", "passportNameScanResult"],
  ["passportNameScanApplications", "passportNameScanApplications", "passportNameScanApplication"],
  ["travelBatches", "travelBatches", "travelBatch"],
  ["visaRecords", "visaRecords", "visaRecord"],
  ["flightSegments", "flightSegments", "flightSegment"],
  ["flightGroups", "flightGroups", "flightGroup"],
  ["pnrs", "pnrs", "pnr"],
  ["tickets", "tickets", "ticket"],
  ["seatAllocations", "seatAllocations", "seatAllocation"],
  ["hotels", "hotels", "hotel"],
  ["roomingListEntries", "roomingListEntries", "roomingListEntry"],
  ["tourManagerAssignments", "tourManagerAssignments", "tourManager"],
  ["tripContacts", "tripContacts", "tripContact"],
  ["tripPhotos", "tripPhotos", "tripPhoto"],
  ["travellerChecklists", "travellerChecklists", "travellerChecklist"],
  ["travellerChecklistStates", "travellerChecklistStates", "travellerChecklistState"],
  ["customerTripInvites", "customerTripInvites", "customerTripInvite"],
  ["customerTripAccessHolds", "customerTripAccessHolds", "customerTripAccessHold"],
  ["customerParentalConsents", "customerParentalConsents", "customerParentalConsent"],
  ["fieldHeadcountStops", "fieldHeadcountStops", "fieldHeadcountStop"],
  ["fieldAnnouncements", "fieldAnnouncements", "fieldAnnouncement"],
  ["postTourReports", "postTourReports", "postTourReport"],
  ["postTourFeedbackPhotos", "postTourFeedbackPhotos", "postTourFeedbackPhoto"],
  ["postTourFeedback", "postTourFeedback", "postTourFeedback"],
  ["travelerFeedbackPhotos", "travelerFeedbackPhotos", "travelerFeedbackPhoto"],
  ["travelerFeedbackResponses", "travelerFeedbackResponses", "travelerFeedbackResponse"],
  ["travelerFeedbackRequests", "travelerFeedbackRequests", "travelerFeedbackRequest"],
  ["vendors", "vendors", "vendor"],
  ["itineraries", "itineraries", "itinerary"],
  ["eventFlows", "eventFlows", "eventFlow"],
  ["checklistTasks", "checklistTasks", "checklistTask"],
  ["invoices", "invoices", "invoice"],
  ["additionalServices", "additionalServices", "additionalService"],
  ["expenseEntries", "expenseEntries", "expense"],
] as const;

type JobCardCascadeStage = (typeof stageDefinitions)[number][0];
type CascadeMetricSource =
  | "expenseEntries"
  | "invoices"
  | "pnrs"
  | "tickets"
  | "travellers"
  | "visaRecords";
const jobCardCascadeStageValidator = v.union(
  ...stageDefinitions.map(([stage]) => v.literal(stage))
);

function stageDefinition(stage: JobCardCascadeStage) {
  const definition = stageDefinitions.find(([candidate]) => candidate === stage);
  if (!definition) {
    throw new Error(`Unknown Job Card cascade stage: ${stage}`);
  }
  return definition;
}

function nextStage(stage: JobCardCascadeStage) {
  const index = stageDefinitions.findIndex(([candidate]) => candidate === stage);
  return stageDefinitions[index + 1]?.[0] ?? null;
}

async function nextCascadeRows(
  ctx: MutationCtx,
  tableName: (typeof stageDefinitions)[number][1],
  jobCardId: Id<"jobCards">
) {
  if (tableName === "customerTripInvites") {
    return await ctx.db
      .query(tableName)
      .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", jobCardId))
      .take(JOB_CARD_CASCADE_PAGE_SIZE);
  }
  if (tableName === "passportNameScanApplications") {
    return await ctx.db
      .query(tableName)
      .withIndex("by_jobCardId_and_travellerId", (q) => q.eq("jobCardId", jobCardId))
      .take(JOB_CARD_CASCADE_PAGE_SIZE);
  }
  if (tableName === "passportNameScanRuns") {
    return await ctx.db
      .query(tableName)
      .withIndex("by_jobCardId_and_startedAt", (q) => q.eq("jobCardId", jobCardId))
      .take(JOB_CARD_CASCADE_PAGE_SIZE);
  }
  return await ctx.db
    .query(tableName)
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(JOB_CARD_CASCADE_PAGE_SIZE);
}

function metricSourceForCascadeStage(stage: JobCardCascadeStage): CascadeMetricSource | null {
  switch (stage) {
    case "expenseEntries":
    case "invoices":
    case "pnrs":
    case "tickets":
    case "travellers":
    case "visaRecords":
      return stage;
    default:
      return null;
  }
}

function safeFailureSummary(cause: unknown) {
  if (cause instanceof Error && cause.message.includes("Invalid")) {
    return "Cleanup stopped because its deletion reference is no longer valid.";
  }
  return "Cleanup stopped before every linked record could be removed.";
}

async function failOperation(
  ctx: MutationCtx,
  operationId: Id<"jobCardDeletionOperations">,
  cause: unknown
) {
  const operation = await ctx.db.get("jobCardDeletionOperations", operationId);
  if (operation?.status !== "running") {
    return;
  }
  const now = Date.now();
  await ctx.db.patch("jobCardDeletionOperations", operationId, {
    failedAt: now,
    failureSummary: safeFailureSummary(cause),
    lastProgressAt: now,
    status: "failed",
  });
}

async function finalizeIfReady(ctx: MutationCtx, operationId: Id<"jobCardDeletionOperations">) {
  const operation = await ctx.db.get("jobCardDeletionOperations", operationId);
  if (operation?.status !== "running" || operation.stage !== "finishingDescendants") {
    return false;
  }
  const pendingWorker =
    (await ctx.db
      .query("jobCardDeletionWorkers")
      .withIndex("by_operation_status", (q) =>
        q.eq("operationId", operationId).eq("status", "pending")
      )
      .first()) ??
    (await ctx.db
      .query("jobCardDeletionWorkers")
      .withIndex("by_operation_status", (q) =>
        q.eq("operationId", operationId).eq("status", "running")
      )
      .first());
  if (pendingWorker) {
    return false;
  }
  const now = Date.now();
  await ctx.db.patch("jobCardDeletionOperations", operationId, {
    completedAt: now,
    lastProgressAt: now,
    stage: "complete",
    status: "complete",
  });
  // The trip is gone, so its places leave the passports of the travellers who joined it.
  const jobCardId = ctx.db.normalizeId("jobCards", operation.jobCardId);
  if (jobCardId) {
    await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncJobCardStamps, {
      jobCardId,
    });
  }
  return true;
}

async function startNextTravellerWorker(
  ctx: MutationCtx,
  operationId: Id<"jobCardDeletionOperations">
) {
  const running = await ctx.db
    .query("jobCardDeletionWorkers")
    .withIndex("by_operation_status", (q) =>
      q.eq("operationId", operationId).eq("status", "running")
    )
    .first();
  if (running) {
    return false;
  }
  const worker = await ctx.db
    .query("jobCardDeletionWorkers")
    .withIndex("by_operation_status", (q) =>
      q.eq("operationId", operationId).eq("status", "pending")
    )
    .first();
  if (worker?.kind !== "traveller" || !worker.workerKey.startsWith("traveller:")) {
    return false;
  }
  const travellerId = worker.workerKey.slice("traveller:".length);
  await ctx.db.patch("jobCardDeletionWorkers", worker._id, { status: "running" });
  await ctx.scheduler.runAfter(0, internal.crm.travellers.continueTravellerCleanup, {
    mode: "private",
    operationId,
    stage: "passportDetails",
    travellerId,
    workerId: worker._id,
  });
  return true;
}

async function completeWorker(
  ctx: MutationCtx,
  operationId: Id<"jobCardDeletionOperations">,
  workerId: Id<"jobCardDeletionWorkers">
) {
  const worker = await ctx.db.get("jobCardDeletionWorkers", workerId);
  if (!worker || worker.operationId !== operationId || worker.status === "complete") {
    return;
  }
  const now = Date.now();
  await ctx.db.patch("jobCardDeletionWorkers", workerId, { completedAt: now, status: "complete" });
  if (worker.kind === "traveller") {
    await ctx.scheduler.runAfter(0, internal.crm.jobCardDeletion.continueTravellerWorkerQueue, {
      operationId,
    });
    return;
  }
  await finalizeIfReady(ctx, operationId);
}

async function registerWorker(
  ctx: MutationCtx,
  operationId: Id<"jobCardDeletionOperations">,
  kind: "approval" | "traveller",
  workerKey: string,
  status: "pending" | "running" = "running"
) {
  const existing = await ctx.db
    .query("jobCardDeletionWorkers")
    .withIndex("by_operation_workerKey", (q) =>
      q.eq("operationId", operationId).eq("workerKey", workerKey)
    )
    .first();
  if (existing) {
    return existing._id;
  }
  return await ctx.db.insert("jobCardDeletionWorkers", {
    kind,
    operationId,
    status,
    workerKey,
  });
}

function incrementStageCount(
  stageCounts: Array<{ count: number; stage: string }>,
  stage: string,
  count: number
) {
  const existing = stageCounts.find((entry) => entry.stage === stage);
  return existing
    ? stageCounts.map((entry) =>
        entry.stage === stage ? { ...entry, count: entry.count + count } : entry
      )
    : [...stageCounts, { count, stage }];
}

const PHOTO_STAGES = new Set(["postTourFeedbackPhotos", "travelerFeedbackPhotos", "tripPhotos"]);

export const continueApprovalCleanup = internalMutation({
  args: {
    approvalEntityId: v.string(),
    approvalEntityType: v.string(),
    operationId: v.optional(v.id("jobCardDeletionOperations")),
    workerId: v.optional(v.id("jobCardDeletionWorkers")),
  },
  handler: async (ctx, args) => {
    try {
      const rows = await ctx.db
        .query("approvalRequests")
        .withIndex("by_entity", (q) =>
          q.eq("entityType", args.approvalEntityType).eq("entityId", args.approvalEntityId)
        )
        .take(JOB_CARD_CASCADE_PAGE_SIZE);
      await Promise.all(
        rows.map(async (row) => {
          await ctx.db.delete("approvalRequests", row._id);
          await scheduleCrmMetricSync(ctx, "approvalRequests", String(row._id));
        })
      );
      await flushDeferredNotificationCleanup(
        ctx,
        rows.map((row) => ({ entityId: String(row._id), entityType: "approval" }))
      );
      if (rows.length === JOB_CARD_CASCADE_PAGE_SIZE) {
        await ctx.scheduler.runAfter(0, internal.crm.jobCardDeletion.continueApprovalCleanup, args);
      } else if (args.operationId && args.workerId) {
        await completeWorker(ctx, args.operationId, args.workerId);
      }
      return { complete: rows.length < JOB_CARD_CASCADE_PAGE_SIZE, deleted: rows.length };
    } catch (error) {
      if (args.operationId) {
        await failOperation(ctx, args.operationId, error);
        return { complete: false, deleted: 0 };
      }
      throw error;
    }
  },
  returns: v.object({ complete: v.boolean(), deleted: v.number() }),
});

export const continueTravellerWorkerQueue = internalMutation({
  args: { operationId: v.id("jobCardDeletionOperations") },
  handler: async (ctx, args) => {
    const started = await startNextTravellerWorker(ctx, args.operationId);
    if (!started) {
      await finalizeIfReady(ctx, args.operationId);
    }
    return { started };
  },
  returns: v.object({ started: v.boolean() }),
});

export const continueJobCardCascade = internalMutation({
  args: {
    jobCardId: v.string(),
    operationId: v.id("jobCardDeletionOperations"),
    stage: jobCardCascadeStageValidator,
  },
  handler: async (ctx, args) => {
    try {
      const operation = await ctx.db.get("jobCardDeletionOperations", args.operationId);
      if (operation?.status !== "running" || operation.stage !== args.stage) {
        return { complete: operation?.status === "complete", deleted: 0 };
      }
      const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
      if (!jobCardId) {
        throw new Error("Invalid Job Card cleanup identity");
      }
      const [, tableName, entityType] = stageDefinition(args.stage);
      const rows = await nextCascadeRows(ctx, tableName, jobCardId);
      const notifications: NotificationEntityIdentity[] = [];
      const metricSource = metricSourceForCascadeStage(args.stage);
      if (args.stage === "travellers") {
        // Before the travellers go: without the key that keeps a STOP, this stops with all of them there.
        // One at a time, because two of them can share a number.
        await mapInBoundedBatches(
          // SAFETY: this stage only loads travellers rows.
          rows as Doc<"travellers">[],
          async (traveller) => await forgetTravellerPhones(ctx, traveller),
          1
        );
      }
      await Promise.all(
        rows.map(async (row) => {
          if (PHOTO_STAGES.has(args.stage) && "storageId" in row) {
            await deleteStorageFile(ctx, row.storageId, "Job Card photo");
            if ("thumbnailStorageId" in row) {
              await deleteStorageFile(ctx, row.thumbnailStorageId, "Job Card photo thumbnail");
            }
          }
          if (args.stage === "travellers") {
            await registerWorker(
              ctx,
              args.operationId,
              "traveller",
              `traveller:${String(row._id)}`,
              "pending"
            );
          }
          if (args.stage === "expenseEntries") {
            if ("proofAttachmentId" in row && row.proofAttachmentId) {
              const attachment = await ctx.db.get("attachments", row.proofAttachmentId);
              if (attachment) {
                await deleteStorageFile(ctx, attachment.storageId, "expense proof");
                await ctx.db.delete("attachments", attachment._id);
              }
            }
            // SAFETY: this stage only loads expenseEntries rows.
            await discardExpensePartUploads(ctx, row._id as Id<"expenseEntries">);
            const workerId = await registerWorker(
              ctx,
              args.operationId,
              "approval",
              `approval:${String(row._id)}`
            );
            await ctx.scheduler.runAfter(0, internal.crm.jobCardDeletion.continueApprovalCleanup, {
              approvalEntityId: String(row._id),
              approvalEntityType: "expense",
              operationId: args.operationId,
              workerId,
            });
          }
          notifications.push({ entityId: String(row._id), entityType });
          await ctx.db.delete(row._id);
          if (metricSource) {
            await scheduleCrmMetricSync(ctx, metricSource, String(row._id));
          }
        })
      );
      await flushDeferredNotificationCleanup(ctx, notifications);
      if (args.stage === "travellers") {
        // SAFETY: this stage only loads travellers rows.
        const travellerIds = rows.map((row) => row._id as Id<"travellers">);
        await forgetConsentTurns(ctx, jobCardId, travellerIds);
        await forgetKeptOf(ctx, travellerIds);
        await ctx.scheduler.runAfter(0, internal.crm.jobCardDeletion.continueTravellerWorkerQueue, {
          operationId: args.operationId,
        });
      }

      const followingStage =
        rows.length === JOB_CARD_CASCADE_PAGE_SIZE ? args.stage : nextStage(args.stage);
      const now = Date.now();
      await ctx.db.patch("jobCardDeletionOperations", args.operationId, {
        deletedCount: operation.deletedCount + rows.length,
        lastProgressAt: now,
        stage: followingStage ?? "finishingDescendants",
        stageCounts: incrementStageCount(operation.stageCounts, args.stage, rows.length),
      });
      if (followingStage) {
        await ctx.scheduler.runAfter(0, internal.crm.jobCardDeletion.continueJobCardCascade, {
          jobCardId: args.jobCardId,
          operationId: args.operationId,
          stage: followingStage,
        });
      } else {
        await finalizeIfReady(ctx, args.operationId);
      }
      return { complete: !followingStage, deleted: rows.length };
    } catch (error) {
      await failOperation(ctx, args.operationId, error);
      return { complete: false, deleted: 0 };
    }
  },
  returns: v.object({ complete: v.boolean(), deleted: v.number() }),
});

export async function completeJobCardDeletionWorker(
  ctx: MutationCtx,
  operationId: Id<"jobCardDeletionOperations">,
  workerId: Id<"jobCardDeletionWorkers">
) {
  await completeWorker(ctx, operationId, workerId);
}

export async function failJobCardDeletionOperation(
  ctx: MutationCtx,
  operationId: Id<"jobCardDeletionOperations">,
  cause: unknown
) {
  await failOperation(ctx, operationId, cause);
}
