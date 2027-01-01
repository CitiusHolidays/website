import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  httpAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from "../_generated/server";
import { photoCover, photoOfGuide, photoOfTrip, tripPhotoPath } from "../lib/tripCover";
import { createActivity, deleteStorageFile, PERMISSIONS, requireStaff } from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { requireWholeTrip } from "./tourManagerGroupScope";
import { focusValidator, photoOwnerArgs, photoResultValidator } from "./tripPhotoContracts";

/**
 * The photo a trip is shown on in the phone apps. Operations choose it on the Job Card, for the
 * whole trip or one Travel Batch, and on a destination page. The file itself is public to anyone
 * who has its random address, so it shows a place, never a traveller.
 */

type Ctx = QueryCtx | MutationCtx;
interface PhotoOwner {
  destinationGuideId?: Id<"destinationGuides">;
  jobCardId?: Id<"jobCards">;
  travelBatchId?: Id<"travelBatches">;
}

const MAX_BATCHES = 200;
const CENTRE = { x: 0.5, y: 0.5 };
const PUBLIC_ID = /^[a-f0-9]{32}$/;

async function requireOwner(ctx: Ctx, owner: PhotoOwner) {
  const { destinationGuideId, jobCardId, travelBatchId } = owner;
  if (destinationGuideId && !jobCardId && !travelBatchId) {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const guide = await ctx.db.get("destinationGuides", destinationGuideId);
    if (!guide) {
      throw new ConvexError("This destination was removed");
    }
    return {
      access,
      activity: {
        entityId: guide._id,
        entityType: "destinationGuide" as const,
        name: guide.draft.title,
      },
      current: await photoOfGuide(ctx, guide._id),
    };
  }
  // A photo has one owner: a destination page named beside a trip leaves neither.
  const { access, job } = await requireWholeTrip(ctx, (!destinationGuideId && jobCardId) || "");
  const batch = travelBatchId ? await ctx.db.get("travelBatches", travelBatchId) : null;
  if (travelBatchId && batch?.jobCardId !== job._id) {
    throw new ConvexError("Choose a Travel Batch of this Job Card");
  }
  return {
    access,
    activity: {
      entityId: job._id,
      entityType: "jobCard" as const,
      name: batch ? `${job.jobCode} ${batch.batchCode}` : job.jobCode,
    },
    current: await photoOfTrip(ctx, job._id, travelBatchId),
  };
}

async function deletePhoto(ctx: MutationCtx, photo: Doc<"tripPhotos">) {
  await ctx.db.delete("tripPhotos", photo._id);
  await deleteStorageFile(ctx, photo.storageId, "trip photo");
}

export const assertCanChange = internalQuery({
  args: photoOwnerArgs,
  handler: async (ctx, owner) => {
    await requireOwner(ctx, owner);
    return null;
  },
  returns: v.null(),
});

export const replace = internalMutation({
  args: {
    ...photoOwnerArgs,
    height: v.number(),
    placeholder: v.string(),
    publicId: v.string(),
    storageId: v.id("_storage"),
    width: v.number(),
  },
  handler: async (ctx, args) => {
    const { access, activity, current } = await requireOwner(ctx, args);
    if (current) {
      await deletePhoto(ctx, current);
    }
    const now = Date.now();
    await insertWithE2eOwnership(ctx, "tripPhotos", {
      ...args,
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      focus: CENTRE,
      updatedAt: now,
    });
    await createActivity(ctx, access, {
      action: "updated",
      entityId: activity.entityId,
      entityType: activity.entityType,
      message: `${activity.name} photo ${current ? "replaced" : "added"}`,
    });
    return { focus: CENTRE, path: tripPhotoPath(args.publicId) };
  },
  returns: v.object({ focus: focusValidator, path: v.string() }),
});

/**
 * Moves the point that stays in view when a phone crops the photo. `seen` is the photo and its point
 * as the page last showed them: on another photo, or after someone else moved it, nothing is saved.
 */
export const setFocus = mutation({
  args: {
    ...photoOwnerArgs,
    focus: focusValidator,
    seen: v.optional(photoResultValidator.pick("focus", "path")),
  },
  handler: async (ctx, { focus, seen, ...owner }) => {
    const { current } = await requireOwner(ctx, owner);
    if (!current) {
      throw new ConvexError("There is no photo here any more");
    }
    if (![focus.x, focus.y].every((value) => value >= 0 && value <= 1)) {
      throw new ConvexError("Choose a point inside the photo");
    }
    if (seen && seen.path !== tripPhotoPath(current.publicId)) {
      throw new ConvexError("Someone else chose another photo. Your point was for the one before.");
    }
    if (seen && (seen.focus.x !== current.focus.x || seen.focus.y !== current.focus.y)) {
      throw new ConvexError("Someone else moved this point. Yours is still here and is not saved.");
    }
    await patchWithE2eOwnership(ctx, "tripPhotos", current._id, { focus, updatedAt: Date.now() });
    return null;
  },
  returns: v.null(),
});

export const remove = mutation({
  args: photoOwnerArgs,
  handler: async (ctx, owner) => {
    const { access, activity, current } = await requireOwner(ctx, owner);
    if (current) {
      await deletePhoto(ctx, current);
      await createActivity(ctx, access, {
        action: "deleted",
        entityId: activity.entityId,
        entityType: activity.entityType,
        message: `${activity.name} photo removed`,
      });
    }
    return null;
  },
  returns: v.null(),
});

/** The Job Card's photo, then each Travel Batch's own, for the photo's editor. */
export const listForJob = query({
  args: { jobCardId: v.id("jobCards") },
  handler: async (ctx, args) => {
    const { current } = await requireOwner(ctx, args);
    const batches = await ctx.db
      .query("travelBatches")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", args.jobCardId))
      .take(MAX_BATCHES);
    const own = await Promise.all(
      batches.map(async (batch) => {
        const photo = await photoOfTrip(ctx, args.jobCardId, batch._id);
        return {
          groupCode: batch.batchCode,
          photo: photo ? photoCover(photo) : null,
          travelBatchId: batch._id,
        };
      })
    );
    return { batches: own, trip: current ? photoCover(current) : null };
  },
  returns: v.object({
    batches: v.array(
      v.object({
        groupCode: v.string(),
        photo: v.union(photoResultValidator, v.null()),
        travelBatchId: v.id("travelBatches"),
      })
    ),
    trip: v.union(photoResultValidator, v.null()),
  }),
});

export const storageOf = internalQuery({
  args: { publicId: v.string() },
  handler: async (ctx, args) => {
    const photo = await ctx.db
      .query("tripPhotos")
      .withIndex("by_publicId", (q) => q.eq("publicId", args.publicId))
      .unique();
    return photo?.storageId ?? null;
  },
  returns: v.union(v.id("_storage"), v.null()),
});

/** The file behind /trip-photo/<publicId>.webp on the website. */
export const servePhoto = httpAction(async (ctx, request) => {
  const publicId = new URL(request.url).searchParams.get("id") ?? "";
  const storageId = PUBLIC_ID.test(publicId)
    ? await ctx.runQuery(internal.crm.tripPhotos.storageOf, { publicId })
    : null;
  const photo = storageId ? await ctx.storage.get(storageId) : null;
  return photo
    ? new Response(photo, { headers: { "Content-Type": "image/webp" } })
    : new Response(null, { status: 404 });
});
