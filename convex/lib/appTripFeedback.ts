import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { insertWithE2eOwnership } from "../crm/lib/e2eOwnership";

/**
 * Feedback a signed-in traveller sends from the customer app (ADR 0020). It is stored beside the
 * public links' feedback: one request per Job Card with `source: "app"`, made when first needed.
 * That request's `tokenHash` is not a hash and it is already expired, so no link can open it.
 */

type Ctx = QueryCtx | MutationCtx;

export const APP_FEEDBACK_ERRORS = {
  alreadySent: "FEEDBACK_ALREADY_SENT",
  closed: "FEEDBACK_CLOSED",
  notSent: "FEEDBACK_NOT_SENT",
  notYours: "FEEDBACK_NOT_YOURS",
  unauthorized: "UNAUTHORIZED",
} as const;

export const myFeedbackValidator = v.object({
  /** When it closes by itself; null while nothing does that. */
  closesAt: v.union(v.number(), v.null()),
  state: v.union(v.literal("closed"), v.literal("open"), v.literal("sent")),
});

export async function appFeedbackRequest(ctx: Ctx, jobCardId: Id<"jobCards">) {
  return await ctx.db
    .query("travelerFeedbackRequests")
    .withIndex("by_jobCardId_and_source", (q) => q.eq("jobCardId", jobCardId).eq("source", "app"))
    .unique();
}

export async function createAppFeedbackRequest(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  revokedAt?: number
) {
  const now = Date.now();
  return await insertWithE2eOwnership(ctx, "travelerFeedbackRequests", {
    createdAt: now,
    createdBy: "customer-app",
    expiresAt: now,
    jobCardId,
    publicTripLabel: "Citius app",
    // Not counted: each traveller sends once, so the app needs no limit per trip.
    responseCount: 0,
    revokedAt,
    source: "app",
    tokenHash: `app:${jobCardId}`,
  });
}

/** What this traveller sent for this trip, from any account that held it. */
export async function sentFeedback(ctx: Ctx, traveller: Doc<"travellers">) {
  const rows = await ctx.db
    .query("travelerFeedbackResponses")
    .withIndex("by_travellerId", (q) => q.eq("travellerId", traveller._id))
    .take(10);
  return rows.find((row) => row.jobCardId === traveller.jobCardId) ?? null;
}

/** Only a traveller sends feedback; an organizer without a Traveller row always reads "closed". */
export async function myFeedback(
  ctx: Ctx,
  traveller: Doc<"travellers"> | null,
  lastDayReached: boolean
): Promise<Infer<typeof myFeedbackValidator>> {
  if (!traveller) {
    return { closesAt: null, state: "closed" };
  }
  const [sent, request] = await Promise.all([
    sentFeedback(ctx, traveller),
    appFeedbackRequest(ctx, traveller.jobCardId),
  ]);
  if (sent) {
    return { closesAt: null, state: "sent" };
  }
  const open = lastDayReached && request?.revokedAt === undefined;
  return { closesAt: null, state: open ? "open" : "closed" };
}
