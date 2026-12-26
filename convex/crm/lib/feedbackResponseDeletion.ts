import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { deleteStorageWhenUnreferenced } from "./retentionRun";

// A response holds at most TRAVELER_MAX_PHOTOS (8) photos.
const PHOTO_LIMIT = 32;

type FeedbackResponse = Pick<Doc<"travelerFeedbackResponses">, "_id">;

/** Deletes the photos of one traveller's feedback, with their files; returns how many. */
async function deleteFeedbackPhotos(ctx: MutationCtx, response: FeedbackResponse) {
  const photos = await ctx.db
    .query("travelerFeedbackPhotos")
    .withIndex("by_responseId", (q) => q.eq("responseId", response._id))
    .take(PHOTO_LIMIT);
  await Promise.all(
    photos.map(async (photo) => {
      await ctx.db.delete("travelerFeedbackPhotos", photo._id);
      await deleteStorageWhenUnreferenced(ctx, photo.storageId);
      await deleteStorageWhenUnreferenced(ctx, photo.thumbnailStorageId);
    })
  );
  return photos.length;
}

/** Deletes one traveller's feedback with its photos and their files; returns how many photos. */
export async function deleteFeedbackResponse(ctx: MutationCtx, response: FeedbackResponse) {
  const photos = await deleteFeedbackPhotos(ctx, response);
  await ctx.db.delete("travelerFeedbackResponses", response._id);
  return photos;
}

/**
 * Takes the person off feedback that stays: the name, email and Traveller link, and the two values
 * that recognise a repeat of the same message, one of which holds an id made by their phone. The
 * comments, Job Card, date and source stay. `sentByAuthUserId` and the photos stay too, so that
 * deleting the account later still finds them.
 */
export async function removeFeedbackName(ctx: MutationCtx, response: FeedbackResponse) {
  await ctx.db.patch("travelerFeedbackResponses", response._id, {
    payloadHash: "removed",
    respondentEmail: "",
    respondentName: "",
    // Unique, as the table's index expects, and never a value a phone or a link sends.
    responseTokenHash: `removed:${response._id}`,
    travellerId: undefined,
  });
}

/**
 * For a deleted account (owner answer, 22 Dec 2026): the comments stay without the person, the
 * photos and their files go; returns how many photos.
 */
export async function eraseFeedbackSender(ctx: MutationCtx, response: FeedbackResponse) {
  const photos = await deleteFeedbackPhotos(ctx, response);
  await removeFeedbackName(ctx, response);
  await ctx.db.patch("travelerFeedbackResponses", response._id, {
    photoCount: 0,
    sentByAuthUserId: undefined,
  });
  return photos;
}
