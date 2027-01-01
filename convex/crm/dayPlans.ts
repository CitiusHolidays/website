import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import {
  assertPublishable,
  cleanChangeNote,
  cleanDays,
  cleanPlanTitle,
  dayPlanDayValidator,
  dayPlanText,
} from "../lib/dayPlan";
import { publishedPlanTitle } from "../lib/dayPlanChanges";
import { announceDayPlan } from "../lib/dayPlanReminders";
import { latestPublishedPlan, newestPlanVersion, planInUse } from "../lib/publishedPlan";
import { createActivity } from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { isTravelling } from "./lib/travellerCounting";
import { requireWholeTrip } from "./tourManagerGroupScope";

/**
 * The day plan on a Job Card. Operations write a draft, for the whole trip or for one Travel
 * Batch, and publish it. A published plan never changes: editing starts a new draft from it, and
 * publishing that gives the next version, with what changed. Only published plans reach the apps.
 * A Travel Batch with its own plan can go back to the trip's; its versions are kept.
 *
 * Operations with the whole Job Card write it. The owner also named tour managers (6 Nov 2026), who
 * will write from Citius Connect; let them in here when that screen exists.
 */

type Ctx = QueryCtx | MutationCtx;

const MAX_BATCHES = 200;
const MAX_TRAVELLERS_COUNTED = 2000;
const CHANGED_ELSEWHERE =
  "Someone else changed this plan. Your text is still here; reload the plan to see theirs.";

async function requireBatch(ctx: Ctx, jobCardId: Id<"jobCards">, rawBatchId: string | undefined) {
  if (!rawBatchId) {
    return;
  }
  const batchId = ctx.db.normalizeId("travelBatches", rawBatchId);
  const batch = batchId ? await ctx.db.get("travelBatches", batchId) : null;
  if (batch?.jobCardId !== jobCardId) {
    throw new ConvexError("Choose a Travel Batch of this Job Card");
  }
  return batch;
}

export async function draftOf(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travelBatchId: Id<"travelBatches"> | undefined
) {
  return await ctx.db
    .query("itineraries")
    .withIndex("by_jobCardId_and_travelBatchId_and_frozen_and_version", (q) =>
      q.eq("jobCardId", jobCardId).eq("travelBatchId", travelBatchId).eq("frozen", false)
    )
    .first();
}

const editorPlanValidator = v.object({
  changeNote: v.union(v.string(), v.null()),
  days: v.array(dayPlanDayValidator),
  id: v.id("itineraries"),
  revision: v.number(),
  /**
   * The text of a plan from before day plans. A draft keeps it beside its days until it is
   * published; a published plan with days has none, because its text is made from them.
   */
  text: v.union(v.string(), v.null()),
  title: v.string(),
  updatedAt: v.number(),
  updatedByName: v.union(v.string(), v.null()),
  version: v.number(),
});

function textBeforeDays({ content, days, frozen }: Doc<"itineraries">) {
  if (!days) {
    return content ?? "";
  }
  return frozen ? null : (content ?? null);
}

function editorPlan(row: Doc<"itineraries"> | null) {
  return row
    ? {
        changeNote: row.changeNote ?? null,
        days: row.days ?? [],
        id: row._id,
        revision: row.revision ?? 0,
        text: textBeforeDays(row),
        title: row.title,
        updatedAt: row.updatedAt,
        updatedByName: row.updatedByName ?? null,
        version: row.version,
      }
    : null;
}

/**
 * How many people travel in each group, and how many read each plan by the rule of `planForGroup`:
 * their own group's when it has one, otherwise the trip's. The trip is under `null`. Null for a
 * trip too large to count, never a wrong number.
 */
async function countReaders(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  groupsWithOwnPlan: ReadonlySet<Id<"travelBatches">>
) {
  const rows = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_TRAVELLERS_COUNTED + 1);
  if (rows.length > MAX_TRAVELLERS_COUNTED) {
    return null;
  }
  const travelling = rows.filter(isTravelling);
  const inGroup = new Map<Id<"travelBatches">, number>();
  for (const { travelBatchId } of travelling) {
    if (travelBatchId) {
      inGroup.set(travelBatchId, (inGroup.get(travelBatchId) ?? 0) + 1);
    }
  }
  const withOwnPlan = [...groupsWithOwnPlan].reduce((sum, id) => sum + (inGroup.get(id) ?? 0), 0);
  return (travelBatchId: Id<"travelBatches"> | null) => {
    if (travelBatchId === null) {
      return { readerCount: travelling.length - withOwnPlan, travellerCount: travelling.length };
    }
    const travellerCount = inGroup.get(travelBatchId) ?? 0;
    return {
      readerCount: groupsWithOwnPlan.has(travelBatchId) ? travellerCount : 0,
      travellerCount,
    };
  };
}

/** Everything the plan's editor shows: the trip's plan, then each Travel Batch's own, if any. */
export const editor = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const [batches, proposal] = await Promise.all([
      ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_BATCHES),
      job.proposalId ? ctx.db.get("proposals", job.proposalId) : null,
    ]);
    const plans = await Promise.all(
      [undefined, ...batches].map(async (batch) => {
        const [draft, newest] = await Promise.all([
          draftOf(ctx, job._id, batch?._id),
          newestPlanVersion(ctx, job._id, batch?._id),
        ]);
        return {
          draft: editorPlan(draft),
          groupCode: batch?.batchCode ?? null,
          lastVersion: newest?.version ?? 0,
          published: editorPlan(planInUse(newest)),
          travelBatchId: batch?._id ?? null,
          travelEndDate: batch?.travelEndDate || job.travelEndDate || null,
          travelStartDate: batch?.travelStartDate || job.travelStartDate || null,
        };
      })
    );
    const counts = await countReaders(
      ctx,
      job._id,
      new Set(
        plans.flatMap(({ published, travelBatchId }) =>
          published && travelBatchId ? [travelBatchId] : []
        )
      )
    );
    return {
      plans: plans.map((plan) => ({
        ...plan,
        ...(counts?.(plan.travelBatchId) ?? { readerCount: null, travellerCount: null }),
      })),
      proposalText: proposal?.itinerarySummary ?? "",
    };
  },
  returns: v.object({
    plans: v.array(
      v.object({
        draft: v.union(editorPlanValidator, v.null()),
        groupCode: v.union(v.string(), v.null()),
        /** The last version published, 0 for none. Later ones need a note on what changed. */
        lastVersion: v.number(),
        published: v.union(editorPlanValidator, v.null()),
        /**
         * Travellers whose plan this is, cancelled ones left out. The trip's counts everyone whose
         * group has no plan of its own, also before the trip's first publish; a group's is 0 until
         * it has one. Null, with `travellerCount`, over 2,000 travellers.
         */
        readerCount: v.union(v.number(), v.null()),
        travelBatchId: v.union(v.id("travelBatches"), v.null()),
        travelEndDate: v.union(v.string(), v.null()),
        /** People travelling in this group, or on the whole trip. */
        travellerCount: v.union(v.number(), v.null()),
        travelStartDate: v.union(v.string(), v.null()),
      })
    ),
    proposalText: v.string(),
  }),
});

const revisionResult = v.object({ id: v.id("itineraries"), revision: v.number() });

export const saveDraft = mutation({
  args: {
    days: v.array(dayPlanDayValidator),
    /**
     * The draft this was written on, null when there was none. A new draft counts its revisions from
     * the start again, so the number alone can match a draft the writer never read.
     */
    draftId: v.optional(v.union(v.string(), v.null())),
    /** The draft's revision as last read; 0 when there was no draft. */
    expectedRevision: v.number(),
    jobCardId: v.string(),
    title: v.string(),
    travelBatchId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const batch = await requireBatch(ctx, job._id, args.travelBatchId);
    const days = cleanDays(args.days);
    const title = cleanPlanTitle(args.title);
    const draft = await draftOf(ctx, job._id, batch?._id);
    const sameDraft = args.draftId === undefined || args.draftId === (draft?._id ?? null);
    if (!sameDraft || (draft?.revision ?? 0) !== args.expectedRevision) {
      throw new ConvexError(CHANGED_ELSEWHERE);
    }
    const now = Date.now();
    const revision = args.expectedRevision + 1;
    const written = { days, revision, title, updatedAt: now, updatedByName: access.name };
    if (draft) {
      await patchWithE2eOwnership(ctx, "itineraries", draft._id, written);
      return { id: draft._id, revision };
    }
    const id = await insertWithE2eOwnership(ctx, "itineraries", {
      ...written,
      createdAt: now,
      createdBy: access.authUserId ?? "unknown",
      frozen: false,
      jobCardId: job._id,
      travelBatchId: batch?._id,
      // A draft has no version until it is published.
      version: 0,
    });
    return { id, revision };
  },
  returns: revisionResult,
});

function assertUnchanged(draft: Doc<"itineraries">, expectedRevision: number) {
  if (draft.frozen || draft.revision !== expectedRevision) {
    throw new ConvexError(CHANGED_ELSEWHERE);
  }
}

async function requireDraft(ctx: Ctx, args: { draftId: string; expectedRevision: number }) {
  const draftId = ctx.db.normalizeId("itineraries", args.draftId);
  const draft = draftId ? await ctx.db.get("itineraries", draftId) : null;
  if (!draft) {
    throw new ConvexError("This draft is no longer there. Reload the plan.");
  }
  // Who may edit comes first: a caller without the trip never learns that its plan changed.
  const { access, job } = await requireWholeTrip(ctx, draft.jobCardId);
  assertUnchanged(draft, args.expectedRevision);
  return { access, draft, job };
}

export const publish = mutation({
  args: {
    /** Needed from the second version on: what a traveller should know has changed. */
    changeNote: v.optional(v.string()),
    draftId: v.string(),
    expectedRevision: v.number(),
  },
  handler: async (ctx, args) => {
    const { access, draft, job } = await requireDraft(ctx, args);
    const days = draft.days ?? [];
    assertPublishable(days);
    const [batch, previous] = await Promise.all([
      requireBatch(ctx, job._id, draft.travelBatchId),
      newestPlanVersion(ctx, job._id, draft.travelBatchId),
    ]);
    const changeNote = previous ? cleanChangeNote(args.changeNote) : null;
    if (changeNote === "") {
      throw new ConvexError("Say what changed, so travellers know what to look for");
    }
    const version = (previous?.version ?? 0) + 1;
    await patchWithE2eOwnership(ctx, "itineraries", draft._id, {
      changeNote,
      content: dayPlanText(days),
      frozen: true,
      title: publishedPlanTitle(draft.title, job),
      updatedAt: Date.now(),
      updatedByName: access.name,
      version,
    });
    await createActivity(ctx, access, {
      action: "day_plan_published",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} day plan published${batch ? ` for ${batch.batchCode}` : ""}, version ${version}`,
      metadata: { changeNote },
    });
    if (!batch) {
      await announceDayPlan(ctx, job, draft._id);
    }
    return { id: draft._id, version };
  },
  returns: v.object({ id: v.id("itineraries"), version: v.number() }),
});

/**
 * A Travel Batch stops having a plan of its own: its travellers and tour managers read the trip's
 * plan from now on, and get each new version of it. An open draft is refused, because it was
 * written as the next version of the plan being left.
 */
export const returnToTripPlan = mutation({
  args: {
    /** The version of the group's plan the editor showed. */
    expectedVersion: v.number(),
    jobCardId: v.string(),
    travelBatchId: v.string(),
  },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const batch = await requireBatch(ctx, job._id, args.travelBatchId);
    if (!batch) {
      throw new ConvexError("Choose a Travel Batch of this Job Card");
    }
    const [own, draft, trip] = await Promise.all([
      latestPublishedPlan(ctx, job._id, batch._id),
      draftOf(ctx, job._id, batch._id),
      latestPublishedPlan(ctx, job._id),
    ]);
    if (!own) {
      throw new ConvexError(`${batch.batchCode} has no published plan of its own`);
    }
    if (own.version !== args.expectedVersion) {
      throw new ConvexError(
        `${batch.batchCode} is now on version ${own.version} of its plan. Check it and try again`
      );
    }
    if (draft) {
      throw new ConvexError(
        `${batch.batchCode} has a draft. Publish it or throw it away first, then go back to the trip's plan`
      );
    }
    if (!trip) {
      throw new ConvexError(
        `The trip has no published plan, so ${batch.batchCode} would have none to read`
      );
    }
    await patchWithE2eOwnership(ctx, "itineraries", own._id, { withdrawnAt: Date.now() });
    await createActivity(ctx, access, {
      action: "day_plan_returned_to_trip",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} day plan for ${batch.batchCode} went back to the trip's plan, version ${trip.version}`,
      metadata: { leftVersion: own.version },
    });
    return { tripVersion: trip.version };
  },
  returns: v.object({ tripVersion: v.number() }),
});

/** Throws the draft away. What is published stays. */
export const discardDraft = mutation({
  args: { draftId: v.string(), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const { draft } = await requireDraft(ctx, args);
    await ctx.db.delete("itineraries", draft._id);
    return null;
  },
  returns: v.null(),
});
