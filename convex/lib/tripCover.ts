import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { type DestinationCover, destinationCover } from "./customerAppCovers";

type Ctx = QueryCtx | MutationCtx;

export const tripPhotoPath = (publicId: string) => `/trip-photo/${publicId}.webp`;

export function photoCover(photo: Doc<"tripPhotos">): Required<DestinationCover> {
  return {
    focus: photo.focus,
    height: photo.height,
    path: tripPhotoPath(photo.publicId),
    placeholder: photo.placeholder,
    width: photo.width,
  };
}

/** The Job Card's own photo, or one Travel Batch's. */
export async function photoOfTrip(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travelBatchId?: Id<"travelBatches">
) {
  return await ctx.db
    .query("tripPhotos")
    .withIndex("by_jobCardId_and_travelBatchId", (q) =>
      q.eq("jobCardId", jobCardId).eq("travelBatchId", travelBatchId)
    )
    .first();
}

export async function photoOfGuide(ctx: Ctx, guideId: Id<"destinationGuides">) {
  return await ctx.db
    .query("tripPhotos")
    .withIndex("by_destinationGuideId", (q) => q.eq("destinationGuideId", guideId))
    .first();
}

type TripPlace = Pick<Doc<"jobCards">, "_id" | "destination" | "destinationGuideId">;
type BatchPlace = Pick<Doc<"travelBatches">, "_id" | "destination">;

/**
 * The photo a trip is shown on: the traveller's own Travel Batch's, the Job Card's, its published
 * destination page's, one of the website's for the destination, or none.
 */
export async function tripCover(
  ctx: Ctx,
  job: TripPlace,
  batch?: BatchPlace | null
): Promise<DestinationCover | null> {
  return (await tripCoverWithPage(ctx, job, batch)).cover;
}

/** The same, with the destination page's photo when it was looked up: null is none, absent unread. */
export async function tripCoverWithPage(
  ctx: Ctx,
  job: TripPlace,
  batch?: BatchPlace | null
): Promise<{ cover: DestinationCover | null; pagePhoto?: DestinationCover | null }> {
  const chosen =
    (batch && (await photoOfTrip(ctx, job._id, batch._id))) ?? (await photoOfTrip(ctx, job._id));
  if (chosen) {
    return { cover: photoCover(chosen) };
  }
  const guide = job.destinationGuideId
    ? await ctx.db.get("destinationGuides", job.destinationGuideId)
    : null;
  const guidePhoto = guide?.published ? await photoOfGuide(ctx, guide._id) : null;
  const pagePhoto = guidePhoto && photoCover(guidePhoto);
  return { cover: pagePhoto ?? destinationCover(batch?.destination || job.destination), pagePhoto };
}
