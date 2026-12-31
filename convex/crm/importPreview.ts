import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { ImportGuest } from "./importGuests";
import type { InternalPassengerImportRow, OtherRowsOfSheet } from "./importRows";
import { IMPORT_WORKER_CONCURRENCY, mapWithConcurrency } from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import type { PassengerImportPreview } from "./passengerImportRows";

const PASSPORTS_IN_A_QUERY = 400;
/** Each round opens every guest the last one asked for. A few rounds settle any sheet. */
const PREVIEW_ROUNDS = 10;

interface Scope {
  access: PortalAccess;
  jobCardId: Id<"jobCards">;
}

async function guestPagesOf(ctx: ActionCtx, scope: Scope) {
  const pages: ImportGuest[][] = [];
  let cursor: string | null = null;
  do {
    // biome-ignore lint/performance/noAwaitInLoops: each page starts where the last one ended.
    const page: { cursor: string | null; guests: ImportGuest[] } = await ctx.runQuery(
      internal.crm.imports.listImportGuests,
      { ...scope, cursor }
    );
    pages.push(page.guests);
    ({ cursor } = page);
  } while (cursor !== null);
  return pages;
}

/** The hashes inside these guests' saved details, a few hundred in each query. */
async function openedHashes(ctx: ActionCtx, scope: Scope, travellerIds: Id<"travellers">[]) {
  const parts = Array.from(
    { length: Math.ceil(travellerIds.length / PASSPORTS_IN_A_QUERY) },
    (_, at) => travellerIds.slice(at * PASSPORTS_IN_A_QUERY, (at + 1) * PASSPORTS_IN_A_QUERY)
  );
  const opened: (string | null)[][] = await mapWithConcurrency(
    parts,
    IMPORT_WORKER_CONCURRENCY,
    (part) =>
      ctx.runQuery(internal.crm.imports.openImportPassports, { ...scope, travellerIds: part })
  );
  const hashes = opened.flat();
  return new Map(travellerIds.map((travellerId, at) => [travellerId, hashes[at] ?? null] as const));
}

/**
 * What a sheet's rows do to the guests of a Job Card of any size: the guests are read page by page,
 * and saved details that one query cannot open are opened in queries of their own.
 */
export async function previewImportRows(
  ctx: ActionCtx,
  args: Scope &
    OtherRowsOfSheet & {
      /** The batch whose own record says which of its rows are still refused. */
      batchId?: string;
      conflictedRowIds?: string[];
      earlierSourceDigests?: string[];
      operationId?: Id<"passengerImportOperations">;
      rows: InternalPassengerImportRow[];
      sourceDigest?: string;
    }
): Promise<PassengerImportPreview> {
  const scope = { access: args.access, jobCardId: args.jobCardId };
  let guestPages = await guestPagesOf(ctx, scope);
  for (let round = 0; round < PREVIEW_ROUNDS; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each round needs what the last one asked for.
    const preview: PassengerImportPreview = await ctx.runQuery(
      internal.crm.imports.previewPassengerImportRows,
      { ...args, guestPages }
    );
    if (!preview.unopenedGuests) {
      return preview;
    }
    const hashes = await openedHashes(ctx, scope, preview.unopenedGuests);
    guestPages = guestPages.map((page) =>
      page.map((guest) => {
        const openedHash = hashes.get(guest._id);
        return guest.passport && openedHash !== undefined
          ? { ...guest, passport: { ...guest.passport, openedHash } }
          : guest;
      })
    );
  }
  throw new ConvexError("This sheet could not be compared with the Job Card. Import it in parts.");
}
