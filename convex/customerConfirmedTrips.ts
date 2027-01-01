import type { PaginationOptions } from "convex/server";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { canSeeQueryRecord, PERMISSIONS, requireStaff } from "./crm/lib";
import { canonicalAuthUserId } from "./lib/authIdentity";
import { upsertConfirmedJourneyEntitlement } from "./lib/customerIdentityAccess";
import { isGrantHeld, isKeptFromAccount, openHolds } from "./lib/customerTripAccessHolds";
import { dayPlanForPack, dayPlanText } from "./lib/dayPlan";
import { latestPublishedPlan } from "./lib/publishedPlan";
import { visaForTravellers, visaForTravellersValidator } from "./lib/visaGuidance";

const CONFIRMED_TRIP_PAGE_SIZE = 20;

const accountHolderOptionValidator = v.object({
  email: v.string(),
  id: v.id("userProfiles"),
  name: v.string(),
});

// CRM facts (query code, lead source, preparation status, ticketing scope, group size) are the
// Organizer's; a Traveller's packet carries only their trip, dates and frozen itinerary.
const confirmedTripPacketValidator = v.object({
  confirmedOfferId: v.id("confirmedOffers"),
  confirmedPax: v.optional(v.number()),
  destination: v.string(),
  entitlement: v.object({
    role: v.union(v.literal("organizer"), v.literal("traveller")),
    source: v.union(
      v.literal("crm_operator_grant"),
      v.literal("identity_migration"),
      v.literal("trip_invite")
    ),
  }),
  itinerary: v.union(
    v.object({
      content: v.string(),
      /** The same plan by day and stop, for the Arrival Pack. A plan typed as one text has none. */
      days: v.optional(
        v.array(
          v.object({
            date: v.union(v.string(), v.null()),
            day: v.number(),
            stops: v.array(v.object({ text: v.string(), time: v.union(v.string(), v.null()) })),
            title: v.union(v.string(), v.null()),
          })
        )
      ),
      title: v.string(),
      version: v.number(),
    }),
    v.null()
  ),
  jobCode: v.union(v.string(), v.null()),
  jobStatus: v.optional(v.union(v.string(), v.null())),
  queryCode: v.optional(v.string()),
  readOnly: v.literal(true as const),
  // Commercial facts belong to the Organizer's view only. A Traveller entitlement must not
  // expose the organizer's commercial facts (docs/customer-account/CONTEXT.md, "Traveller").
  sellingPricePerPax: v.optional(v.number()),
  source: v.optional(v.union(v.string(), v.null())),
  taxRate: v.optional(v.number()),
  ticketingScope: v.optional(v.union(v.string(), v.null())),
  travelEndDate: v.string(),
  travelStartDate: v.string(),
  /** The visa part of the destination page staff chose for the trip, with that page's name. */
  visa: v.optional(visaForTravellersValidator.extend({ place: v.string() })),
});

async function visaOfJob(ctx: QueryCtx | MutationCtx, jobCard: Doc<"jobCards"> | null) {
  const guide = jobCard?.destinationGuideId
    ? await ctx.db.get("destinationGuides", jobCard.destinationGuideId)
    : null;
  const visa = visaForTravellers(guide?.published?.visa);
  return guide?.published && visa ? { ...visa, place: guide.published.title } : undefined;
}

async function packetForQuery(
  ctx: QueryCtx | MutationCtx,
  queryRow: Doc<"queries">,
  entitlement: Doc<"customerJourneyEntitlements">
) {
  if (
    !queryRow.confirmedOfferId ||
    entitlement.role === "purchaser" ||
    entitlement.source === "public_booking_owner"
  ) {
    return null;
  }
  const [offer, jobCard] = await Promise.all([
    ctx.db.get("confirmedOffers", queryRow.confirmedOfferId),
    ctx.db
      .query("jobCards")
      .withIndex("by_queryId", (q) => q.eq("queryId", queryRow._id))
      .first(),
  ]);
  if (
    !offer ||
    (jobCard && (await isGrantHeld(ctx, await openHolds(ctx, jobCard._id), entitlement)))
  ) {
    return null;
  }
  const [itinerary, visa] = await Promise.all([
    jobCard ? latestPublishedPlan(ctx, jobCard._id) : null,
    visaOfJob(ctx, jobCard),
  ]);
  const organizerFacts =
    entitlement.role === "organizer"
      ? {
          confirmedPax: offer.confirmedPax,
          jobStatus: jobCard?.status ?? null,
          queryCode: queryRow.queryCode,
          sellingPricePerPax: offer.sellingPricePerPax,
          source: offer.source ?? queryRow.source ?? null,
          taxRate: offer.taxRate ?? 0,
          ticketingScope: queryRow.ticketingScope ?? null,
        }
      : {};
  return {
    confirmedOfferId: offer._id,
    destination: offer.destination ?? queryRow.destination ?? "Destination details to follow",
    entitlement: { role: entitlement.role, source: entitlement.source },
    itinerary: itinerary
      ? {
          content: itinerary.days
            ? dayPlanText(itinerary.days, [], { withTitles: true })
            : (itinerary.content ?? ""),
          days: itinerary.days && dayPlanForPack(itinerary.days),
          title: itinerary.title,
          version: itinerary.version,
        }
      : null,
    jobCode: jobCard?.jobCode ?? null,
    readOnly: true as const,
    ...organizerFacts,
    travelEndDate: offer.travelEndDate ?? "",
    travelStartDate: offer.travelStartDate,
    visa,
  };
}

function boundedPaginationOptions(options: PaginationOptions): PaginationOptions {
  return {
    ...options,
    maximumRowsRead: CONFIRMED_TRIP_PAGE_SIZE,
    numItems: Math.max(1, Math.min(options.numItems, CONFIRMED_TRIP_PAGE_SIZE)),
  };
}

function isConfirmedTripEntitlement(
  row: Doc<"customerJourneyEntitlements">
): row is Doc<"customerJourneyEntitlements"> & {
  confirmedOfferId: Id<"confirmedOffers">;
  queryId: Id<"queries">;
} {
  return (
    row.revokedAt === undefined &&
    row.queryId !== undefined &&
    row.confirmedOfferId !== undefined &&
    row.capabilities.includes("view_confirmed_trip") &&
    row.role !== "purchaser" &&
    row.source !== "public_booking_owner" &&
    // A claimed app invite is shown in the app, behind the trip's pilot switch (ADR 0020).
    row.source !== "trip_invite"
  );
}

export async function loadConfirmedTripPacketPage(
  ctx: QueryCtx,
  authUserId: string,
  paginationOpts: PaginationOptions
) {
  const entitlementPage = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_authUserId_createdAt", (q) => q.eq("authUserId", authUserId))
    .order("desc")
    .paginate(boundedPaginationOptions(paginationOpts));
  const entitlements = entitlementPage.page.filter(isConfirmedTripEntitlement);
  const queryRows = await Promise.all(
    entitlements.map((row) => ctx.db.get("queries", row.queryId))
  );
  const packets = await Promise.all(
    entitlements.map((entitlement, index) => {
      const queryRow = queryRows[index];
      return queryRow ? packetForQuery(ctx, queryRow, entitlement) : null;
    })
  );
  return {
    ...entitlementPage,
    page: packets
      .filter((packet): packet is NonNullable<typeof packet> => packet !== null)
      .sort((left, right) => right.travelStartDate.localeCompare(left.travelStartDate)),
  };
}

/**
 * One confirmed trip as this account may see it now, or null. It is read exactly as the Account's
 * list reads it, so whatever closes a trip there closes it here.
 */
export async function loadOwnConfirmedTrip(
  ctx: QueryCtx | MutationCtx,
  authUserId: string,
  confirmedOfferId: Id<"confirmedOffers">
) {
  const grants = await ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_confirmedOfferId_authUserId", (q) =>
      q.eq("confirmedOfferId", confirmedOfferId).eq("authUserId", authUserId)
    )
    .take(CONFIRMED_TRIP_PAGE_SIZE);
  const packets = await Promise.all(
    grants.filter(isConfirmedTripEntitlement).map(async (grant) => {
      const queryRow = await ctx.db.get("queries", grant.queryId);
      return queryRow ? await packetForQuery(ctx, queryRow, grant) : null;
    })
  );
  return packets.find((packet) => packet?.confirmedOfferId === confirmedOfferId) ?? null;
}

export const getMyConfirmedTripPackets = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    const authUserId = identity ? canonicalAuthUserId(identity) : null;
    if (!authUserId) {
      return { continueCursor: "", isDone: true, page: [] };
    }
    return await loadConfirmedTripPacketPage(ctx, authUserId, args.paginationOpts);
  },
  returns: paginationResultValidator(confirmedTripPacketValidator),
});

export const listAccountHolderOptions = query({
  args: { paginationOpts: paginationOptsValidator, search: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_QUERIES);
    const search = args.search?.trim().toLowerCase() ?? "";
    const result = await ctx.db.query("userProfiles").order("desc").paginate(args.paginationOpts);
    return {
      ...result,
      page: result.page.flatMap((profile) =>
        !profile.archivedAt &&
        profile.authUserId?.includes("|") &&
        (!search ||
          profile.name.toLowerCase().includes(search) ||
          profile.email.toLowerCase().includes(search))
          ? [{ email: profile.email, id: profile._id, name: profile.name }]
          : []
      ),
    };
  },
  returns: paginationResultValidator(accountHolderOptionValidator),
});

export const grantConfirmedTripEntitlement = mutation({
  args: {
    accountHolderProfileId: v.id("userProfiles"),
    queryId: v.id("queries"),
    role: v.union(v.literal("organizer"), v.literal("traveller")),
  },
  handler: async (ctx: MutationCtx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_QUERIES);
    if (!access.staffId) {
      throw new ConvexError("FORBIDDEN");
    }
    const queryRow = await ctx.db.get("queries", args.queryId);
    if (!(queryRow?.confirmedOfferId && canSeeQueryRecord(access, queryRow))) {
      throw new ConvexError("Confirmed Query not found");
    }
    const accountHolder = await ctx.db.get("userProfiles", args.accountHolderProfileId);
    if (!(accountHolder && !accountHolder.archivedAt && accountHolder.authUserId?.includes("|"))) {
      throw new ConvexError("Account Holder not found");
    }
    const { authUserId, email } = accountHolder;
    if (await isKeptFromAccount(ctx, queryRow._id, { authUserId, email })) {
      throw new ConvexError(
        "This person's access was taken away on the Job Card. Operations can give it back there"
      );
    }
    const entitlementId = await upsertConfirmedJourneyEntitlement(ctx, {
      accountHolderProfileId: accountHolder._id,
      authUserId: accountHolder.authUserId,
      confirmedOfferId: queryRow.confirmedOfferId,
      grantedByStaffId: access.staffId,
      queryId: queryRow._id,
      role: args.role,
    });
    return { entitlementId };
  },
  returns: v.object({ entitlementId: v.id("customerJourneyEntitlements") }),
});
