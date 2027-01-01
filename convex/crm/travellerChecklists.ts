import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import { documentRow } from "../customerApp";
import {
  type ChecklistItem,
  checklistItemValidator,
  checklistOf,
  checklistStateValidator,
  cleanChecklistItems,
  DEFAULT_CHECKLIST_ITEMS,
  isBehind,
  itemState,
  storedState,
  storedStates,
} from "../lib/travellerChecklist";
import { createActivity } from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { isTravelling } from "./lib/travellerCounting";
import { boundedPaginationOptions } from "./paginationPolicy";
import { assertReferenceDate } from "./referenceTimePolicy";
import { requireWholeTrip } from "./tourManagerGroupScope";

/**
 * The checklist a trip's travellers see in the customer app. Operations write a draft and publish
 * it, then see where each traveller stands. The Job Card's own checklist (`checklistTasks`) is the
 * office's and is separate.
 */

type Ctx = QueryCtx | MutationCtx;

const MAX_TRAVELLERS_COUNTED = 2000;
const MAX_TRAVELLERS_PER_CHANGE = 500;
const MAX_ROWS = 100;
const CHANGED_ELSEWHERE =
  "Someone else changed this checklist. Your text is still here; reload to see theirs.";

/** The draft being written, or the default items while the Job Card has no list. */
export const editor = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const list = await checklistOf(ctx, job._id);
    return {
      draft: list?.draft ?? [...DEFAULT_CHECKLIST_ITEMS],
      published: list?.published ?? null,
      publishedAt: list?.publishedAt ?? null,
      revision: list?.revision ?? 0,
      updatedAt: list?.updatedAt ?? null,
      updatedByName: list?.updatedByName ?? null,
    };
  },
  returns: v.object({
    draft: v.array(checklistItemValidator),
    published: v.union(v.array(checklistItemValidator), v.null()),
    publishedAt: v.union(v.number(), v.null()),
    /** 0 while nothing is saved. */
    revision: v.number(),
    updatedAt: v.union(v.number(), v.null()),
    updatedByName: v.union(v.string(), v.null()),
  }),
});

const revisionResult = v.object({ revision: v.number() });

export const saveDraft = mutation({
  args: {
    expectedRevision: v.number(),
    items: v.array(checklistItemValidator),
    jobCardId: v.string(),
  },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const draft = cleanChecklistItems(args.items);
    const list = await checklistOf(ctx, job._id);
    if ((list?.revision ?? 0) !== args.expectedRevision) {
      throw new ConvexError(CHANGED_ELSEWHERE);
    }
    const now = Date.now();
    const revision = args.expectedRevision + 1;
    const written = { draft, revision, updatedAt: now, updatedByName: access.name };
    if (list) {
      await patchWithE2eOwnership(ctx, "travellerChecklists", list._id, written);
    } else {
      await insertWithE2eOwnership(ctx, "travellerChecklists", {
        ...written,
        createdAt: now,
        createdBy: access.authUserId ?? "unknown",
        jobCardId: job._id,
      });
    }
    return { revision };
  },
  returns: revisionResult,
});

/**
 * Shows the saved draft to travellers, or with `shown: false` takes the list away from them.
 * What travellers and staff ticked is kept either way, also for items no longer on the list.
 */
export const publish = mutation({
  args: { expectedRevision: v.number(), jobCardId: v.string(), shown: v.boolean() },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const list = await checklistOf(ctx, job._id);
    if (!list) {
      throw new ConvexError("Save the checklist before publishing it");
    }
    if (list.revision !== args.expectedRevision) {
      throw new ConvexError(CHANGED_ELSEWHERE);
    }
    if (args.shown && list.draft.length === 0) {
      throw new ConvexError("Add at least one item before publishing");
    }
    const now = Date.now();
    const revision = list.revision + 1;
    await patchWithE2eOwnership(ctx, "travellerChecklists", list._id, {
      published: args.shown ? list.draft : undefined,
      publishedAt: args.shown ? now : undefined,
      revision,
      updatedAt: now,
      updatedByName: access.name,
    });
    await createActivity(ctx, access, {
      action: "updated",
      entityId: job._id,
      entityType: "jobCard",
      message: `${job.jobCode} traveller checklist ${args.shown ? "published" : "taken back to draft"}`,
    });
    return { revision };
  },
  returns: revisionResult,
});

const standingValidator = v.object({
  fullName: v.string(),
  groupCode: v.union(v.string(), v.null()),
  isMinor: v.boolean(),
  states: v.array(
    v.object({
      itemId: v.string(),
      state: checklistStateValidator,
      updatedAt: v.union(v.number(), v.null()),
    })
  ),
  travellerId: v.id("travellers"),
});

/** Where one traveller stands on every published item. */
async function standingOf(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  items: readonly ChecklistItem[],
  traveller: Doc<"travellers">
) {
  const stored = await storedStates(ctx, jobCardId, traveller._id);
  const words = documentRow(traveller);
  return {
    fullName: traveller.fullName,
    groupCode: traveller.travelBatchCode || null,
    isMinor: traveller.isMinor === true,
    states: items.map((item) => ({
      itemId: item.id,
      ...itemState(item, words, stored.get(item.id)),
    })),
    travellerId: traveller._id,
  };
}

/**
 * Travellers by item, a page at a time; no rows while nothing is published. `today` is the day the
 * reader is on, here and below: a query must not read the clock.
 */
export const grid = query({
  args: { jobCardId: v.string(), paginationOpts: paginationOptsValidator, today: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const today = assertReferenceDate(args.today);
    const items = (await checklistOf(ctx, job._id))?.published;
    if (!items) {
      return { continueCursor: "", isDone: true, page: [] };
    }
    const result = await ctx.db
      .query("travellers")
      .withIndex("by_jobCardId_createdAt", (q) => q.eq("jobCardId", job._id))
      .paginate(boundedPaginationOptions(args.paginationOpts));
    const page = await Promise.all(
      result.page.filter(isTravelling).map(async (traveller) => {
        const standing = await standingOf(ctx, job._id, items, traveller);
        return {
          ...standing,
          behind: items.filter((item, index) => isBehind(item, standing.states[index].state, today))
            .length,
        };
      })
    );
    return { ...result, page };
  },
  returns: paginationResultValidator(
    standingValidator.extend({
      /** Items they are behind on. */
      behind: v.number(),
    })
  ),
});

/** The rows of the travellers asked for, in that order; anyone not travelling on this trip is left out. */
export const rows = query({
  args: { jobCardId: v.string(), travellerIds: v.array(v.id("travellers")) },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const travellerIds = [...new Set(args.travellerIds)];
    if (travellerIds.length > MAX_ROWS) {
      throw new ConvexError(`Ask for up to ${MAX_ROWS} travellers at a time`);
    }
    const items = (await checklistOf(ctx, job._id))?.published;
    if (!items) {
      return [];
    }
    const found = await Promise.all(
      travellerIds.map(async (travellerId) => {
        const traveller = await ctx.db.get("travellers", travellerId);
        return traveller?.jobCardId === job._id && isTravelling(traveller)
          ? await standingOf(ctx, job._id, items, traveller)
          : null;
      })
    );
    return found.filter((row) => row !== null);
  },
  returns: v.array(standingValidator),
});

/** Everyone travelling, with what each published item counts and how many each person is behind on. */
async function wholeTrip(ctx: Ctx, jobCardId: Id<"jobCards">, today: string) {
  const items = (await checklistOf(ctx, jobCardId))?.published;
  if (!items) {
    return null;
  }
  const all = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_TRAVELLERS_COUNTED + 1);
  if (all.length > MAX_TRAVELLERS_COUNTED) {
    throw new ConvexError(
      `The checklist counts trips of up to ${MAX_TRAVELLERS_COUNTED} travellers`
    );
  }
  const travellers = all.filter(isTravelling).map((traveller) => ({
    behind: 0,
    traveller,
    words: documentRow(traveller),
  }));
  const counts = await Promise.all(
    items.map(async (item) => {
      const ticks = item.source
        ? []
        : await ctx.db
            .query("travellerChecklistStates")
            .withIndex("by_jobCardId_and_itemId", (q) =>
              q.eq("jobCardId", jobCardId).eq("itemId", item.id)
            )
            .take(MAX_TRAVELLERS_COUNTED);
      const stored = new Map(ticks.map((row) => [row.travellerId, row]));
      const count = { done: 0, not_needed: 0, todo: 0 };
      for (const person of travellers) {
        const { state } = itemState(item, person.words, stored.get(person.traveller._id));
        count[state] += 1;
        person.behind += isBehind(item, state, today) ? 1 : 0;
      }
      return { ...item, done: count.done, notNeeded: count.not_needed, todo: count.todo };
    })
  );
  return { items: counts, travellers };
}

const countedItemsValidator = v.array(
  checklistItemValidator.extend({ done: v.number(), notNeeded: v.number(), todo: v.number() })
);

/** For the whole trip: how many travellers are behind, and how many are done with each item. */
export const progress = query({
  args: { jobCardId: v.string(), today: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const trip = await wholeTrip(ctx, job._id, assertReferenceDate(args.today));
    return (
      trip && {
        behindCount: trip.travellers.filter(({ behind }) => behind > 0).length,
        items: trip.items,
        travellerCount: trip.travellers.length,
      }
    );
  },
  returns: v.union(
    v.null(),
    v.object({
      /** Travellers behind on at least one item. */
      behindCount: v.number(),
      items: countedItemsValidator,
      travellerCount: v.number(),
    })
  ),
});

/**
 * Everyone travelling, those behind on most items first and then by name, with the same item counts
 * as `progress`: a page that shows both reads the trip once. It gives no names: `rows` has them for
 * the few on screen.
 */
export const order = query({
  args: { jobCardId: v.string(), today: v.string() },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const trip = await wholeTrip(ctx, job._id, assertReferenceDate(args.today));
    return (
      trip && {
        items: trip.items,
        travellers: trip.travellers
          .sort(
            (a, b) =>
              b.behind - a.behind || a.traveller.fullName.localeCompare(b.traveller.fullName)
          )
          .map(({ behind, traveller }) => ({
            behind,
            groupCode: traveller.travelBatchCode || null,
            travellerId: traveller._id,
          })),
      }
    );
  },
  returns: v.union(
    v.null(),
    v.object({
      items: countedItemsValidator,
      travellers: v.array(
        v.object({
          /** Items they are behind on. */
          behind: v.number(),
          groupCode: v.union(v.string(), v.null()),
          travellerId: v.id("travellers"),
        })
      ),
    })
  ),
});

const STATE_WORDS = { done: "done", not_needed: "not needed", todo: "to do" } as const;

/**
 * Staff set one item for one traveller or many at once: all of them change, or none. Passport, visa
 * and tickets are changed on the traveller's own record instead.
 */
export const setState = mutation({
  args: {
    itemId: v.string(),
    jobCardId: v.string(),
    state: checklistStateValidator,
    travellerIds: v.array(v.id("travellers")),
  },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const list = await checklistOf(ctx, job._id);
    const item = list?.published?.find(({ id }) => id === args.itemId);
    if (!item) {
      throw new ConvexError("This item is no longer on the published checklist");
    }
    if (item.source) {
      throw new ConvexError(`${item.title} follows the traveller's record. Change it there`);
    }
    const travellerIds = [...new Set(args.travellerIds)];
    if (travellerIds.length > MAX_TRAVELLERS_PER_CHANGE) {
      throw new ConvexError(`Choose up to ${MAX_TRAVELLERS_PER_CHANGE} travellers at a time`);
    }
    const { state } = args;
    const now = Date.now();
    const changes = await Promise.all(
      travellerIds.map(async (travellerId) => {
        const key = { itemId: item.id, jobCardId: job._id, travellerId };
        const [traveller, stored] = await Promise.all([
          ctx.db.get("travellers", travellerId),
          storedState(ctx, key),
        ]);
        if (traveller?.jobCardId !== job._id || !isTravelling(traveller)) {
          throw new ConvexError(
            "Someone you chose is no longer travelling. Choose the travellers again"
          );
        }
        if (itemState(item, documentRow(traveller), stored ?? undefined).state === state) {
          return false;
        }
        if (state === "todo") {
          if (stored) {
            await ctx.db.delete("travellerChecklistStates", stored._id);
          }
          return true;
        }
        const written = { setBy: "staff" as const, state, updatedAt: now };
        if (stored) {
          await patchWithE2eOwnership(ctx, "travellerChecklistStates", stored._id, written);
        } else {
          await insertWithE2eOwnership(ctx, "travellerChecklistStates", { ...key, ...written });
        }
        return true;
      })
    );
    const changed = changes.filter(Boolean).length;
    if (changed > 0) {
      await createActivity(ctx, access, {
        action: "updated",
        entityId: job._id,
        entityType: "jobCard",
        message: `${job.jobCode} checklist: ${item.title} set to ${STATE_WORDS[state]} for ${changed} traveller${changed === 1 ? "" : "s"}`,
      });
    }
    return { changed };
  },
  returns: v.object({ changed: v.number() }),
});
