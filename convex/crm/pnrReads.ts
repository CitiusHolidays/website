import { getVisibleJob } from "./jobCardVisibility";
import { PERMISSIONS, requireStaff } from "./lib";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  boundedPaginationOptions,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";
import { publicPnr } from "./ticketingPresentation";

export async function handleListPnrs(
  ctx: QueryCtx,
  args: {
    createdAtFrom?: number;
    createdAtTo?: number;
    jobCardId?: string;
    paginationOpts: Parameters<typeof boundedPaginationOptions>[0];
    status?: string;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_TICKETING);
  const page = await applyCrmCursorFilters(
    ctx.db
      .query("pnrs")
      .withIndex("by_createdAt", (q) => applyCrmCreatedAtIndexRange(q, args))
      .order("desc"),
    { equals: { jobCardId: args.jobCardId, status: args.status } }
  ).paginate(boundedPaginationOptions(args.paginationOpts));
  const rows = await mapInBoundedBatches(page.page, async (pnr) => {
    const job = await getVisibleJob(ctx, access, pnr.jobCardId);
    return job ? publicPnr(pnr, job) : null;
  });
  return { ...page, page: compactPageItems(rows) };
}

import type { QueryCtx } from "../_generated/server";

export async function handleGetPnrListRow(ctx: QueryCtx, args: { pnrId: string }) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_TICKETING);
  const pnrId = ctx.db.normalizeId("pnrs", args.pnrId);
  const pnr = pnrId ? await ctx.db.get("pnrs", pnrId) : null;
  if (!pnr) {
    return null;
  }
  const job = await getVisibleJob(ctx, access, pnr.jobCardId);
  return job ? publicPnr(pnr, job) : null;
}
