import { ConvexError, v } from "convex/values";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, mutation } from "./_generated/server";
import { requireClientId } from "./crm/fieldSync";
import { insertWithE2eOwnership } from "./crm/lib/e2eOwnership";
import { consumeFeedbackPhotoWindow } from "./crm/rateLimitMaintenance";
import {
  attachPhoto,
  checkedComments,
  isFeedbackEmail,
  processedPhotoValidator,
} from "./crm/travelerFeedback";
import { feedbackPayloadHash } from "./crm/travelerFeedbackSecurity";
import { loadOwnTrip, tripLastDayReached } from "./customerApp";
import {
  APP_FEEDBACK_ERRORS,
  appFeedbackRequest,
  createAppFeedbackRequest,
  myFeedback,
  sentFeedback,
} from "./lib/appTripFeedback";
import { canonicalAuthUserId } from "./lib/authIdentity";
import { ensureCanonicalIdentityLink } from "./lib/customerIdentityAccess";
import { travelerCommentsValidator } from "./lib/travelerFeedbackValidators";

/**
 * Trip feedback from inside the customer app (ADR 0020): the same six comments and photos as the
 * public link, once per traveller. Everything about who sent it comes from the caller's own
 * Traveller row. It never changes that row, so it cannot record marketing permission.
 */

const MAX_NAME_LENGTH = 120;
const photoResult = v.object({ photoCount: v.number(), success: v.boolean() });

async function requireCaller(ctx: MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!(identity && canonicalAuthUserId(identity))) {
    throw new ConvexError(APP_FEEDBACK_ERRORS.unauthorized);
  }
  return identity;
}

/**
 * Sends the caller's feedback. A repeat with the same `clientFeedbackId` and comments changes
 * nothing and answers as the first did, also after Citius closed the feedback.
 */
export const send = mutation({
  args: {
    clientFeedbackId: v.string(),
    comments: travelerCommentsValidator,
    tripId: v.string(),
  },
  handler: async (ctx, args) => {
    const authUserId = await ensureCanonicalIdentityLink(ctx, await requireCaller(ctx));
    const trip = await loadOwnTrip(ctx, args.tripId);
    if (!trip?.traveller) {
      throw new ConvexError(APP_FEEDBACK_ERRORS.notYours);
    }
    const { dates, job, traveller } = trip;
    // The colon keeps it from ever reading as a link's response hash.
    const responseTokenHash = `app:${requireClientId(args.clientFeedbackId, "feedback")}`;
    const comments = checkedComments(args.comments);
    const [payloadHash, sent] = await Promise.all([
      feedbackPayloadHash(JSON.stringify(comments)),
      sentFeedback(ctx, traveller),
    ]);
    if (sent) {
      if (
        sent.sentByAuthUserId !== authUserId ||
        sent.responseTokenHash !== responseTokenHash ||
        sent.payloadHash !== payloadHash
      ) {
        throw new ConvexError(APP_FEEDBACK_ERRORS.alreadySent);
      }
      return { photoCount: sent.photoCount, success: true };
    }
    const { state } = await myFeedback(ctx, traveller, tripLastDayReached(dates, Date.now()));
    if (state !== "open") {
      throw new ConvexError(APP_FEEDBACK_ERRORS.closed);
    }
    const requestId =
      (await appFeedbackRequest(ctx, job._id))?._id ??
      (await createAppFeedbackRequest(ctx, job._id));
    const email = traveller.email?.trim().toLowerCase() ?? "";
    await insertWithE2eOwnership(ctx, "travelerFeedbackResponses", {
      comments,
      createdAt: Date.now(),
      jobCardId: job._id,
      payloadHash,
      photoCount: 0,
      requestId,
      // An imported address that cannot be right must not stop someone sending feedback.
      respondentEmail: isFeedbackEmail(email) ? email : "",
      respondentName: traveller.fullName.trim().slice(0, MAX_NAME_LENGTH),
      responseTokenHash,
      sentByAuthUserId: authUserId,
      source: "app",
      travellerId: traveller._id,
    });
    return { photoCount: 0, success: true };
  },
  returns: photoResult,
});

/** The caller's own sent feedback, while the trip is in the app and Citius has not closed it. */
async function requireOwnResponse(ctx: MutationCtx, tripId: string) {
  const authUserId = canonicalAuthUserId(await requireCaller(ctx));
  const trip = await loadOwnTrip(ctx, tripId);
  if (!trip?.traveller) {
    throw new ConvexError(APP_FEEDBACK_ERRORS.notYours);
  }
  const [response, request] = await Promise.all([
    sentFeedback(ctx, trip.traveller),
    appFeedbackRequest(ctx, trip.job._id),
  ]);
  if (response?.sentByAuthUserId !== authUserId) {
    throw new ConvexError(APP_FEEDBACK_ERRORS.notSent);
  }
  if (request?.revokedAt !== undefined) {
    throw new ConvexError(APP_FEEDBACK_ERRORS.closed);
  }
  return response;
}

/** Asked before any bytes are accepted; `savePhoto` checks again once the photo is processed. */
export const authorizePhoto = internalMutation({
  args: { tripId: v.string() },
  handler: async (ctx, args) => {
    const response = await requireOwnResponse(ctx, args.tripId);
    await consumeFeedbackPhotoWindow(ctx, response._id);
    return null;
  },
  returns: v.null(),
});

export const savePhoto = internalMutation({
  args: { ...processedPhotoValidator.fields, tripId: v.string() },
  handler: async (ctx, { tripId, ...photo }) =>
    await attachPhoto(ctx, await requireOwnResponse(ctx, tripId), photo),
  returns: photoResult,
});
