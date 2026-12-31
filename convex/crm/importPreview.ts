import { ConvexError } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { ImportGuest } from "./importGuests";
import type { InternalPassengerImportRow, OtherRowsOfSheet } from "./importRows";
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
  const hashes = new Map<Id<"travellers">, string | null>();
  for (let from = 0; from < travellerIds.length; from += PASSPORTS_IN_A_QUERY) {
    const part = travellerIds.slice(from, from + PASSPORTS_IN_A_QUERY);
    // biome-ignore lint/performance/noAwaitInLoops: one bounded query after the other.
    const opened: (string | null)[] = await ctx.runQuery(internal.crm.imports.openImportPassports, {
      ...scope,
      travellerIds: part,
    });
    part.forEach((travellerId, at) => {
      hashes.set(travellerId, opened[at] ?? null);
    });
  }
  return hashes;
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
