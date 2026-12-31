import type { UserIdentity } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { isAppPilotOn } from "./crm/appPilot";
import { insertWithE2eOwnership } from "./crm/lib/e2eOwnership";
import { activeTravellerEntitlements } from "./customerTripInvites";
import { myFeedback, myFeedbackValidator } from "./lib/appTripFeedback";
import { canonicalAuthUserId } from "./lib/authIdentity";
import {
  chooseConsent,
  chooseConsentOnArrival,
  closeConsentChoice,
  consentAnswerValidator,
  consentChoiceValidator,
  consentState,
  consentValidator,
  requireConsentVersion,
  tickConsentOnInvite,
} from "./lib/customerAppConsent";
import { coverPhotoValidator, destinationCoverValidator } from "./lib/customerAppCovers";
import {
  authorizedCustomerIdentityIds,
  ensureCanonicalIdentityLink,
} from "./lib/customerIdentityAccess";
import {
  entitlementJob,
  isGrantHeld,
  isLoginHeld,
  isTravellerHeld,
  openHolds,
} from "./lib/customerTripAccessHolds";
import {
  flightsValidator,
  localContacts,
  localContactsValidator,
  staysValidator,
  tripFlights,
  tripStays,
} from "./lib/customerTripDetails";
import {
  firstName,
  hashTripInviteToken,
  TRIP_INVITE_ERRORS,
  TRIP_INVITE_TOKEN_PATTERN,
} from "./lib/customerTripInvites";
import { destinationInfoValidator, publicDestinationInfo } from "./lib/destinationGuide";
import { planForGroup, publicPlan, publishedPlanFields } from "./lib/publishedPlan";
import {
  checklistOf,
  checklistRowsValidator,
  checklistStateValidator,
  itemState,
  publicChecklist,
  storedState,
} from "./lib/travellerChecklist";
import { photoCover, photoOfGuide, tripCover, tripCoverWithPage } from "./lib/tripCover";

/**
 * The customer app's read and claim API (ADR 0020). Every read starts from the caller's own
 * Journey Entitlements and shows a trip only while its Job Card's app pilot is on, so a trip
 * appears in the app exactly when Operations press Start pilot. A trip is addressed by its
 * entitlement id, never by a Job Card id, so a guessed id reaches nothing.
 *
 * Travellers see their own Traveller row and those of the minors who name it as a guardian
 * (ADR 0018), with status words for documents but never document files, numbers or dates. Nobody
 * sees any other traveller's documents or messages: an entitlement without a Traveller row (an
 * operator grant) sees trip-wide contacts and, for an organizer, only the announcements sent to the
 * whole trip. No prices are returned.
 */

type Ctx = QueryCtx | MutationCtx;
type Entitlement = Doc<"customerJourneyEntitlements">;

const MAX_ENTITLEMENTS = 100;
const MAX_ANNOUNCEMENTS = 50;
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

const phaseValidator = v.union(v.literal("upcoming"), v.literal("ongoing"), v.literal("past"));

const tripSummaryValidator = v.object({
  /** The destination's photo (website path and BlurHash), or null: the app draws a cover. */
  cover: destinationCoverValidator,
  destination: v.string(),
  /** The caller's own group (Travel Batch code), as on the trip detail's `me`; null without one. */
  groupCode: v.union(v.string(), v.null()),
  groupName: v.string(),
  jobCode: v.string(),
  minorCount: v.number(),
  phase: phaseValidator,
  role: v.union(v.literal("organizer"), v.literal("traveller")),
  travelEndDate: v.union(v.string(), v.null()),
  travellerName: v.union(v.string(), v.null()),
  travelStartDate: v.union(v.string(), v.null()),
  tripId: v.id("customerJourneyEntitlements"),
});

const documentRowValidator = v.object({
  fullName: v.string(),
  isMinor: v.boolean(),
  passportStatus: v.union(v.string(), v.null()),
  ticketStatus: v.union(v.string(), v.null()),
  travellerId: v.id("travellers"),
  visaRequired: v.boolean(),
  visaStatus: v.union(v.string(), v.null()),
});

const tripDetailValidator = v.object({
  announcements: v.array(
    v.object({
      authorName: v.string(),
      body: v.string(),
      id: v.id("fieldAnnouncements"),
      sharedAt: v.number(),
    })
  ),
  /** What to do before departure, for the caller and the minors in their care. */
  checklist: v.optional(checklistRowsValidator),
  contacts: v.array(
    v.object({
      id: v.id("tourManagerAssignments"),
      name: v.string(),
      phone: v.union(v.string(), v.null()),
      reportingInstructions: v.union(v.string(), v.null()),
      scope: v.union(v.literal("trip"), v.literal("group")),
    })
  ),
  /** The published page about the destination, if the Job Card names one. */
  destinationInfo: v.optional(
    destinationInfoValidator.extend({ photo: v.optional(coverPhotoValidator) })
  ),
  documents: v.array(documentRowValidator),
  /** Whether the caller can send feedback about this trip; see `customerTripFeedback:send`. */
  feedback: v.optional(myFeedbackValidator),
  /** The traveller's own flights; empty when the records do not say which are theirs. */
  flights: v.optional(flightsValidator),
  /** Others to call on this trip, such as a local agent or an emergency number. */
  localContacts: v.optional(localContactsValidator),
  me: v.union(
    v.null(),
    v.object({
      fullName: v.string(),
      groupCode: v.union(v.string(), v.null()),
      travellerId: v.id("travellers"),
    })
  ),
  minors: v.array(
    v.object({
      consent: consentValidator,
      /** Goes back with the guardian's next choice about this child. */
      consentTurn: v.optional(v.number()),
      fullName: v.string(),
      travellerId: v.id("travellers"),
    })
  ),
  plan: v.union(v.null(), v.object(publishedPlanFields)),
  /** Hotels of the whole trip and of the traveller's own Travel Batch, in the order of the stay. */
  stays: v.optional(staysValidator),
  trip: tripSummaryValidator,
  updatedAt: v.number(),
});

function istDay(now: number) {
  return new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function tripPhase(
  startDate: string | null,
  endDate: string | null,
  referenceNow: number
): "upcoming" | "ongoing" | "past" {
  const today = istDay(referenceNow);
  const start = startDate || null;
  const end = endDate || start;
  if (end && end < today) {
    return "past";
  }
  if (start && start <= today) {
    return "ongoing";
  }
  return "upcoming";
}

interface TravelDates {
  travelEndDate: string | null;
  travelStartDate: string | null;
}

/** The day a trip's feedback opens; none without dates. */
export const tripLastDay = (dates: TravelDates) =>
  dates.travelEndDate || dates.travelStartDate || null;

/** From the trip's last day in India, when its feedback opens; never without dates. */
export function tripLastDayReached(dates: TravelDates, referenceNow: number) {
  const lastDay = tripLastDay(dates);
  return Boolean(lastDay && lastDay <= istDay(referenceNow));
}

async function callerIdentity(ctx: Ctx) {
  const identity = await ctx.auth.getUserIdentity();
  return identity && canonicalAuthUserId(identity) ? identity : null;
}

function isAppEntitlement(row: Entitlement) {
  return (
    row.revokedAt === undefined &&
    row.role !== "purchaser" &&
    row.capabilities.includes("view_confirmed_trip")
  );
}

async function entitlementTraveller(ctx: Ctx, row: Entitlement, job: Doc<"jobCards">) {
  if (!row.travellerId) {
    return null;
  }
  const traveller = await ctx.db.get("travellers", row.travellerId);
  return traveller && traveller.jobCardId === job._id && !traveller.cancellation ? traveller : null;
}

async function guardedMinors(ctx: Ctx, guardian: Doc<"travellers">) {
  const [first, second] = await Promise.all([
    ctx.db
      .query("travellers")
      .withIndex("by_firstGuardianTravellerId", (q) =>
        q.eq("firstGuardianTravellerId", guardian._id)
      )
      .take(20),
    ctx.db
      .query("travellers")
      .withIndex("by_secondGuardianTravellerId", (q) =>
        q.eq("secondGuardianTravellerId", guardian._id)
      )
      .take(20),
  ]);
  const byId = new Map<Id<"travellers">, Doc<"travellers">>();
  for (const row of [...first, ...second]) {
    if (row.isMinor === true && !row.cancellation && row.jobCardId === guardian.jobCardId) {
      byId.set(row._id, row);
    }
  }
  return [...byId.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** A Travel Batch's own dates, each falling back to the Job Card's. */
export function groupDates(
  job: Pick<Doc<"jobCards">, "travelEndDate" | "travelStartDate">,
  batch: Pick<Doc<"travelBatches">, "travelEndDate" | "travelStartDate"> | null
): TravelDates {
  return {
    travelEndDate: batch?.travelEndDate || job.travelEndDate || null,
    travelStartDate: batch?.travelStartDate || job.travelStartDate || null,
  };
}

export async function travelDates(
  ctx: Ctx,
  job: Doc<"jobCards">,
  traveller: Doc<"travellers"> | null
) {
  const batch = traveller?.travelBatchId
    ? await ctx.db.get("travelBatches", traveller.travelBatchId)
    : null;
  return { batch, ...groupDates(job, batch) };
}

interface ResolvedTrip {
  cover: Awaited<ReturnType<typeof tripCover>>;
  dates: Awaited<ReturnType<typeof travelDates>>;
  entitlement: Entitlement;
  job: Doc<"jobCards">;
  minors: Doc<"travellers">[];
  /** The destination page's photo, when `cover` had to look for it. */
  pagePhoto?: ResolvedTrip["cover"];
  traveller: Doc<"travellers"> | null;
}

async function resolveTrip(ctx: Ctx, entitlement: Entitlement): Promise<ResolvedTrip | null> {
  if (!isAppEntitlement(entitlement)) {
    return null;
  }
  const job = await entitlementJob(ctx, entitlement);
  // Checked on every read, so a trip that was taken away is closed at the next request.
  if (
    !(job && isAppPilotOn(job)) ||
    (await isGrantHeld(ctx, await openHolds(ctx, job._id), entitlement))
  ) {
    return null;
  }
  const traveller = await entitlementTraveller(ctx, entitlement, job);
  if (entitlement.travellerId && !traveller) {
    // The invited Traveller row was cancelled or moved: show nothing rather than the whole trip.
    return null;
  }
  if (traveller && traveller.isMinor !== false) {
    // Later marked a minor, or the age record was cleared: minors never hold a login (ADR 0018).
    return null;
  }
  const [minors, dates] = await Promise.all([
    traveller ? guardedMinors(ctx, traveller) : Promise.resolve([]),
    travelDates(ctx, job, traveller),
  ]);
  const photos = await tripCoverWithPage(ctx, job, dates.batch);
  return { ...photos, dates, entitlement, job, minors, traveller };
}

function summary(trip: ResolvedTrip, referenceNow: number) {
  const { cover, dates, entitlement, job, minors, traveller } = trip;
  const destination = dates.batch?.destination || job.destination || "Destination to follow";
  return {
    cover,
    destination,
    groupCode: dates.batch?.batchCode ?? null,
    groupName: job.clientName,
    jobCode: job.jobCode,
    minorCount: minors.length,
    phase: tripPhase(dates.travelStartDate, dates.travelEndDate, referenceNow),
    role: entitlement.role === "organizer" ? ("organizer" as const) : ("traveller" as const),
    travelEndDate: dates.travelEndDate,
    travellerName: traveller?.fullName ?? null,
    travelStartDate: dates.travelStartDate,
    tripId: entitlement._id,
  };
}

/** The account's rows that still count, however many ended before them. */
function activeAccountEntitlements(ctx: Ctx, authUserId: string) {
  return ctx.db
    .query("customerJourneyEntitlements")
    .withIndex("by_authUserId_and_revokedAt", (q) =>
      q.eq("authUserId", authUserId).eq("revokedAt", undefined)
    );
}

async function callerEntitlements(ctx: Ctx, identity: UserIdentity) {
  const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
  const pages = await Promise.all(
    identityIds.map((authUserId) =>
      activeAccountEntitlements(ctx, authUserId).order("desc").take(MAX_ENTITLEMENTS)
    )
  );
  return { entitlements: pages.flat(), identityIds };
}

/** The caller's trips that are open in the app, newest departure first. Past trips stay listed. */
export const listMyTrips = query({
  args: { referenceNow: v.number() },
  handler: async (ctx, args) => {
    const identity = await callerIdentity(ctx);
    if (!identity) {
      return [];
    }
    const { entitlements } = await callerEntitlements(ctx, identity);
    const resolved = await Promise.all(entitlements.map((row) => resolveTrip(ctx, row)));
    // One row per Job Card; an entitlement naming the caller's own Traveller wins.
    const byJob = new Map<Id<"jobCards">, ResolvedTrip>();
    for (const trip of resolved) {
      if (!trip) {
        continue;
      }
      const current = byJob.get(trip.job._id);
      if (!current || (!current.traveller && trip.traveller)) {
        byJob.set(trip.job._id, trip);
      }
    }
    return [...byJob.values()]
      .map((trip) => summary(trip, args.referenceNow))
      .sort((a, b) => (b.travelStartDate ?? "").localeCompare(a.travelStartDate ?? ""));
  },
  returns: v.array(tripSummaryValidator),
});

/** Imports write free text here; the app gets one of two words, or nothing. */
export function passportStatusWord(value: string | undefined) {
  const word = value?.trim().toLowerCase();
  if (!word) {
    return null;
  }
  return word === "received" ? "Received" : "Pending";
}

export function documentRow(row: Doc<"travellers">) {
  return {
    fullName: row.fullName,
    isMinor: row.isMinor === true,
    passportStatus: passportStatusWord(row.passportStatus),
    ticketStatus: row.ticketStatus ?? null,
    travellerId: row._id,
    visaRequired: row.visaRequired,
    visaStatus: row.visaRequired ? (row.visaStatus ?? null) : null,
  };
}

export async function loadOwnTrip(ctx: Ctx, rawTripId: string) {
  const identity = await callerIdentity(ctx);
  if (!identity) {
    return null;
  }
  const tripId = ctx.db.normalizeId("customerJourneyEntitlements", rawTripId);
  const entitlement = tripId ? await ctx.db.get("customerJourneyEntitlements", tripId) : null;
  if (!entitlement) {
    return null;
  }
  const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
  if (!identityIds.includes(entitlement.authUserId)) {
    return null;
  }
  return await resolveTrip(ctx, entitlement);
}

/** The published page of the trip's destination with its photo, which `cover` may have read. */
async function tripDestinationInfo(ctx: Ctx, { job, pagePhoto }: ResolvedTrip) {
  const guide = job.destinationGuideId
    ? await ctx.db.get("destinationGuides", job.destinationGuideId)
    : null;
  const info = publicDestinationInfo(guide, job.destinationGuideNote);
  if (!(guide && info)) {
    return;
  }
  if (pagePhoto !== undefined) {
    return { ...info, photo: pagePhoto ?? undefined };
  }
  const photo = await photoOfGuide(ctx, guide._id);
  return { ...info, photo: photo ? photoCover(photo) : undefined };
}

/** One trip: the day plan, the tour managers to call, document status words and announcements. */
export const getMyTrip = query({
  args: { referenceNow: v.number(), tripId: v.string() },
  handler: async (ctx, args) => {
    const trip = await loadOwnTrip(ctx, args.tripId);
    if (!trip) {
      return null;
    }
    const { entitlement, job, minors, traveller } = trip;
    // The caller's own row first, then one for each minor in their care.
    const documents = traveller ? [traveller, ...minors].map(documentRow) : [];
    const [
      feedback,
      itinerary,
      assignments,
      announcementRows,
      consents,
      stays,
      flights,
      otherContacts,
      destinationInfo,
      checklist,
    ] = await Promise.all([
      myFeedback(ctx, traveller, tripLastDayReached(trip.dates, args.referenceNow)),
      planForGroup(ctx, job._id, traveller?.travelBatchId),
      ctx.db
        .query("tourManagerAssignments")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", job._id))
        .take(50),
      ctx.db
        .query("fieldAnnouncements")
        .withIndex("by_jobCardId_and_sharedAt", (q) => q.eq("jobCardId", job._id))
        .order("desc")
        .take(200),
      Promise.all(minors.map((minor) => consentState(ctx, entitlement._id, minor._id))),
      tripStays(ctx, job._id, traveller?.travelBatchId),
      tripFlights(ctx, job, traveller, trip.dates.travelStartDate ?? undefined),
      localContacts(ctx, job._id),
      tripDestinationInfo(ctx, trip),
      publicChecklist(ctx, job._id, documents),
    ]);
    const myGroup = traveller?.travelBatchId;
    const contacts = assignments
      .filter((row) => row.status === "Assigned")
      // Trip-wide managers for everyone; a group's manager only for that group's travellers.
      .filter((row) => !row.travelBatchId || (traveller !== null && row.travelBatchId === myGroup))
      .map((row) => ({
        id: row._id,
        name: row.name,
        phone: row.phone?.trim() || null,
        reportingInstructions: row.reportingInstructions?.trim() || null,
        scope: row.travelBatchId ? ("group" as const) : ("trip" as const),
      }));
    const audience = new Set<Id<"travellers">>(
      traveller ? [traveller._id, ...minors.map((minor) => minor._id)] : []
    );
    const announcements = announcementRows
      .filter((row) => {
        if (traveller) {
          return row.recipientTravellerIds.some((id) => audience.has(id));
        }
        // An organizer sees only what the tour manager sent to the whole trip.
        return entitlement.role === "organizer" && row.audience === "trip";
      })
      .slice(0, MAX_ANNOUNCEMENTS)
      .map((row) => ({
        authorName: row.authorName,
        body: row.body,
        id: row._id,
        sharedAt: row.sharedAt,
      }));
    const { batch } = trip.dates;
    return {
      announcements,
      checklist,
      contacts,
      destinationInfo,
      documents,
      feedback,
      flights,
      localContacts: otherContacts,
      me: traveller
        ? {
            fullName: traveller.fullName,
            groupCode: batch?.batchCode ?? null,
            travellerId: traveller._id,
          }
        : null,
      minors: minors.map((minor, index) => ({
        consent: consents[index]?.consent ?? "none",
        consentTurn: consents[index]?.consentTurn,
        fullName: minor.fullName,
        travellerId: minor._id,
      })),
      plan: itinerary ? publicPlan(itinerary) : null,
      stays,
      trip: summary(trip, args.referenceNow),
      updatedAt: Math.max(
        job.updatedAt,
        itinerary?.updatedAt ?? 0,
        announcementRows[0]?.updatedAt ?? 0,
        traveller?.updatedAt ?? 0
      ),
    };
  },
  returns: v.union(v.null(), tripDetailValidator),
});

async function inviteForToken(ctx: Ctx, token: string) {
  if (!TRIP_INVITE_TOKEN_PATTERN.test(token)) {
    return null;
  }
  const tokenHash = await hashTripInviteToken(token);
  return await ctx.db
    .query("customerTripInvites")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .first();
}

/**
 * What an invite link is for, before the traveller accepts it: first names only, and the trip
 * only once it is open in the app. Holding the token is the only way to reach this.
 */
export const previewInvite = query({
  args: { referenceNow: v.number(), token: v.string() },
  handler: async (ctx, args) => {
    const invite = await inviteForToken(ctx, args.token);
    if (!invite) {
      return { status: "invalid" as const };
    }
    const identity = await callerIdentity(ctx);
    const caller = identity ? canonicalAuthUserId(identity) : null;
    if (invite.status === "claimed") {
      return caller && invite.claimedByAuthUserId === caller && invite.entitlementId
        ? { status: "claimed_by_you" as const, tripId: invite.entitlementId }
        : { status: "used" as const };
    }
    // The caller's clock only shows a link as expired sooner, never keeps it alive.
    if (
      invite.status === "revoked" ||
      invite.expiresAt <= args.referenceNow ||
      invite.expiresAt <= Date.now()
    ) {
      return { status: "expired" as const };
    }
    const [job, traveller, holds] = await Promise.all([
      ctx.db.get("jobCards", invite.jobCardId),
      ctx.db.get("travellers", invite.travellerId),
      openHolds(ctx, invite.jobCardId),
    ]);
    // Only a Traveller recorded as an adult can hold a login; unset age is not adult (ADR 0018).
    if (!(job && traveller) || traveller.cancellation || traveller.isMinor !== false) {
      return { status: "invalid" as const };
    }
    if (
      (await isTravellerHeld(ctx, holds, traveller)) ||
      (caller &&
        (await isLoginHeld(ctx, holds, { authUserId: caller, email: identity?.email, traveller })))
    ) {
      return { status: "expired" as const };
    }
    const [minors, dates] = await Promise.all([
      guardedMinors(ctx, traveller),
      travelDates(ctx, job, traveller),
    ]);
    const open = isAppPilotOn(job);
    return {
      firstName: firstName(traveller.fullName),
      minors: minors.map((minor) => ({
        firstName: firstName(minor.fullName),
        travellerId: minor._id,
      })),
      status: "valid" as const,
      trip: open
        ? {
            cover: await tripCover(ctx, job, dates.batch),
            destination: dates.batch?.destination || job.destination || "Destination to follow",
            groupCode: dates.batch?.batchCode ?? null,
            travelEndDate: dates.travelEndDate,
            travelStartDate: dates.travelStartDate,
          }
        : null,
    };
  },
  returns: v.union(
    v.object({ status: v.literal("invalid") }),
    v.object({ status: v.literal("expired") }),
    v.object({ status: v.literal("used") }),
    v.object({ status: v.literal("claimed_by_you"), tripId: v.id("customerJourneyEntitlements") }),
    v.object({
      firstName: v.string(),
      minors: v.array(v.object({ firstName: v.string(), travellerId: v.id("travellers") })),
      status: v.literal("valid"),
      trip: v.union(
        v.null(),
        v.object({
          cover: destinationCoverValidator,
          destination: v.string(),
          groupCode: v.union(v.string(), v.null()),
          travelEndDate: v.union(v.string(), v.null()),
          travelStartDate: v.union(v.string(), v.null()),
        })
      ),
    })
  ),
});

type ClaimLoad =
  | { status: "already_claimed"; tripId: Id<"customerJourneyEntitlements"> }
  | {
      invite: Doc<"customerTripInvites">;
      job: Doc<"jobCards">;
      status: "claimable";
      traveller: Doc<"travellers">;
    };

/** The invite behind a token, if the caller may claim it now. Every refusal is the same error. */
async function loadClaim(
  ctx: MutationCtx,
  token: string,
  login: { authUserId: string; email?: string }
): Promise<ClaimLoad> {
  const { authUserId } = login;
  const invite = await inviteForToken(ctx, token);
  if (
    invite?.status === "claimed" &&
    invite.claimedByAuthUserId === authUserId &&
    invite.entitlementId
  ) {
    return { status: "already_claimed", tripId: invite.entitlementId };
  }
  if (!(invite && invite.status === "pending" && invite.expiresAt > Date.now())) {
    throw new ConvexError(TRIP_INVITE_ERRORS.invalid);
  }
  const [job, traveller] = await Promise.all([
    ctx.db.get("jobCards", invite.jobCardId),
    ctx.db.get("travellers", invite.travellerId),
  ]);
  if (!(job && traveller) || traveller.cancellation || traveller.jobCardId !== job._id) {
    throw new ConvexError(TRIP_INVITE_ERRORS.invalid);
  }
  if (traveller.isMinor !== false) {
    // A minor, or a Traveller whose age is not recorded: never an adult login (ADR 0018).
    throw new ConvexError(TRIP_INVITE_ERRORS.minor);
  }
  const holds = await openHolds(ctx, job._id);
  if (
    (await isTravellerHeld(ctx, holds, traveller)) ||
    (await isLoginHeld(ctx, holds, { ...login, traveller }))
  ) {
    throw new ConvexError(TRIP_INVITE_ERRORS.invalid);
  }
  const holders = await activeTravellerEntitlements(ctx, traveller._id);
  if (holders.some((row) => row.authUserId !== authUserId)) {
    // Someone else already holds this Traveller's trip; staff resolve it.
    throw new ConvexError(TRIP_INVITE_ERRORS.invalid);
  }
  return { invite, job, status: "claimable", traveller };
}

/**
 * Creates the caller's traveller entitlement for the invited Traveller, or adds the Traveller
 * link to an operator grant they already hold on the same trip (which keeps its role).
 */
async function linkTravellerEntitlement(
  ctx: MutationCtx,
  input: {
    authUserId: string;
    invite: Doc<"customerTripInvites">;
    job: Doc<"jobCards">;
    now: number;
    traveller: Doc<"travellers">;
  }
) {
  const { authUserId, invite, job, now, traveller } = input;
  const mine = await activeAccountEntitlements(ctx, authUserId).take(MAX_ENTITLEMENTS);
  const sameTrip = await Promise.all(
    mine
      .filter((row) => row.role !== "purchaser")
      .map(async (row) => ((await entitlementJob(ctx, row))?._id === job._id ? row : null))
  );
  const onTrip = sameTrip.filter((row): row is Entitlement => row !== null);
  const others = await Promise.all(
    onTrip.flatMap((row) =>
      row.travellerId && row.travellerId !== traveller._id
        ? [ctx.db.get("travellers", row.travellerId)]
        : []
    )
  );
  // A row left by a Traveller deleted or cancelled since does not count; it is reused below, so this
  // account keeps one entry for the trip and stops naming the old Traveller.
  if (others.some((other) => other && !other.cancellation)) {
    throw new ConvexError(TRIP_INVITE_ERRORS.alreadyOnTrip);
  }
  const [existing] = onTrip;
  if (existing) {
    await ctx.db.patch("customerJourneyEntitlements", existing._id, {
      jobCardId: job._id,
      travellerId: traveller._id,
      updatedAt: now,
    });
    return existing._id;
  }
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .first();
  return await ctx.db.insert("customerJourneyEntitlements", {
    accountHolderProfileId: profile?._id,
    authUserId,
    capabilities: ["view_confirmed_trip"],
    confirmedOfferId: job.confirmedOfferId,
    createdAt: now,
    grantedByStaffId: invite.createdByStaffId,
    jobCardId: job._id,
    queryId: job.queryId,
    role: "traveller",
    source: "trip_invite",
    travellerId: traveller._id,
    updatedAt: now,
  });
}

/**
 * Accepts an invite for the signed-in Account Holder. It creates a traveller entitlement naming
 * the invited Traveller row, marks the invite used, and records the guardian's consent tick for
 * each minor they name. Accepting twice with the same account returns the same trip.
 */
export const claimInvite = mutation({
  args: {
    consent: v.optional(
      v.object({ minorTravellerIds: v.array(v.id("travellers")), textVersion: v.string() })
    ),
    token: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!(identity && canonicalAuthUserId(identity))) {
      throw new ConvexError(TRIP_INVITE_ERRORS.unauthorized);
    }
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    const claim = await loadClaim(ctx, args.token, {
      authUserId,
      email: identity.email,
    });
    if (claim.status === "already_claimed") {
      return { tripId: claim.tripId };
    }
    const { invite, job, traveller } = claim;
    const now = Date.now();
    const entitlementId = await linkTravellerEntitlement(ctx, {
      authUserId,
      invite,
      job,
      now,
      traveller,
    });
    await ctx.db.patch("customerTripInvites", invite._id, {
      claimedAt: now,
      claimedByAuthUserId: authUserId,
      entitlementId,
      status: "claimed",
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncPersonStamps, {
      authUserId,
    });
    if (args.consent && args.consent.minorTravellerIds.length > 0) {
      requireConsentVersion(args.consent.textVersion);
      const minors = new Map(
        (await guardedMinors(ctx, traveller)).map((row) => [row._id, row] as const)
      );
      const entitlement = await ctx.db.get("customerJourneyEntitlements", entitlementId);
      for (const minorId of new Set(args.consent.minorTravellerIds)) {
        const minor = minors.get(minorId);
        if (!(minor && entitlement)) {
          throw new ConvexError(TRIP_INVITE_ERRORS.consentNotGuardian);
        }
        // biome-ignore lint/performance/noAwaitInLoops: one append-only record per minor, in order
        await tickConsentOnInvite(ctx, {
          authUserId,
          entitlement,
          guardian: traveller,
          minor,
          textVersion: args.consent.textVersion,
        });
      }
    }
    return { tripId: entitlementId };
  },
  returns: v.object({ tripId: v.id("customerJourneyEntitlements") }),
});

/**
 * A guardian gives or withdraws their consent for one minor on the trip; each is a new record.
 * With `choice` the answer is final and the same on every retry; without it, null as ever.
 */
export const setParentalConsent = mutation({
  args: {
    action: v.union(v.literal("granted"), v.literal("withdrawn")),
    choice: v.optional(consentChoiceValidator),
    minorTravellerId: v.id("travellers"),
    textVersion: v.string(),
    tripId: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!(identity && canonicalAuthUserId(identity))) {
      throw new ConvexError(TRIP_INVITE_ERRORS.unauthorized);
    }
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    const trip = await loadOwnTrip(ctx, args.tripId);
    const minor = trip?.minors.find((row) => row._id === args.minorTravellerId);
    if (!(trip?.traveller && minor)) {
      throw new ConvexError(TRIP_INVITE_ERRORS.consentNotGuardian);
    }
    const input = {
      action: args.action,
      authUserId,
      entitlement: trip.entitlement,
      guardian: trip.traveller,
      minor,
      textVersion: args.textVersion,
    };
    if (args.choice) {
      return await chooseConsent(ctx, input, args.choice);
    }
    await chooseConsentOnArrival(ctx, input);
    return null;
  },
  returns: v.union(v.null(), consentAnswerValidator),
});

/**
 * For a choice the app got no answer to: says whether it counted and, if not, refuses it from now
 * on. It needs only the caller's own grant, so it also answers once the trip is closed in the app.
 */
export const closeParentalConsentChoice = mutation({
  args: {
    ...consentChoiceValidator.fields,
    minorTravellerId: v.id("travellers"),
    tripId: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!(identity && canonicalAuthUserId(identity))) {
      throw new ConvexError(TRIP_INVITE_ERRORS.unauthorized);
    }
    await ensureCanonicalIdentityLink(ctx, identity);
    const tripId = ctx.db.normalizeId("customerJourneyEntitlements", args.tripId);
    const [entitlement, identityIds] = await Promise.all([
      tripId ? ctx.db.get("customerJourneyEntitlements", tripId) : null,
      authorizedCustomerIdentityIds(ctx, identity),
    ]);
    if (!(entitlement && identityIds.includes(entitlement.authUserId))) {
      throw new ConvexError(TRIP_INVITE_ERRORS.consentNotGuardian);
    }
    return await closeConsentChoice(ctx, {
      choice: { requestId: args.requestId, seenTurn: args.seenTurn },
      entitlement,
      minorId: args.minorTravellerId,
    });
  },
  returns: consentAnswerValidator,
});

/**
 * The caller ticks or unticks an item for themselves or a minor in their care. Only the published
 * "traveller" items can be ticked; Citius confirms the others. Sending the same tick twice changes
 * nothing, and an item staff marked as not needed stays that way.
 */
export const setMyChecklistItem = mutation({
  args: {
    done: v.boolean(),
    itemId: v.string(),
    travellerId: v.id("travellers"),
    tripId: v.string(),
  },
  handler: async (ctx, args) => {
    if (!(await callerIdentity(ctx))) {
      throw new ConvexError(TRIP_INVITE_ERRORS.unauthorized);
    }
    const trip = await loadOwnTrip(ctx, args.tripId);
    const person = [trip?.traveller, ...(trip?.minors ?? [])].find(
      (row) => row?._id === args.travellerId
    );
    const list = trip && person ? await checklistOf(ctx, trip.job._id) : null;
    const item = list?.published?.find((row) => row.id === args.itemId);
    if (!(trip && person && item?.kind === "traveller")) {
      throw new ConvexError("CHECKLIST_ITEM_NOT_YOURS");
    }
    const key = { itemId: item.id, jobCardId: trip.job._id, travellerId: person._id };
    const stored = await storedState(ctx, key);
    const current = itemState(item, documentRow(person), stored ?? undefined);
    if (current.state === "not_needed" || (current.state === "done") === args.done) {
      return current;
    }
    if (!args.done) {
      if (stored) {
        await ctx.db.delete("travellerChecklistStates", stored._id);
      }
      return { state: "todo" as const, updatedAt: null };
    }
    const written = { setBy: "traveller" as const, state: "done" as const, updatedAt: Date.now() };
    await insertWithE2eOwnership(ctx, "travellerChecklistStates", { ...key, ...written });
    return { state: written.state, updatedAt: written.updatedAt };
  },
  returns: v.object({
    state: checklistStateValidator,
    updatedAt: v.union(v.number(), v.null()),
  }),
});
