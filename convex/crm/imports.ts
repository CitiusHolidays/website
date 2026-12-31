import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "../_generated/server";
import {
  importFailureValidator,
  portalAccessArgumentValidator,
} from "../lib/importContractValidators";
import {
  bookedFlightChangesValidator,
  listBookedFlightChangesHandler,
} from "./bookedFlightChanges";
import { earlierImportValidator } from "./earlierImportValues";
import {
  commitFlightImportHandler,
  flightGroupInput,
  listFlightItineraryHandler,
} from "./flightImports";
import {
  importGuestPageValidator,
  importGuestValidator,
  listImportGuestsHandler,
  openImportPassportsHandler,
} from "./importGuests";
import {
  flightImportResultValidator,
  flightItineraryListPageResultValidator,
  guardianImportLinkResultValidator,
  passengerExportOperationListValidator,
  passengerImportMatchesValidator,
  passengerImportOperationListValidator,
} from "./importReturnContracts";
import { exportKindValidator, internalPassengerImportRow } from "./importRowValidators";
import { purgeExpiredPassengerExportsHandler } from "./passengerExportCleanup";
import {
  beginPassengerExportOperationHandler,
  completePassengerExportOperationHandler,
  failPassengerExportOperationHandler,
  getAuthorizedPassengerExportOperationHandler,
  listMyPassengerExportOperationsHandler,
  logPassengerExportHandler,
  passengerExportOperationDocumentValidator,
  stagePassengerExportArtifactHandler,
  updatePassengerExportOperationHandler,
} from "./passengerExportOperations";
import {
  getPassengerExportPassportPageHandler,
  getPassengerExportSourcePageHandler,
} from "./passengerExportSource";
import {
  passengerExportPassportPageValidator,
  passengerExportSourcePageValidator,
} from "./passengerExportSourceContract";
import { sheetMateValidator, sheetPassportNumberValidator } from "./passengerImportMatching";
import {
  beginPassengerImportOperationHandler,
  completePassengerImportOperationHandler,
  listMyPassengerImportOperationsHandler,
  logPassengerImportActivityHandler,
  recordPassengerImportOperationBatchHandler,
} from "./passengerImportOperations";
import {
  claimPassengerImportOperationBatchHandler,
  finalizePassengerImportBatchHandler,
  getPassengerImportBatchResultHandler,
} from "./passengerImportReceipts";
import {
  commitPassengerImportRowHandler,
  importErrorResultValidator,
  importRowResultValidator,
  passengerImportBatchResultValidator,
  passengerImportMatchDecisionValidator,
  passengerImportOperationBatchValidator,
  previewPassengerImportRowsHandler,
} from "./passengerImportRows";
import { resolveImportedGuardianLinksHandler } from "./travellerGuardians";

export const previewPassengerImportRows = internalQuery({
  args: {
    access: portalAccessArgumentValidator,
    batchId: v.optional(v.string()),
    conflictedRowIds: v.optional(v.array(v.string())),
    earlierSourceDigests: v.optional(v.array(v.string())),
    guestPages: v.optional(v.array(v.array(importGuestValidator))),
    jobCardId: v.id("jobCards"),
    operationId: v.optional(v.id("passengerImportOperations")),
    otherPassportNumbers: v.optional(v.array(sheetPassportNumberValidator)),
    otherRows: v.optional(v.array(sheetMateValidator)),
    rows: v.array(internalPassengerImportRow),
    sourceDigest: v.optional(v.string()),
  },
  handler: previewPassengerImportRowsHandler,
  returns: passengerImportMatchesValidator,
});

export const listImportGuests = internalQuery({
  args: {
    access: portalAccessArgumentValidator,
    cursor: v.union(v.string(), v.null()),
    jobCardId: v.id("jobCards"),
  },
  handler: listImportGuestsHandler,
  returns: importGuestPageValidator,
});

export const openImportPassports = internalQuery({
  args: {
    access: portalAccessArgumentValidator,
    jobCardId: v.id("jobCards"),
    travellerIds: v.array(v.id("travellers")),
  },
  handler: openImportPassportsHandler,
  returns: v.array(v.union(v.string(), v.null())),
});

export const commitPassengerImportRow = internalMutation({
  args: {
    access: portalAccessArgumentValidator,
    expectedTravellerId: v.optional(v.id("travellers")),
    initialPnrSeats: v.optional(v.array(v.object({ pnrCode: v.string(), seatCount: v.number() }))),
    jobCardId: v.id("jobCards"),
    matchDecision: v.optional(passengerImportMatchDecisionValidator),
    mergedPassportPayload: v.optional(v.string()),
    operationBatch: v.optional(passengerImportOperationBatchValidator),
    row: internalPassengerImportRow,
  },
  handler: commitPassengerImportRowHandler,
  returns: v.union(
    v.object({
      accepted: v.number(),
      created: v.number(),
      errors: v.array(importErrorResultValidator),
      failed: v.number(),
      processed: v.number(),
      remaining: v.number(),
      roomSummary: v.record(v.string(), v.number()),
      rowResults: v.array(importRowResultValidator),
      total: v.number(),
      travellerId: v.id("travellers"),
      updated: v.number(),
    }),
    v.object({ changedSinceCheck: v.string() }),
    v.object({ mergePassportWith: v.string() }),
    v.object({ conflictMessage: v.string() })
  ),
});

/** Links imported minors to their sheet-named guardian once the whole sheet is committed. */
export const resolveImportedGuardianLinks = internalMutation({
  args: {
    access: portalAccessArgumentValidator,
    jobCardId: v.id("jobCards"),
  },
  handler: resolveImportedGuardianLinksHandler,
  returns: guardianImportLinkResultValidator,
});

export const claimPassengerImportOperationBatch = internalMutation({
  args: {
    batchId: v.string(),
    batchIndex: v.number(),
    earlierBatchIds: v.optional(v.array(v.string())),
    operationId: v.id("passengerImportOperations"),
    rowCount: v.number(),
  },
  handler: claimPassengerImportOperationBatchHandler,
  returns: v.object({
    mode: v.union(
      v.literal("process"),
      v.literal("replay"),
      v.literal("resume"),
      v.literal("wait")
    ),
  }),
});

export const getPassengerImportBatchResult = internalQuery({
  args: {
    batchId: v.string(),
    jobCardId: v.id("jobCards"),
    operationId: v.id("passengerImportOperations"),
    replay: v.boolean(),
    uploadId: v.optional(v.string()),
  },
  handler: getPassengerImportBatchResultHandler,
  returns: v.union(v.null(), passengerImportBatchResultValidator),
});

export const finalizePassengerImportBatch = internalMutation({
  args: {
    accepted: v.number(),
    batchId: v.string(),
    created: v.number(),
    errors: v.array(importFailureValidator),
    failed: v.number(),
    jobCardId: v.id("jobCards"),
    operationId: v.id("passengerImportOperations"),
    processed: v.number(),
    remaining: v.number(),
    roomSummary: v.record(v.string(), v.number()),
    status: v.union(v.literal("completed"), v.literal("retryable")),
    updated: v.number(),
  },
  handler: finalizePassengerImportBatchHandler,
  returns: v.null(),
});

export const beginPassengerImportOperation = internalMutation({
  args: {
    access: portalAccessArgumentValidator,
    batchTotal: v.number(),
    earlier: v.optional(earlierImportValidator),
    importKinds: v.array(v.string()),
    jobCardId: v.id("jobCards"),
    sourceDigest: v.string(),
    total: v.number(),
  },
  handler: beginPassengerImportOperationHandler,
  returns: v.id("passengerImportOperations"),
});

export const recordPassengerImportOperationBatch = internalMutation({
  args: {
    accepted: v.number(),
    batchId: v.string(),
    batchIndex: v.number(),
    conflictedRowIds: v.optional(v.array(v.string())),
    created: v.number(),
    createdBefore: v.optional(v.number()),
    errorSummary: v.object({ retryable: v.number(), terminal: v.number() }),
    failed: v.number(),
    introducedPassports: v.optional(
      v.array(v.object({ passportNumberHash: v.string(), travellerId: v.id("travellers") }))
    ),
    operationId: v.id("passengerImportOperations"),
    processed: v.number(),
    remaining: v.number(),
    roomSummary: v.record(v.string(), v.number()),
    status: v.union(v.literal("completed"), v.literal("retryable")),
    updated: v.number(),
    uploadId: v.optional(v.string()),
  },
  handler: recordPassengerImportOperationBatchHandler,
  returns: v.null(),
});

export const completePassengerImportOperation = internalMutation({
  args: { operationId: v.id("passengerImportOperations") },
  handler: completePassengerImportOperationHandler,
  returns: v.boolean(),
});

export const logPassengerImportActivity = internalMutation({
  args: {
    access: portalAccessArgumentValidator,
    importedCount: v.number(),
    importKind: v.string(),
    jobCardId: v.id("jobCards"),
    operationId: v.optional(v.id("passengerImportOperations")),
  },
  handler: logPassengerImportActivityHandler,
  returns: v.null(),
});

export const commitFlightImport = mutation({
  args: {
    acceptedChanges: v.optional(v.string()),
    groups: v.array(flightGroupInput),
    jobCardId: v.id("jobCards"),
  },
  handler: commitFlightImportHandler,
  returns: flightImportResultValidator,
});

export const listBookedFlightChanges = query({
  args: { groups: v.array(flightGroupInput), jobCardId: v.id("jobCards") },
  handler: listBookedFlightChangesHandler,
  returns: bookedFlightChangesValidator,
});

export const listMyPassengerImportOperations = query({
  args: { referenceNow: v.number() },
  handler: listMyPassengerImportOperationsHandler,
  returns: passengerImportOperationListValidator,
});

export const getPassengerExportSourcePage = internalQuery({
  args: {
    access: portalAccessArgumentValidator,
    exportKind: exportKindValidator,
    jobCardId: v.id("jobCards"),
    paginationOpts: paginationOptsValidator,
    verifiedPassportsOnly: v.boolean(),
  },
  handler: (ctx, args) => getPassengerExportSourcePageHandler(ctx, args),
  returns: passengerExportSourcePageValidator,
});

export const getPassengerExportPassportPage = internalQuery({
  args: {
    access: portalAccessArgumentValidator,
    exportKind: exportKindValidator,
    jobCardId: v.id("jobCards"),
    paginationOpts: paginationOptsValidator,
  },
  handler: (ctx, args) => getPassengerExportPassportPageHandler(ctx, args),
  returns: passengerExportPassportPageValidator,
});

export const beginPassengerExportOperation = internalMutation({
  args: {
    access: portalAccessArgumentValidator,
    commandId: v.string(),
    exportKind: exportKindValidator,
    jobCardId: v.id("jobCards"),
    leaseId: v.string(),
    verifiedPassportsOnly: v.optional(v.boolean()),
  },
  handler: beginPassengerExportOperationHandler,
  returns: v.object({
    operationId: v.id("passengerExportOperations"),
    replayed: v.boolean(),
  }),
});

export const updatePassengerExportOperation = internalMutation({
  args: {
    leaseId: v.string(),
    operationId: v.id("passengerExportOperations"),
    rowsProcessed: v.number(),
  },
  handler: updatePassengerExportOperationHandler,
  returns: v.null(),
});

export const completePassengerExportOperation = internalMutation({
  args: {
    leaseId: v.string(),
    operationId: v.id("passengerExportOperations"),
    rowsProcessed: v.number(),
  },
  handler: completePassengerExportOperationHandler,
  returns: v.null(),
});

export const stagePassengerExportArtifact = internalMutation({
  args: {
    fileName: v.string(),
    leaseId: v.string(),
    operationId: v.id("passengerExportOperations"),
    storageId: v.id("_storage"),
  },
  handler: stagePassengerExportArtifactHandler,
  returns: v.null(),
});

export const failPassengerExportOperation = internalMutation({
  args: {
    artifactDeleted: v.boolean(),
    errorCode: v.string(),
    leaseId: v.string(),
    operationId: v.id("passengerExportOperations"),
  },
  handler: failPassengerExportOperationHandler,
  returns: v.null(),
});

export const getPassengerExportOperation = internalQuery({
  args: { operationId: v.id("passengerExportOperations") },
  handler: async (ctx, args) => await ctx.db.get("passengerExportOperations", args.operationId),
  returns: v.union(passengerExportOperationDocumentValidator, v.null()),
});

export const getAuthorizedPassengerExportOperation = internalQuery({
  args: { access: portalAccessArgumentValidator, operationId: v.string() },
  handler: getAuthorizedPassengerExportOperationHandler,
  returns: passengerExportOperationDocumentValidator,
});

export const purgeExpiredPassengerExports = internalMutation({
  args: {},
  handler: purgeExpiredPassengerExportsHandler,
  returns: v.object({ expired: v.number(), scheduled: v.boolean() }),
});

export const listMyPassengerExportOperations = query({
  args: { referenceNow: v.number() },
  handler: listMyPassengerExportOperationsHandler,
  returns: passengerExportOperationListValidator,
});

export const logPassengerExport = internalMutation({
  args: {
    access: portalAccessArgumentValidator,
    exportKind: v.optional(exportKindValidator),
    jobCardId: v.id("jobCards"),
    rowCount: v.number(),
    // Absent for the exceptions sheet, which prints no passport detail.
    verifiedPassportsOnly: v.optional(v.boolean()),
  },
  handler: logPassengerExportHandler,
  returns: v.null(),
});

export const listFlightItinerary = query({
  args: {
    jobCardId: v.optional(v.id("jobCards")),
    paginationOpts: paginationOptsValidator,
  },
  handler: listFlightItineraryHandler,
  returns: flightItineraryListPageResultValidator,
});
