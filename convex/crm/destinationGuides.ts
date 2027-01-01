import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import {
  cleanDestinationGuide,
  destinationGuideContentValidator,
  destinationGuideWrittenValidator,
  guideMatches,
} from "../lib/destinationGuide";
import { photoCover, photoOfGuide } from "../lib/tripCover";
import { visaForTravellers, visaPublishProblems, withCheck } from "../lib/visaGuidance";
import { getVisibleJob } from "./jobCardVisibility";
import { createActivity, deleteStorageFile, PERMISSIONS, requireStaff } from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { mapInBoundedBatches } from "./paginationPolicy";
import { assertReferenceDate, isCalendarDate } from "./referenceTimePolicy";
import { requireWholeTrip } from "./tourManagerGroupScope";
import { photoResultValidator } from "./tripPhotoContracts";

/**
 * Destination information: one entry per destination, written by Operations and reused by every
 * trip there. Travellers read the published text; a draft stays in the CRM. A Job Card names its
 * entry, and nothing is shown for a trip until someone does.
 */

type Ctx = QueryCtx | MutationCtx;

const MAX_GUIDES = 200;
const MAX_TRIPS_COUNTED = 100;
const MAX_TRIP_NOTE = 600;
/** Upcoming Job Cards without a page that one reading of `tripsWithoutPage` looks at. */
const MAX_UPCOMING_READ = 300;
const CHANGED_ELSEWHERE =
  "Someone else changed this destination. Your text is still here; reload to see theirs.";

async function requireGuide(ctx: Ctx, rawId: string) {
  const id = ctx.db.normalizeId("destinationGuides", rawId);
  const guide = id ? await ctx.db.get("destinationGuides", id) : null;
  if (!guide) {
    throw new ConvexError("This destination was removed");
  }
  return guide;
}

const same = (a: Doc<"destinationGuides">["draft"], b: Doc<"destinationGuides">["published"]) =>
  JSON.stringify(a) === JSON.stringify(b);

const guideRowValidator = v.object({
  draft: destinationGuideContentValidator,
  hasUnpublishedChanges: v.boolean(),
  id: v.id("destinationGuides"),
  /** There are at least `tripCount`: counting stops at 101. */
  moreTrips: v.optional(v.boolean()),
  photo: v.union(photoResultValidator, v.null()),
  publishedAt: v.union(v.number(), v.null()),
  revision: v.number(),
  /** Job Cards that use it. */
  tripCount: v.number(),
  updatedAt: v.number(),
  updatedByName: v.string(),
});

/** The Job Cards that name an entry, the first to leave first. */
const tripsOf = (ctx: Ctx, guideId: Id<"destinationGuides">) =>
  ctx.db
    .query("jobCards")
    .withIndex("by_destinationGuideId_and_travelStartDate", (q) =>
      q.eq("destinationGuideId", guideId)
    )
    .take(MAX_TRIPS_COUNTED + 1);

const tripFigures = (trips: readonly Doc<"jobCards">[]) => ({
  ...(trips.length > MAX_TRIPS_COUNTED && { moreTrips: true }),
  tripCount: trips.length,
});

async function photoFor(ctx: Ctx, guideId: Id<"destinationGuides">) {
  const photo = await photoOfGuide(ctx, guideId);
  return photo ? photoCover(photo) : null;
}

/** An entry as the library lists it, with the trips it was counted from. */
async function readGuide(ctx: Ctx, guide: Doc<"destinationGuides">) {
  const [photo, trips] = await Promise.all([photoFor(ctx, guide._id), tripsOf(ctx, guide._id)]);
  const row = {
    draft: guide.draft,
    hasUnpublishedChanges: !same(guide.draft, guide.published),
    id: guide._id,
    photo,
    publishedAt: guide.published ? (guide.publishedAt ?? null) : null,
    revision: guide.revision,
    ...tripFigures(trips),
    updatedAt: guide.updatedAt,
    updatedByName: guide.updatedByName,
  };
  return { row, trips };
}

/** The library, by name. */
export const list = query({
  args: {},
  handler: async (ctx) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const guides = await ctx.db.query("destinationGuides").take(MAX_GUIDES);
    const rows = await Promise.all(guides.map(async (guide) => (await readGuide(ctx, guide)).row));
    return rows.sort((a, b) => a.draft.title.localeCompare(b.draft.title));
  },
  returns: v.array(guideRowValidator),
});

/** What travellers read of an entry, or null while it is a draft or was taken back to one. */
const publishedValidator = v.union(destinationGuideContentValidator, v.null());

/**
 * One entry with what travellers read of it, and the trips that use it. `tripCount` counts them;
 * `trips` names those the caller can see. Null when it was removed, and for an id that is none.
 */
export const get = query({
  args: { guideId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const id = ctx.db.normalizeId("destinationGuides", args.guideId);
    const guide = id ? await ctx.db.get("destinationGuides", id) : null;
    if (!guide) {
      return null;
    }
    const { row, trips } = await readGuide(ctx, guide);
    const visible = await mapInBoundedBatches(trips, (job) => getVisibleJob(ctx, access, job._id));
    return {
      ...row,
      published: guide.published ?? null,
      trips: visible.flatMap((job) =>
        job ? [{ clientName: job.clientName, jobCardId: job._id, jobCode: job.jobCode }] : []
      ),
    };
  },
  returns: v.union(
    guideRowValidator.extend({
      published: publishedValidator,
      trips: v.array(
        v.object({ clientName: v.string(), jobCardId: v.id("jobCards"), jobCode: v.string() })
      ),
    }),
    v.null()
  ),
});

/**
 * Job Cards the caller can see that start on or after `referenceDate`, are not closed and name no
 * destination page, the next to leave first. `trips.length` is the count; with `more`, there are at
 * least that many.
 */
export const tripsWithoutPage = query({
  args: { referenceDate: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const from = assertReferenceDate(args.referenceDate);
    const rows = await ctx.db
      .query("jobCards")
      .withIndex("by_destinationGuideId_and_travelStartDate", (q) =>
        q.eq("destinationGuideId", undefined).gte("travelStartDate", from)
      )
      .take(MAX_UPCOMING_READ + 1);
    const open = rows
      .slice(0, MAX_UPCOMING_READ)
      .filter((job) => job.status !== "Closed" && isCalendarDate(job.travelStartDate ?? ""));
    const visible = await mapInBoundedBatches(open, (job) => getVisibleJob(ctx, access, job._id));
    return {
      more: rows.length > MAX_UPCOMING_READ,
      trips: visible.flatMap((job) =>
        job
          ? [
              {
                clientName: job.clientName,
                destination: job.destination?.trim() ?? "",
                jobCardId: job._id,
                jobCode: job.jobCode,
                travelStartDate: job.travelStartDate ?? "",
              },
            ]
          : []
      ),
    };
  },
  returns: v.object({
    more: v.boolean(),
    trips: v.array(
      v.object({
        clientName: v.string(),
        /** The Job Card's own words, "" when it has none. */
        destination: v.string(),
        jobCardId: v.id("jobCards"),
        jobCode: v.string(),
        travelStartDate: v.string(),
      })
    ),
  }),
});

const revisionResult = v.object({ id: v.id("destinationGuides"), revision: v.number() });

/** Saves the draft, as a new entry or over the revision the editor read. */
export const saveDraft = mutation({
  args: {
    content: destinationGuideWrittenValidator,
    expectedRevision: v.number(),
    guideId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const { visa, ...content } = cleanDestinationGuide(args.content);
    const now = Date.now();
    const written = { updatedAt: now, updatedByName: access.name };
    if (args.guideId) {
      const guide = await requireGuide(ctx, args.guideId);
      if (guide.revision !== args.expectedRevision) {
        throw new ConvexError(CHANGED_ELSEWHERE);
      }
      const revision = guide.revision + 1;
      const before = guide.draft.visa;
      // A tab opened before the visa part existed says nothing about it, and must not take it away.
      const kept =
        args.content.visa === undefined
          ? before
          : withCheck(visa, { draft: before, published: guide.published?.visa }, access.name);
      await patchWithE2eOwnership(ctx, "destinationGuides", guide._id, {
        ...written,
        draft: { ...content, visa: kept },
        revision,
      });
      return { id: guide._id, revision };
    }
    const draft = { ...content, visa: withCheck(visa, {}, access.name) };
    const others = await ctx.db.query("destinationGuides").take(MAX_GUIDES);
    if (others.length === MAX_GUIDES) {
      throw new ConvexError(`The library holds ${MAX_GUIDES} destinations`);
    }
    if (others.some(({ draft: { title } }) => title.toLowerCase() === draft.title.toLowerCase())) {
      throw new ConvexError(`${draft.title} is already in the library`);
    }
    const id = await insertWithE2eOwnership(ctx, "destinationGuides", {
      ...written,
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      draft,
      revision: 1,
    });
    await createActivity(ctx, access, {
      action: "created",
      entityId: id,
      entityType: "destinationGuide",
      message: `Destination ${draft.title} added`,
    });
    return { id, revision: 1 };
  },
  returns: revisionResult,
});

/** Shows the draft to travellers, or with `shown: false` takes the page away from them. */
export const publish = mutation({
  args: { expectedRevision: v.number(), guideId: v.string(), shown: v.boolean() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const guide = await requireGuide(ctx, args.guideId);
    if (guide.revision !== args.expectedRevision) {
      throw new ConvexError(CHANGED_ELSEWHERE);
    }
    const { draft } = guide;
    const [missing] = args.shown ? visaPublishProblems(draft.visa) : [];
    if (missing) {
      throw new ConvexError(`Visa: ${missing.message}`);
    }
    if (args.shown && !(draft.intro || draft.sections.length > 0 || draft.visa)) {
      throw new ConvexError("Write an introduction or a section before publishing");
    }
    const now = Date.now();
    const revision = guide.revision + 1;
    await patchWithE2eOwnership(ctx, "destinationGuides", guide._id, {
      published: args.shown ? draft : undefined,
      publishedAt: args.shown ? now : undefined,
      revision,
      updatedAt: now,
      updatedByName: access.name,
    });
    await createActivity(ctx, access, {
      action: "updated",
      entityId: guide._id,
      entityType: "destinationGuide",
      message: `Destination ${draft.title} ${args.shown ? "published" : "taken back to draft"}`,
    });
    return { id: guide._id, revision };
  },
  returns: revisionResult,
});

/** Removes an entry no trip uses. */
export const remove = mutation({
  args: { guideId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_OPERATIONS);
    const guide = await requireGuide(ctx, args.guideId);
    const [trip, photo] = await Promise.all([
      ctx.db
        .query("jobCards")
        .withIndex("by_destinationGuideId_and_travelStartDate", (q) =>
          q.eq("destinationGuideId", guide._id)
        )
        .first(),
      photoOfGuide(ctx, guide._id),
    ]);
    if (trip) {
      // Only its own people may learn which Job Card it is.
      throw new ConvexError(
        (await getVisibleJob(ctx, access, trip._id))
          ? `${trip.jobCode} uses this destination. Choose another one there first`
          : "Another trip uses this destination. Ask someone who works on it to choose another one first"
      );
    }
    if (photo) {
      await ctx.db.delete("tripPhotos", photo._id);
      await deleteStorageFile(ctx, photo.storageId, "destination photo");
    }
    await ctx.db.delete("destinationGuides", guide._id);
    await createActivity(ctx, access, {
      action: "deleted",
      entityId: guide._id,
      entityType: "destinationGuide",
      message: `Destination ${guide.draft.title} removed`,
    });
    return null;
  },
  returns: v.null(),
});

const choiceValidator = v.object({
  id: v.id("destinationGuides"),
  published: v.boolean(),
  title: v.string(),
});
const choice = (guide: Doc<"destinationGuides">) => ({
  id: guide._id,
  published: guide.published !== undefined,
  title: guide.draft.title,
});

/**
 * A Job Card's entry and note, every entry it could use, and the one its destination suggests.
 * `page` is the chosen entry as travellers read it.
 */
export const forTrip = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const guides = await ctx.db.query("destinationGuides").take(MAX_GUIDES);
    const chosen = guides.find((guide) => guide._id === job.destinationGuideId);
    const suggested = guides.find((guide) => guideMatches(guide.draft, job.destination));
    const [photo, trips] = chosen
      ? await Promise.all([photoFor(ctx, chosen._id), tripsOf(ctx, chosen._id)])
      : [null, []];
    return {
      choices: guides.map(choice).sort((a, b) => a.title.localeCompare(b.title)),
      chosenId: chosen?._id ?? null,
      note: job.destinationGuideNote ?? "",
      page: chosen ? { photo, published: chosen.published ?? null, ...tripFigures(trips) } : null,
      suggestedId: suggested?._id ?? null,
    };
  },
  returns: v.object({
    choices: v.array(choiceValidator),
    chosenId: v.union(v.id("destinationGuides"), v.null()),
    note: v.string(),
    page: v.union(
      guideRowValidator
        .pick("moreTrips", "photo", "tripCount")
        .extend({ published: publishedValidator }),
      v.null()
    ),
    suggestedId: v.union(v.id("destinationGuides"), v.null()),
  }),
});

/**
 * Chooses a trip's entry (null for none) and the note only that trip shows. `seen` is both as the
 * page last showed them: when someone else saved another one meanwhile, nothing is saved.
 */
export const setForTrip = mutation({
  args: {
    guideId: v.union(v.string(), v.null()),
    jobCardId: v.string(),
    note: v.string(),
    seen: v.optional(v.object({ guideId: v.union(v.string(), v.null()), note: v.string() })),
  },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    if (args.seen && args.seen.note !== (job.destinationGuideNote ?? "")) {
      throw new ConvexError(
        "Someone else changed this note. Yours is still here and is not saved."
      );
    }
    if (args.seen && args.seen.guideId !== (job.destinationGuideId ?? null)) {
      throw new ConvexError("Someone else chose another destination page. Nothing was saved.");
    }
    const note = args.note.trim();
    if (note.length > MAX_TRIP_NOTE) {
      throw new ConvexError(`Keep the note under ${MAX_TRIP_NOTE} characters`);
    }
    let guideId: Id<"destinationGuides"> | undefined;
    let title = "none";
    if (args.guideId) {
      const guide = await requireGuide(ctx, args.guideId);
      guideId = guide._id;
      ({ title } = guide.draft);
    }
    const now = Date.now();
    await patchWithE2eOwnership(ctx, "jobCards", job._id, {
      destinationGuideId: guideId,
      destinationGuideNote: note || undefined,
      updatedAt: now,
    });
    await createActivity(ctx, access, {
      action: "updated",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} destination information set to ${title}`,
    });
    return null;
  },
  returns: v.null(),
});

/**
 * The visa part travellers of a trip read: the page it is on and the day it was last checked, or null
 * when they read none. For one line beside the trip's visas.
 */
export const visaForTrip = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const guide = job.destinationGuideId
      ? await ctx.db.get("destinationGuides", job.destinationGuideId)
      : null;
    const visa = visaForTravellers(guide?.published?.visa);
    return guide?.published && visa
      ? { checkedOn: visa.checkedOn, guideId: guide._id, title: guide.published.title }
      : null;
  },
  returns: v.union(
    v.object({ checkedOn: v.string(), guideId: v.id("destinationGuides"), title: v.string() }),
    v.null()
  ),
});
