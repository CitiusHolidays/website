import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type QueryCtx, query } from "../_generated/server";
import { documentRow, groupDates, tripLastDay } from "../customerApp";
import { inviteSkipReason } from "../customerTripInviteEmails";
import { activeTravellerEntitlement } from "../customerTripInvites";
import { appFeedbackRequest } from "../lib/appTripFeedback";
import {
  flightLegs,
  flightSeats,
  flightsValidator,
  ownFlightGroups,
  travellersWithoutFlight,
} from "../lib/customerTripDetails";
import { dayPlanChanges, publishedPlanTitle } from "../lib/dayPlanChanges";
import { newestPlanVersion, planInUse } from "../lib/publishedPlan";
import { type ChecklistItem, checklistOf, isBehind, itemState } from "../lib/travellerChecklist";
import { photoOfTrip } from "../lib/tripCover";
import { isAppPilotOn } from "./appPilot";
import { draftOf } from "./dayPlans";
import { isTravelling } from "./fieldSync";
import { PERMISSIONS } from "./lib";
import type { PortalAccess } from "./lib/staffAccess";
import { appReadersOf } from "./officeAnnouncements";
import { assertReferenceDate, assertReferenceNow } from "./referenceTimePolicy";
import {
  requireWholeTrip,
  resolveTravellerAccess,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import { tripContactsOf } from "./tripContactReads";

/**
 * Where each part of a trip's Traveller app stands, for the list on its Job Card. One read in place
 * of the nine parts' own: travellers, their app access and the Travel Batches are read once, and
 * each fact is worked out by the function its part uses. `summary` gives counts, dates and states only,
 * never who; `flights` names travellers to whoever the Travellers list would.
 */

const MAX_BATCHES = 200;
const MAX_FLIGHT_GROUPS = 200;
const MAX_TRAVELLERS_COUNTED = 2000;
const MAX_FLIGHT_LEGS = 1000;
const MAX_NAMES = 50;
/** An announcement holds the id of everyone it went to, so a few of them are already a large read. */
const MAX_ANNOUNCEMENTS_COUNTED = 25;
/**
 * Seats and checklist ticks are the two that grow with travellers times something. Together with
 * the travellers themselves this keeps the largest trip inside what one Convex query may read.
 */
const MAX_SEATS = 8000;
const MAX_SEATS_AND_TICKS = 24_000;

async function dayPlanFacts(
  ctx: QueryCtx,
  job: Doc<"jobCards">,
  batches: readonly Doc<"travelBatches">[]
) {
  const plans = await Promise.all(
    [undefined, ...batches].map(async (batch) => {
      const [draft, newest] = await Promise.all([
        draftOf(ctx, job._id, batch?._id),
        newestPlanVersion(ctx, job._id, batch?._id),
      ]);
      const published = planInUse(newest);
      const changes =
        draft && published?.days
          ? dayPlanChanges(
              { days: published.days, title: published.title },
              { days: draft.days ?? [], title: publishedPlanTitle(draft.title, job) }
            ).length
          : null;
      return { changes, draft: draft !== null, published };
    })
  );
  const [trip, ...groups] = plans;
  const drafts = plans.filter(({ draft }) => draft);
  return {
    draftChanges: drafts.reduce((sum, { changes }) => sum + (changes ?? 0), 0),
    drafts: drafts.length,
    firstDrafts: drafts.filter(({ changes }) => changes === null).length,
    groupsWithOwnPlan: groups.filter(({ published }) => published).length,
    version: trip.published?.version ?? 0,
  };
}

async function photoFacts(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  batches: readonly Doc<"travelBatches">[]
) {
  const [trip, ...groups] = await Promise.all([
    photoOfTrip(ctx, jobCardId),
    ...batches.map((batch) => photoOfTrip(ctx, jobCardId, batch._id)),
  ]);
  return { groupsWithOwnPhoto: groups.filter(Boolean).length, trip: trip !== null };
}

/** What the office sent. Tour managers' own messages stay with the Job Card's field updates. */
async function announcementFacts(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">
): Promise<{ lastSentAt: number | null; more: boolean; sent: number }> {
  const sent = await ctx.db
    .query("fieldAnnouncements")
    .withIndex("by_jobCardId_and_source_and_sharedAt", (q) =>
      q.eq("jobCardId", jobCardId).eq("source", "office")
    )
    .order("desc")
    .take(MAX_ANNOUNCEMENTS_COUNTED + 1);
  return {
    lastSentAt: sent[0]?.sharedAt ?? null,
    more: sent.length > MAX_ANNOUNCEMENTS_COUNTED,
    sent: Math.min(sent.length, MAX_ANNOUNCEMENTS_COUNTED),
  };
}

type Seats = Doc<"seatAllocations">[];

/** The trip's flights, its seats and whoever sees no flight; null when there is too much to count. */
async function readFlights(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  travelling: readonly Doc<"travellers">[] | null
): Promise<{
  flightGroups: Doc<"flightGroups">[];
  seats: Seats;
  without: readonly Doc<"travellers">[] | null;
}> {
  const flightGroups = await ctx.db
    .query("flightGroups")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_FLIGHT_GROUPS + 1);
  if (flightGroups.length > MAX_FLIGHT_GROUPS) {
    // A flight that was not read may be somebody's, so nobody is called without one.
    return { flightGroups, seats: [], without: null };
  }
  if (!travelling || flightGroups.length === 0) {
    return { flightGroups, seats: [], without: travelling };
  }
  const seats = await ctx.db
    .query("seatAllocations")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .take(MAX_SEATS + 1);
  return {
    flightGroups,
    seats,
    without:
      seats.length > MAX_SEATS ? null : travellersWithoutFlight(travelling, flightGroups, seats),
  };
}

async function flightFacts(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  travelling: readonly Doc<"travellers">[] | null
) {
  const { flightGroups, seats, without } = await readFlights(ctx, jobCardId, travelling);
  return {
    groups: flightGroups.length,
    ...(flightGroups.length > MAX_FLIGHT_GROUPS && { more: true }),
    seatsRead: seats.length,
    without: without?.length ?? null,
  };
}

/** Travellers behind on at least one item, or null when there is too much to read. */
async function countBehind(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  items: readonly ChecklistItem[],
  travelling: readonly Doc<"travellers">[],
  { mayRead, onList, today }: { mayRead: number; onList: number; today: string }
) {
  // Nobody is behind on an item whose day is still to come, so its ticks are not read.
  const owed = items.filter((item) => isBehind(item, "todo", today));
  const ticked = owed.filter((item) => !item.source);
  // Passport, visa and tickets are on the traveller: whoever is behind on those needs no more reads.
  const upToDate = travelling.filter((traveller) => {
    const words = documentRow(traveller);
    return owed.every(
      (item) => !(item.source && isBehind(item, itemState(item, words, undefined).state, today))
    );
  });
  if (ticked.length === 0 || upToDate.length === 0) {
    return travelling.length - upToDate.length;
  }
  if (ticked.length * onList > mayRead) {
    return null;
  }
  const rows = await Promise.all(
    ticked.map((item) =>
      ctx.db
        .query("travellerChecklistStates")
        .withIndex("by_jobCardId_and_itemId", (q) =>
          q.eq("jobCardId", jobCardId).eq("itemId", item.id)
        )
        .take(MAX_TRAVELLERS_COUNTED)
    )
  );
  const stored = rows.map((states) => new Map(states.map((state) => [state.travellerId, state])));
  const done = upToDate.filter((traveller) => {
    const words = documentRow(traveller);
    return ticked.every(
      (item, index) =>
        !isBehind(item, itemState(item, words, stored[index].get(traveller._id)).state, today)
    );
  });
  return travelling.length - done.length;
}

/**
 * Who holds an invite that still works. A new invite ends the one before it, so a traveller has at
 * most one that is unused. Read once for the trip: a lookup for each traveller, beside the one for
 * their app access, is more than one Convex query may make.
 */
async function invitedNow(ctx: QueryCtx, jobCardId: Id<"jobCards">, referenceNow: number) {
  const unused = await ctx.db
    .query("customerTripInvites")
    .withIndex("by_jobCardId_and_status", (q) =>
      q.eq("jobCardId", jobCardId).eq("status", "pending")
    )
    .take(MAX_TRAVELLERS_COUNTED);
  return new Set(
    unused.filter(({ expiresAt }) => expiresAt > referenceNow).map(({ travellerId }) => travellerId)
  );
}

async function appFacts(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  travelling: readonly Doc<"travellers">[] | null,
  referenceNow: number
) {
  if (!travelling) {
    return { readyToInvite: null, using: null };
  }
  const readers = [...new Set(travelling.flatMap(appReadersOf))];
  const [invited, entitlements] = await Promise.all([
    invitedNow(ctx, jobCardId, referenceNow),
    Promise.all(readers.map((travellerId) => activeTravellerEntitlement(ctx, travellerId))),
  ]);
  const inApp = new Set(readers.filter((_, index) => entitlements[index]));
  return {
    readyToInvite: travelling.filter(
      (traveller) =>
        !invited.has(traveller._id) &&
        inviteSkipReason(traveller, inApp.has(traveller._id)) === null
    ).length,
    using: travelling.filter((traveller) => appReadersOf(traveller).some((id) => inApp.has(id)))
      .length,
  };
}

/** The first day someone on the trip can send feedback: the last day of the group home first. */
function feedbackOpensOn(
  job: Doc<"jobCards">,
  batches: readonly Doc<"travelBatches">[],
  travelling: readonly Doc<"travellers">[] | null
): string | null {
  const byId = new Map(batches.map((batch) => [batch._id, batch]));
  const groups = travelling
    ? new Set(travelling.map(({ travelBatchId }) => travelBatchId && byId.get(travelBatchId)))
    : new Set([undefined, ...batches]);
  const days = [...(groups.size > 0 ? groups : [undefined])].flatMap(
    (batch) => tripLastDay(groupDates(job, batch || null)) ?? []
  );
  return days.sort()[0] ?? null;
}

const count = v.number();
/** Null for a trip with more travellers than one read can count, never a wrong number. */
const travellerCount = v.union(v.number(), v.null());

export const summary = query({
  args: {
    jobCardId: v.string(),
    /** The time an invite must still work at, as the invites list is asked. Without it, `today`. */
    referenceNow: v.optional(v.number()),
    /** The day the reader is on: a query must not read the clock. */
    today: v.string(),
  },
  handler: async (ctx, args) => {
    const { job } = await requireWholeTrip(ctx, args.jobCardId);
    const today = assertReferenceDate(args.today);
    const [batches, all, list, guide, contacts, announcements, closed] = await Promise.all([
      ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_BATCHES + 1),
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_TRAVELLERS_COUNTED + 1),
      checklistOf(ctx, job._id),
      job.destinationGuideId ? ctx.db.get("destinationGuides", job.destinationGuideId) : null,
      tripContactsOf(ctx, job._id),
      announcementFacts(ctx, job._id),
      appFeedbackRequest(ctx, job._id),
    ]);
    const travelling = all.length > MAX_TRAVELLERS_COUNTED ? null : all.filter(isTravelling);
    const firstBatches = batches.slice(0, MAX_BATCHES);
    const [dayPlan, photo, app, { seatsRead, ...flights }] = await Promise.all([
      dayPlanFacts(ctx, job, firstBatches),
      photoFacts(ctx, job._id, firstBatches),
      appFacts(
        ctx,
        job._id,
        travelling,
        args.referenceNow === undefined ? Date.parse(today) : assertReferenceNow(args.referenceNow)
      ),
      flightFacts(ctx, job._id, travelling),
    ]);
    const items = list?.published;
    const behind =
      items && travelling
        ? await countBehind(ctx, job._id, items, travelling, {
            mayRead: MAX_SEATS_AND_TICKS - seatsRead,
            // Cancelled travellers' ticks are read as well.
            onList: all.length,
            today,
          })
        : null;
    const shown = contacts.filter(({ shownToTravellers }) => shownToTravellers).length;
    return {
      announcements,
      checklist: { behind, published: Boolean(items), started: list !== null },
      contacts: { hidden: contacts.length - shown, shown },
      dayPlan,
      destination: guide
        ? { published: guide.published !== undefined, title: guide.draft.title }
        : null,
      feedback: {
        closed: closed?.revokedAt !== undefined,
        opensOn: feedbackOpensOn(job, batches, travelling),
      },
      flights,
      groups: batches.length,
      invites: { ready: app.readyToInvite },
      ...(batches.length > MAX_BATCHES && { moreGroups: true }),
      photo,
      shownToTravellers: isAppPilotOn(job),
      travelling: travelling?.length ?? null,
      usingApp: app.using,
    };
  },
  returns: v.object({
    announcements: v.object({
      lastSentAt: v.union(v.number(), v.null()),
      /** There are more than `sent`, which stops counting at 25. */
      more: v.boolean(),
      sent: count,
    }),
    checklist: v.object({
      /** Null also while nothing is published. */
      behind: travellerCount,
      published: v.boolean(),
      /** A list was saved, published or not. */
      started: v.boolean(),
    }),
    contacts: v.object({ hidden: count, shown: count }),
    dayPlan: v.object({
      /** What the drafts change against the plan each would replace. */
      draftChanges: count,
      /** Plans with a draft: the trip's and any group's. */
      drafts: count,
      /** Drafts with no published plan to compare with. */
      firstDrafts: count,
      groupsWithOwnPlan: count,
      /** The trip's plan that travellers read; 0 for none. */
      version: count,
    }),
    destination: v.union(v.null(), v.object({ published: v.boolean(), title: v.string() })),
    feedback: v.object({
      /** Staff closed it for the whole trip. */
      closed: v.boolean(),
      /** The first day it opens for anyone; null while the trip has no dates. */
      opensOn: v.union(v.string(), v.null()),
    }),
    flights: v.object({
      /** Flight groups on the Job Card. */
      groups: count,
      /** There are at least `groups`: counting stops at 201. */
      more: v.optional(v.boolean()),
      /** Travellers whose app shows no flight. */
      without: travellerCount,
    }),
    /** Travel Batches. */
    groups: count,
    /** Travellers "Invite" would email: they hold no invite that works, and nothing stops the email. */
    invites: v.object({ ready: travellerCount }),
    /** There are at least `groups`: counting stops at 201, and plans and photos cover the first 200. */
    moreGroups: v.optional(v.boolean()),
    photo: v.object({ groupsWithOwnPhoto: count, trip: v.boolean() }),
    /** "Travellers see this trip" is on. */
    shownToTravellers: v.boolean(),
    travelling: travellerCount,
    usingApp: travellerCount,
  }),
});

const NOBODY: ReadonlySet<string> = new Set();

const daysOf = (flightGroups: readonly Doc<"flightGroups">[]) =>
  new Set(flightGroups.map(({ departureDate }) => departureDate));

/**
 * The flights a Travel Batch is meant to take, its own or on other days the trip's, and the days
 * whose flight its travellers would see if nobody had a seat.
 */
function flightsFor(
  flightGroups: readonly Doc<"flightGroups">[],
  travelBatchId: Id<"travelBatches"> | undefined
) {
  const own = flightGroups.filter(
    (group) => travelBatchId && group.travelBatchId === travelBatchId
  );
  const ownDays = daysOf(own);
  const ofTheTrip = flightGroups.filter(
    (group) => !(group.travelBatchId || ownDays.has(group.departureDate))
  );
  const seats = { mine: NOBODY, others: NOBODY };
  return {
    clearDays: daysOf(ownFlightGroups(flightGroups, seats, travelBatchId)),
    meant: [...own, ...ofTheTrip],
  };
}

/** For each flight, how many travellers see it in their app and how many it is for but do not. */
function flightViewers(
  flightGroups: readonly Doc<"flightGroups">[],
  travelling: readonly Doc<"travellers">[],
  seats: Seats
) {
  const { others, seatsOf } = flightSeats(seats);
  const viewers = new Map(
    flightGroups.map(({ _id }) => [
      _id,
      { notSeen: 0, sameDay: false, seen: 0, seenIn: new Set<Id<"travelBatches"> | null>() },
    ])
  );
  const batchIds = [...new Set(travelling.map(({ travelBatchId }) => travelBatchId))];
  const plans = new Map(batchIds.map((id) => [id, flightsFor(flightGroups, id)]));
  for (const { _id, travelBatchId } of travelling) {
    const mine = seatsOf.get(_id) ?? NOBODY;
    const shown = ownFlightGroups(flightGroups, { mine, others }, travelBatchId);
    const shownDays = daysOf(shown);
    for (const group of shown) {
      const viewed = viewers.get(group._id);
      if (viewed) {
        viewed.seen += 1;
        viewed.seenIn.add(travelBatchId ?? null);
      }
    }
    const plan = plans.get(travelBatchId);
    for (const group of plan?.meant ?? []) {
      const viewed = viewers.get(group._id);
      if (viewed && !shownDays.has(group.departureDate)) {
        viewed.notSeen += 1;
        viewed.sameDay ||= !plan?.clearDays.has(group.departureDate);
      }
    }
  }
  return viewers;
}

/** Which of these travellers the caller may name: whoever the Travellers list would show them. */
async function namedInTravellersList(
  ctx: QueryCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  travellers: readonly Doc<"travellers">[]
) {
  if (!access.permissions.includes(PERMISSIONS.VIEW_TRAVELLERS)) {
    return null;
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  const listed = await resolveTravellerAccess(ctx, access, job, linkedQuery);
  return listed
    ? travellers.filter((traveller) => travellerInGroupScope(listed.scope, traveller))
    : null;
}

/** Each flight of the trip with how many travellers see it in their app, and who sees none. */
export const flights = query({
  args: { jobCardId: v.string() },
  handler: async (ctx, args) => {
    const { access, job } = await requireWholeTrip(ctx, args.jobCardId);
    const [batches, all, segments] = await Promise.all([
      ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_BATCHES + 1),
      ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_TRAVELLERS_COUNTED + 1),
      ctx.db
        .query("flightSegments")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(MAX_FLIGHT_LEGS + 1),
    ]);
    const travelling = all.length > MAX_TRAVELLERS_COUNTED ? null : all.filter(isTravelling);
    const { flightGroups, seats, without } = await readFlights(ctx, job._id, travelling);
    const viewers = travelling && without ? flightViewers(flightGroups, travelling, seats) : null;
    const named = without && (await namedInTravellersList(ctx, access, job, without));
    const batchOf = new Map(batches.map((batch) => [batch._id, batch]));
    const groupCode = (id: Id<"travelBatches"> | undefined) =>
      (id && batchOf.get(id)?.batchCode) || null;
    const rows = flightGroups.map((group) => {
      const batch = (group.travelBatchId && batchOf.get(group.travelBatchId)) || null;
      const viewed = viewers?.get(group._id);
      const cause = viewed?.sameDay ? ("sameDay" as const) : ("seats" as const);
      return {
        groupCode: groupCode(group.travelBatchId),
        hiddenBy: viewed?.notSeen ? cause : null,
        id: group._id,
        isFor: viewed ? viewed.seen + viewed.notSeen : null,
        legs: flightLegs(
          group,
          segments.filter(({ flightGroupId }) => flightGroupId === group._id),
          groupDates(job, batch).travelStartDate ?? undefined
        ),
        route: group.route,
        seenBy: viewed?.seen ?? null,
        seenIn: [...(viewed?.seenIn ?? [])],
        wholeTrip: !group.travelBatchId,
      };
    });
    return {
      flights: rows.sort((a, b) =>
        (a.legs[0]?.date ?? "9999").localeCompare(b.legs[0]?.date ?? "9999")
      ),
      groups: batches.map(({ _id, batchCode }) => ({ code: batchCode, id: _id })),
      ...((flightGroups.length > MAX_FLIGHT_GROUPS ||
        segments.length > MAX_FLIGHT_LEGS ||
        batches.length > MAX_BATCHES) && { more: true }),
      travelling: travelling?.length ?? null,
      without: {
        count: without?.length ?? null,
        travellers:
          named
            ?.map(({ _id, fullName, travelBatchId }) => ({
              fullName,
              groupCode: groupCode(travelBatchId),
              id: _id,
            }))
            .sort((a, b) => a.fullName.localeCompare(b.fullName))
            .slice(0, MAX_NAMES) ?? null,
      },
    };
  },
  returns: v.object({
    flights: v.array(
      v.object({
        /** The code of its Travel Batch; null for a flight of the whole trip. */
        groupCode: v.union(v.string(), v.null()),
        /**
         * Why someone it is for does not see it: another flight leaves the same day and nothing
         * says whose is whose, or it seats other travellers but not them.
         */
        hiddenBy: v.union(v.literal("sameDay"), v.literal("seats"), v.null()),
        id: v.id("flightGroups"),
        /** Travellers it is for, whether they see it or not. */
        isFor: travellerCount,
        legs: flightsValidator,
        route: v.string(),
        /** Travellers whose app shows it. */
        seenBy: travellerCount,
        /**
         * The Travel Batches of those travellers; null for one who has none. A batch is here as soon
         * as one of its travellers sees the flight: `seenBy` below `isFor` says that others do not.
         */
        seenIn: v.array(v.union(v.id("travelBatches"), v.null())),
        /** No Travel Batch is chosen for it. */
        wholeTrip: v.boolean(),
      })
    ),
    /** The trip's Travel Batches. */
    groups: v.array(v.object({ code: v.string(), id: v.id("travelBatches") })),
    /** The trip has more flights, legs or Travel Batches than one read takes: some are missing here. */
    more: v.optional(v.boolean()),
    travelling: travellerCount,
    /** Travellers whose app shows no flight, as `summary` counts them. */
    without: v.object({
      count: travellerCount,
      /** The first 50 by name; null for a caller the Travellers list would refuse. */
      travellers: v.union(
        v.null(),
        v.array(
          v.object({
            fullName: v.string(),
            groupCode: v.union(v.string(), v.null()),
            id: v.id("travellers"),
          })
        )
      ),
    }),
  }),
});
