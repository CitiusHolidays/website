"use node";

import { randomUUID } from "node:crypto";
import type { PaginationOptions } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";
import type { PassengerExportPassportCounts } from "../../src/lib/portal/passengerExportContract";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { type ActionCtx, action, internalAction } from "../_generated/server";
import { portalAccessArgumentValidator } from "../lib/importContractValidators";
import { propertiesWhen, type RuntimeValue } from "../lib/runtimeValues";
import { previewImportRows } from "./importPreview";
import {
  passengerExportDownloadValidator,
  passengerExportOperationResultValidator,
  passengerExportPassportCountsValidator,
  passengerImportCommitResultValidator,
  passengerImportPreviewResultValidator,
} from "./importReturnContracts";
import {
  chunkRows,
  exportKindValidator,
  IMPORT_BATCH_SIZE,
  mergeRoomSummaries,
  prepareOtherRows,
  preparePassengerRows,
  publicPassengerImportRow,
} from "./importRows";
import { importCheckValidator, importRowChoiceValidator } from "./importRowValidators";
import { IMPORT_WORKER_CONCURRENCY, mapWithConcurrency } from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { CRM_LIST_MAX_ROWS_READ } from "./paginationPolicy";
import { countPassengerExportPassportsAction } from "./passengerExportCounts";
import { continuePassengerExportRef } from "./passengerExportFunctionReferences";
import { PASSENGER_EXPORT_SOURCE_PAGE_SIZE } from "./passengerExportPolicy";
import { continuePassengerExportAction } from "./passengerExportWorker";
import {
  commitPassengerImportAction,
  type PassengerImportCommitResult,
  sheetDigests,
} from "./passengerImportCommit";
import { publicSheetMateValidator } from "./passengerImportMatching";
import { canManagePassengerKinds, canViewPassengerKinds } from "./passengerKindPolicy";
import { runTravellerImport } from "./travellerImportPause";

const COMMAND_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
async function requireImportAccess(
  ctx: ActionCtx,
  rows: Array<{ importKind?: unknown }>
): Promise<PortalAccess> {
  const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
  if (!access?.allowed) {
    throw new ConvexError("FORBIDDEN");
  }

  const kinds = Array.from(new Set(rows.map((row) => row.importKind ?? "passenger")));
  if (!canManagePassengerKinds(access, kinds)) {
    throw new ConvexError("FORBIDDEN");
  }
  return access;
}

async function requireExportAccess(
  ctx: ActionCtx,
  exportKind: RuntimeValue
): Promise<PortalAccess> {
  const access = await ctx.runQuery(api.crm.staff.getMyPortalAccess);
  if (!access?.allowed) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!canViewPassengerKinds(access, [exportKind])) {
    throw new ConvexError("FORBIDDEN");
  }
  return access;
}

export function passengerExportPaginationOptions(cursor: string | null): PaginationOptions {
  return {
    cursor,
    maximumRowsRead: CRM_LIST_MAX_ROWS_READ,
    numItems: PASSENGER_EXPORT_SOURCE_PAGE_SIZE,
  };
}

export const previewPassengerImport = action({
  args: {
    jobCardId: v.id("jobCards"),
    otherPassportNumbers: v.optional(v.array(v.string())),
    otherRows: v.optional(v.array(publicSheetMateValidator)),
    rows: v.array(publicPassengerImportRow),
    sourceDigest: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Infer<typeof passengerImportPreviewResultValidator>> => {
    if (args.rows.length > IMPORT_BATCH_SIZE) {
      throw new ConvexError(`Passenger import previews cannot exceed ${IMPORT_BATCH_SIZE} rows`);
    }
    const access = await requireImportAccess(ctx, args.rows);
    const preparedRows = preparePassengerRows(args.rows);
    const batches = chunkRows(preparedRows, IMPORT_BATCH_SIZE);
    const otherRowsOfSheet = prepareOtherRows(args);
    const { earlierSourceDigests, sourceDigest } = sheetDigests(args.sourceDigest ?? "");
    let roomSummary: Record<string, number> = {};

    const batchResults = await mapWithConcurrency(batches, IMPORT_WORKER_CONCURRENCY, (batch) =>
      previewImportRows(ctx, {
        ...otherRowsOfSheet,
        access,
        jobCardId: args.jobCardId,
        rows: batch,
        ...propertiesWhen(args.sourceDigest, () => ({ earlierSourceDigests, sourceDigest })),
      })
    );
    for (const result of batchResults) {
      roomSummary = mergeRoomSummaries(roomSummary, result.roomSummary ?? {});
    }

    return {
      groupsNotFound: batchResults.flatMap((result) =>
        "groupsNotFound" in result ? result.groupsNotFound : []
      ),
      groupsOnJobCard: batchResults.flatMap((result) =>
        "groupsOnJobCard" in result ? result.groupsOnJobCard : []
      ),
      roomSummary,
      rows: batchResults.flatMap((result) =>
        result.rows.map(({ basis: _basis, sameNameTravellerIds: _sameName, ...row }) => row)
      ),
    };
  },
  returns: passengerImportPreviewResultValidator,
});

export const commitPassengerImport = action({
  args: {
    /** What the check showed, so that nothing saved since is overwritten unseen. */
    check: v.optional(importCheckValidator),
    /** By row id. A row without a choice keeps what is saved, and adds nobody whom staff removed. */
    choices: v.optional(v.record(v.string(), importRowChoiceValidator)),
    initialPnrSeats: v.optional(v.array(v.object({ pnrCode: v.string(), seatCount: v.number() }))),
    jobCardId: v.id("jobCards"),
    operation: v.optional(
      v.object({
        batchIndex: v.number(),
        batchTotal: v.number(),
        complete: v.boolean(),
        importKinds: v.array(v.string()),
        sourceDigest: v.string(),
        total: v.number(),
        uploadId: v.optional(v.string()),
      })
    ),
    otherPassportNumbers: v.optional(v.array(v.string())),
    otherRows: v.optional(v.array(publicSheetMateValidator)),
    rows: v.array(publicPassengerImportRow),
  },
  handler: async (ctx, args): Promise<PassengerImportCommitResult> => {
    const access = await requireImportAccess(ctx, args.rows);
    const request = {
      batches: Math.ceil(args.rows.length / IMPORT_BATCH_SIZE),
      hasSavedRows: (args.operation?.batchIndex ?? 0) > 0,
    };
    return await runTravellerImport(
      ctx,
      request,
      async () => await commitPassengerImportAction(ctx, access, args)
    );
  },
  returns: passengerImportCommitResultValidator,
});

export const startPassengerExport = action({
  args: {
    commandId: v.string(),
    exportKind: exportKindValidator,
    jobCardId: v.id("jobCards"),
    // Absent means true, so a browser tab from before the choice can't export unverified details.
    verifiedPassportsOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<{ operationId: Id<"passengerExportOperations"> }> => {
    if (!COMMAND_ID_PATTERN.test(args.commandId)) {
      throw new ConvexError("Command ID must be a UUID");
    }
    const access = await requireExportAccess(ctx, args.exportKind);
    const leaseId = randomUUID();
    const operation: {
      operationId: Id<"passengerExportOperations">;
      replayed: boolean;
    } = await ctx.runMutation(internal.crm.imports.beginPassengerExportOperation, {
      access,
      commandId: args.commandId,
      exportKind: args.exportKind,
      jobCardId: args.jobCardId,
      leaseId,
      verifiedPassportsOnly: args.verifiedPassportsOnly,
    });
    const { operationId } = operation;
    if (operation.replayed) {
      return { operationId };
    }
    await ctx.scheduler.runAfter(0, continuePassengerExportRef, {
      access,
      exportKind: args.exportKind,
      jobCardId: args.jobCardId,
      leaseId,
      operationId,
    });
    return { operationId };
  },
  returns: passengerExportOperationResultValidator,
});

/** Shown in the export dialog before the sheet is made, to anyone who may make that sheet. */
export const countPassengerExportPassports = action({
  args: { exportKind: exportKindValidator, jobCardId: v.id("jobCards") },
  handler: async (ctx, args): Promise<PassengerExportPassportCounts> => {
    const access = await requireExportAccess(ctx, args.exportKind);
    return await countPassengerExportPassportsAction(ctx, { ...args, access });
  },
  returns: passengerExportPassportCountsValidator,
});

export const continuePassengerExport = internalAction({
  args: {
    access: portalAccessArgumentValidator,
    exportKind: exportKindValidator,
    jobCardId: v.id("jobCards"),
    leaseId: v.string(),
    operationId: v.id("passengerExportOperations"),
  },
  handler: (ctx, args) => continuePassengerExportAction(ctx, args),
  returns: v.null(),
});

export const getPassengerExportDownload = action({
  args: { operationId: v.id("passengerExportOperations") },
  handler: async (ctx, args): Promise<{ fileName: string; url: string }> => {
    const operation: Doc<"passengerExportOperations"> | null = await ctx.runQuery(
      internal.crm.imports.getPassengerExportOperation,
      {
        operationId: args.operationId,
      }
    );
    if (
      !(
        operation?.status === "completed" &&
        operation.storageId &&
        operation.fileName &&
        operation.expiresAt &&
        operation.expiresAt > Date.now()
      )
    ) {
      throw new ConvexError("Export file is not ready");
    }
    const access = await requireExportAccess(ctx, operation.exportKind);
    await ctx.runQuery(internal.crm.imports.getAuthorizedPassengerExportOperation, {
      access,
      operationId: args.operationId,
    });
    return {
      fileName: operation.fileName,
      url: `/api/portal/exports/${encodeURIComponent(String(operation._id))}`,
    };
  },
  returns: passengerExportDownloadValidator,
});
