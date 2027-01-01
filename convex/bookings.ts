import type { UserIdentity } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { customerInvoiceSummary } from "./bookingInvoices";
import { scheduleBookingPaymentFollowUp } from "./bookingPaymentFollowUps";
import { assertReferenceNow } from "./crm/referenceTimePolicy";
import {
  projectCustomerJourneyDetail,
  projectCustomerJourneySummary,
  sortCustomerJourneySummaries,
} from "./customerJourneyModel";
import {
  isPaidBooking,
  type PaymentCase,
  type PaymentHoldReason,
  paymentHoldReason,
  paysInFull,
  refundsIn,
  settleBooking,
} from "./lib/bookingPaymentHold";
import {
  bookingOrderId,
  bookingPaymentId,
  findBookingByOrderId,
  findBookingByPaymentId,
  isBookingOrderId,
  orderIdFields,
  paymentIdFields,
} from "./lib/bookingProviderIds";
import {
  authorizedCustomerIdentityIds,
  ensureCanonicalIdentityLink,
  findBookingEntitlement,
  projectJourneyEntitlement,
  publicAccountId,
  upsertBookingEntitlement,
} from "./lib/customerIdentityAccess";
import { assertPaymentMutationSecret } from "./lib/paymentMutationAuth";
import {
  bookingTransitionResultValidator,
  checkoutResultValidator,
  customerBookingOutputValidator,
  customerJourneyDetailResultValidator,
  customerJourneySummariesResultValidator,
  myBookingsResultValidator,
  pendingBookingResultValidator,
} from "./publicReturnContracts";
import { scheduleUnbookedPayment } from "./unbookedPayments";

const VALID_CURRENCIES = new Set(["INR", "USD"]);

const getIdentity = async (ctx: QueryCtx | MutationCtx) => await ctx.auth.getUserIdentity();

const getIdentityOrThrow = async (ctx: QueryCtx | MutationCtx) => {
  const identity = await getIdentity(ctx);
  if (!identity) {
    throw new ConvexError("UNAUTHORIZED");
  }
  return identity;
};

const resolveTrip = async (
  ctx: QueryCtx | MutationCtx,
  tripIdentifier: string
): Promise<Doc<"trips"> | null> => {
  const normalizedTripId = ctx.db.normalizeId("trips", tripIdentifier);
  if (normalizedTripId) {
    const trip = await ctx.db.get("trips", normalizedTripId);
    if (trip) {
      return trip;
    }
  }

  const byLegacyId = await ctx.db
    .query("trips")
    .withIndex("by_legacyTripId", (q) => q.eq("legacyTripId", tripIdentifier))
    .unique();
  if (byLegacyId) {
    return byLegacyId;
  }

  return await ctx.db
    .query("trips")
    .withIndex("by_slug", (q) => q.eq("slug", tripIdentifier))
    .unique();
};

const toApiTrip = (trip: Doc<"trips">) => ({
  availableSeats: trip.availableSeats,
  coverImage: trip.coverImage ?? "",
  createdAt: new Date(trip.createdAt).toISOString(),
  description: trip.description ?? "",
  difficulty: trip.difficulty ?? "",
  endDate: trip.endDate,
  exclusions: trip.exclusions ?? [],
  gallery: trip.gallery ?? [],
  id: trip._id,
  inclusions: trip.inclusions ?? [],
  isActive: trip.isActive,
  itinerary: trip.itinerary ?? [],
  legacyTripId: trip.legacyTripId ?? null,
  name: trip.name,
  priceInr: trip.priceInr,
  priceUsd: trip.priceUsd,
  slug: trip.slug,
  startDate: trip.startDate,
  totalSeats: trip.totalSeats,
  updatedAt: new Date(trip.updatedAt).toISOString(),
});

const toApiBooking = (booking: Doc<"bookings">) => ({
  confirmedAt: booking.confirmedAt ? new Date(booking.confirmedAt).toISOString() : null,
  createdAt: new Date(booking.createdAt).toISOString(),
  currency: booking.currency,
  id: booking._id,
  notes: booking.notes ?? null,
  providerOrderId: bookingOrderId(booking),
  providerPaymentId: bookingPaymentId(booking),
  status: booking.status,
  totalAmount: booking.totalAmount,
  travelerDetails: booking.travelerDetails ?? null,
  travelers: booking.travelers,
  tripId: booking.tripId,
  updatedAt: new Date(booking.updatedAt).toISOString(),
  userId: booking.userId,
});

// Keep customer reads allow-listed. Payment-provider identifiers, internal
// notes, traveler details, and auth ownership never cross the public boundary.
export const toCustomerBooking = (booking: Doc<"bookings">) => ({
  confirmedAt: booking.confirmedAt ? new Date(booking.confirmedAt).toISOString() : null,
  createdAt: new Date(booking.createdAt).toISOString(),
  currency: booking.currency,
  id: booking._id,
  status: booking.status,
  totalAmount: booking.totalAmount,
  travelers: booking.travelers,
  tripId: booking.tripId,
  updatedAt: new Date(booking.updatedAt).toISOString(),
});

const getUserProfile = async (ctx: QueryCtx | MutationCtx, authUserId: string) =>
  await ctx.db
    .query("userProfiles")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .unique();

async function getAuthorizedUserProfile(ctx: QueryCtx | MutationCtx, identity: UserIdentity) {
  const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
  const profiles = await Promise.all(
    identityIds.map((authUserId) => getUserProfile(ctx, authUserId))
  );
  return profiles.find(Boolean) ?? null;
}

async function loadAuthorizedBookings(ctx: QueryCtx, identity: UserIdentity) {
  const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
  const [legacyPages, entitlementPages] = await Promise.all([
    Promise.all(
      identityIds.map((authUserId) =>
        ctx.db
          .query("bookings")
          .withIndex("by_userId_createdAt", (q) => q.eq("userId", authUserId))
          .order("desc")
          .take(100)
      )
    ),
    Promise.all(
      identityIds.map((authUserId) =>
        ctx.db
          .query("customerJourneyEntitlements")
          .withIndex("by_authUserId_createdAt", (q) => q.eq("authUserId", authUserId))
          .order("desc")
          .take(100)
      )
    ),
  ]);
  const entitlementRows = entitlementPages
    .flat()
    .filter(
      (row): row is Doc<"customerJourneyEntitlements"> & { bookingId: Id<"bookings"> } =>
        row.revokedAt === undefined &&
        row.bookingId !== undefined &&
        row.capabilities.includes("view_booking")
    );
  const entitledBookings = await Promise.all(
    entitlementRows.map((entitlement) => ctx.db.get("bookings", entitlement.bookingId))
  );
  const entitlementByBooking = new Map(
    entitlementRows.map((entitlement) => [
      String(entitlement.bookingId),
      projectJourneyEntitlement(entitlement),
    ])
  );
  const bookings = new Map<string, Doc<"bookings">>();
  for (const booking of [...legacyPages.flat(), ...entitledBookings]) {
    if (booking) {
      bookings.set(String(booking._id), booking);
    }
  }
  return [...bookings.values()]
    .sort(
      (left, right) =>
        right.createdAt - left.createdAt || String(right._id).localeCompare(String(left._id))
    )
    .slice(0, 100)
    .map((booking) => ({
      booking,
      entitlement:
        entitlementByBooking.get(String(booking._id)) ??
        ({ role: "purchaser", source: "legacy_booking_owner" } as const),
    }));
}

const ensureValidCheckoutArgs = (travelers: number, currency: string) => {
  if (travelers < 1 || travelers > 10) {
    throw new ConvexError("Traveler count must be between 1 and 10");
  }
  if (!VALID_CURRENCIES.has(currency)) {
    throw new ConvexError("Unsupported currency");
  }
};

export const prepareCheckout = query({
  args: {
    currency: v.string(),
    travelers: v.number(),
    tripIdentifier: v.string(),
  },
  handler: async (ctx, args) => {
    const identity = await getIdentityOrThrow(ctx);
    ensureValidCheckoutArgs(args.travelers, args.currency);

    const trip = await resolveTrip(ctx, args.tripIdentifier);
    if (!trip?.isActive) {
      throw new ConvexError("Trip not found or inactive");
    }
    if (trip.availableSeats < args.travelers) {
      throw new ConvexError(`Only ${trip.availableSeats} seats available`);
    }

    const profile = await getAuthorizedUserProfile(ctx, identity);
    const pricePerPerson = args.currency === "INR" ? trip.priceInr : trip.priceUsd;

    return {
      currency: args.currency,
      pricePerPerson,
      totalAmount: pricePerPerson * args.travelers,
      travelers: args.travelers,
      trip: toApiTrip(trip),
      user: {
        email: profile?.email ?? identity.email ?? "",
        id: await publicAccountId(identity, profile?._id),
        name: profile?.name ?? identity.name ?? "Traveler",
        phoneNumber: profile?.phoneNumber ?? "",
      },
    };
  },
  returns: checkoutResultValidator,
});

/**
 * Server-only: the create-order route calls this with the payment mutation secret, on behalf of
 * the signed-in customer, right after it created the Cashfree order for `amount`. A browser
 * cannot call it directly, so it cannot attach a booking to an order it chose.
 */
export const createPendingBooking = mutation({
  args: {
    // The provider order amount in minor units. The booking must owe exactly this.
    amount: v.number(),
    currency: v.string(),
    notes: v.optional(v.string()),
    orderId: v.string(),
    serverSecret: v.string(),
    travelerDetails: v.optional(v.any()),
    travelers: v.number(),
    tripIdentifier: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    const identity = await getIdentityOrThrow(ctx);
    const authUserId = await ensureCanonicalIdentityLink(ctx, identity);
    ensureValidCheckoutArgs(args.travelers, args.currency);
    // One booking per provider order. A second booking would let two customers, or one customer
    // twice, be confirmed by a single payment, so a repeat is refused rather than merged.
    if (await findBookingByOrderId(ctx, args.orderId)) {
      throw new ConvexError("Payment order already has a booking");
    }

    const trip = await resolveTrip(ctx, args.tripIdentifier);
    if (!trip?.isActive) {
      throw new ConvexError("Trip not found or inactive");
    }
    if (trip.availableSeats < args.travelers) {
      throw new ConvexError(`Only ${trip.availableSeats} seats available`);
    }

    const pricePerPerson = args.currency === "INR" ? trip.priceInr : trip.priceUsd;
    const totalAmount = pricePerPerson * args.travelers;
    if (totalAmount !== args.amount) {
      // The price moved after the order was created; the order no longer matches the booking.
      throw new ConvexError("Checkout amount changed");
    }
    const timestamp = Date.now();

    const bookingId = await ctx.db.insert("bookings", {
      createdAt: timestamp,
      currency: args.currency,
      notes: args.notes ?? "",
      paymentProvider: "cashfree",
      ...orderIdFields(args.orderId),
      ...paymentIdFields(""),
      status: "pending",
      totalAmount,
      travelerDetails: args.travelerDetails ?? null,
      travelers: args.travelers,
      tripId: trip._id,
      updatedAt: timestamp,
      userId: authUserId,
    });
    await upsertBookingEntitlement(ctx, {
      authUserId,
      bookingId,
      source: "public_booking_owner",
    });

    return {
      booking: {
        id: bookingId,
        status: "pending" as const,
      },
      currency: args.currency,
      totalAmount,
      trip: toApiTrip(trip),
    };
  },
  returns: pendingBookingResultValidator,
});

export const getMyBookings = query({
  args: {},
  handler: async (ctx) => {
    const identity = await getIdentity(ctx);
    if (!identity) {
      return [];
    }

    const authorized = await loadAuthorizedBookings(ctx, identity);
    const rows = authorized.map(({ booking }) => booking);

    const trips = await Promise.all(rows.map((booking) => ctx.db.get("trips", booking.tripId)));
    return rows.flatMap((booking, index) => {
      const trip = trips[index];
      if (!trip) {
        return [];
      }
      return [
        {
          booking: toCustomerBooking(booking),
          trip: toApiTrip(trip),
        },
      ];
    });
  },
  returns: myBookingsResultValidator,
});

export const getMyJourneySummaries = query({
  args: { referenceNow: v.number() },
  handler: async (ctx, args) => {
    const identity = await getIdentity(ctx);
    const referenceNow = assertReferenceNow(args.referenceNow);
    if (!identity) {
      return { referenceNow, summaries: [] };
    }
    const authorized = await loadAuthorizedBookings(ctx, identity);
    const rows = authorized.map(({ booking }) => booking);
    const trips = await Promise.all(rows.map((booking) => ctx.db.get("trips", booking.tripId)));
    return {
      referenceNow,
      summaries: sortCustomerJourneySummaries(
        authorized.map(({ booking, entitlement }, index) =>
          projectCustomerJourneySummary(booking, trips[index] ?? null, referenceNow, entitlement)
        )
      ),
    };
  },
  returns: customerJourneySummariesResultValidator,
});

export const getMyJourneyDetail = query({
  // The id comes from the address, so it can be anything: what names no booking is not found.
  args: { bookingId: v.string(), referenceNow: v.number() },
  handler: async (ctx, args) => {
    const identity = await getIdentity(ctx);
    if (!identity) {
      return null;
    }
    const bookingId = ctx.db.normalizeId("bookings", args.bookingId);
    const booking = bookingId ? await ctx.db.get("bookings", bookingId) : null;
    if (!booking) {
      return null;
    }
    const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
    const entitlement = await findBookingEntitlement(ctx, identityIds, booking);
    if (!entitlement) {
      return null;
    }
    const [trip, invoice] = await Promise.all([
      ctx.db.get("trips", booking.tripId),
      entitlement.role === "purchaser" ? customerInvoiceSummary(ctx, booking) : undefined,
    ]);
    const detail = projectCustomerJourneyDetail(
      booking,
      trip,
      assertReferenceNow(args.referenceNow),
      entitlement
    );
    return { ...detail, invoice };
  },
  returns: customerJourneyDetailResultValidator,
});

/**
 * The booking behind a payment order, for the checkout page to ask about after paying. Null for
 * anyone but the signed-in purchaser, whether or not the order exists.
 */
export const getMyPaymentOrder = query({
  args: { orderId: v.string() },
  handler: async (ctx, args) => {
    const identity = await getIdentity(ctx);
    const booking = identity ? await findBookingByOrderId(ctx, args.orderId) : null;
    if (!(identity && booking)) {
      return null;
    }
    const identityIds = await authorizedCustomerIdentityIds(ctx, identity);
    const entitlement = await findBookingEntitlement(ctx, identityIds, booking);
    return entitlement?.role === "purchaser" ? toCustomerBooking(booking) : null;
  },
  returns: v.union(customerBookingOutputValidator, v.null()),
});

interface PaymentEventArgs {
  orderId?: string;
  paymentId?: string;
  providerEventId: string;
  reason: string;
}

interface ConfirmationArgs extends PaymentEventArgs {
  orderId: string;
  /** What the provider reports as paid, in minor units. */
  paidAmount: number;
  paidCurrency: string;
  paymentId: string;
  transition: "confirmed";
}

interface FailureArgs extends PaymentEventArgs {
  orderId: string;
  transition: "failed";
}

interface RefundArgs extends PaymentEventArgs {
  paymentId: string;
  /** The amount of this one refund, in minor units. */
  refundAmount: number;
  refundId: string;
  transition: "refunded";
}

type BookingTransitionArgs = ConfirmationArgs | FailureArgs | RefundArgs;

/**
 * A refund names its payment. The booking only knows the payment that confirmed it or the last
 * one it heard of, so ask the order first and the event log last.
 */
async function findRefundBooking(ctx: MutationCtx, args: RefundArgs) {
  const byOrder = args.orderId ? await findBookingByOrderId(ctx, args.orderId) : null;
  if (byOrder) {
    return byOrder;
  }
  const byPayment = await findBookingByPaymentId(ctx, args.paymentId);
  if (byPayment) {
    return byPayment;
  }
  const events = await paymentEventsFor(ctx, args.paymentId);
  const bookingId = events.find((event) => event.bookingId)?.bookingId;
  return bookingId ? await ctx.db.get("bookings", bookingId) : null;
}

/** Everything recorded for one payment, also what came before a booking was known for it. */
async function paymentEventsFor(ctx: MutationCtx, paymentId: string) {
  return await ctx.db
    .query("bookingPaymentEvents")
    .withIndex("by_paymentId", (q) => q.eq("paymentId", paymentId))
    .collect();
}

/**
 * Everything recorded on this booking's order, oldest first: a handful of provider callbacks. A
 * refund kept without a booking becomes this booking's once its payment turns up here.
 */
async function bookingEvents(ctx: MutationCtx, booking: Doc<"bookings">, paymentId?: string) {
  const unplaced = (paymentId ? await paymentEventsFor(ctx, paymentId) : []).filter(
    (event) => !event.bookingId
  );
  await Promise.all(
    unplaced.map((event) =>
      ctx.db.patch("bookingPaymentEvents", event._id, { bookingId: booking._id })
    )
  );
  return await ctx.db
    .query("bookingPaymentEvents")
    .withIndex("by_bookingId_createdAt", (q) => q.eq("bookingId", booking._id))
    .collect();
}

/** What an event row says about its money: a refund's own amount and id, or what was paid. */
function eventMoney(args: BookingTransitionArgs) {
  switch (args.transition) {
    case "confirmed":
      return { paidAmount: args.paidAmount, paidCurrency: args.paidCurrency };
    case "refunded":
      return { refundAmount: args.refundAmount, refundId: args.refundId };
    default:
      return {};
  }
}

async function findPaymentEvent(ctx: MutationCtx, providerEventId: string) {
  return await ctx.db
    .query("bookingPaymentEvents")
    .withIndex("by_providerEventId", (q) => q.eq("providerEventId", providerEventId))
    .unique();
}

/**
 * A refund whose order and payment are both unknown. Kept by payment all the same, so that a
 * capture arriving later cannot confirm a booking with money that has gone back.
 */
async function recordRefundWithoutBooking(ctx: MutationCtx, args: RefundArgs) {
  await ctx.db.insert("bookingPaymentEvents", {
    ...eventMoney(args),
    createdAt: Date.now(),
    outcome: "booking_not_found",
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason: args.reason,
    transition: "refunded",
  });
}

type EventOutcome =
  | "accepted"
  | "amount_mismatch"
  | "ignored"
  | "recorded"
  | "refunded_before_capture"
  | PaymentHoldReason;

/** What a capture is answered: a confirmed booking is good news whatever became of this payment. */
function captureResult(booking: Doc<"bookings">, outcome: string) {
  const confirmed = booking.status === "confirmed";
  return {
    alreadyConfirmed: confirmed && outcome !== "accepted",
    booking: toApiBooking(booking),
    id: booking._id,
    ignored: !confirmed,
    paymentHold: paymentHoldReason(outcome),
    paymentMismatch: outcome === "amount_mismatch",
    paymentRefunded: outcome === "refunded_before_capture" || booking.status === "refunded",
    status: booking.status,
    success: confirmed,
  };
}

/**
 * A stored capture says what the payment was when it arrived. A replay answers for the money as
 * it stands now: the payment behind a paid booking reports the booking as it stands, and a payment
 * refunded in full reports refunded. Any other stored outcome stays, so an open hold still holds.
 */
async function replayOutcome(
  ctx: MutationCtx,
  booking: Doc<"bookings">,
  event: Doc<"bookingPaymentEvents">
) {
  if (event.paymentId === undefined) {
    return event.outcome;
  }
  if (isPaidBooking(booking) && bookingPaymentId(booking) === event.paymentId) {
    return "ignored";
  }
  const own = await paymentEventsFor(ctx, event.paymentId);
  const { refundAmount } = refundsIn(own);
  const paidAmount = event.paidAmount ?? booking.totalAmount;
  return refundAmount > 0 && refundAmount >= paidAmount ? "refunded_before_capture" : event.outcome;
}

async function duplicateTransitionResult(
  ctx: MutationCtx,
  booking: Doc<"bookings">,
  event: Doc<"bookingPaymentEvents">
) {
  if (event.transition !== "confirmed") {
    return { duplicateEvent: true, id: booking._id, status: booking.status };
  }
  const outcome =
    event.outcome === "amount_mismatch" ? event.outcome : await replayOutcome(ctx, booking, event);
  return {
    ...captureResult(booking, outcome),
    alreadyConfirmed: booking.status === "confirmed",
    duplicateEvent: true,
  };
}

/**
 * Takes the booking's seats, or says why it cannot have them. It takes them once in its life: a
 * refund leaves them taken, and staff put them back on sale by hand.
 */
async function takeSeats(ctx: MutationCtx, booking: Doc<"bookings">, timestamp: number) {
  const trip = await ctx.db.get("trips", booking.tripId);
  if (!trip) {
    return "trip_missing" as const;
  }
  if (booking.inventoryDebitedAt === undefined) {
    if (trip.availableSeats < booking.travelers) {
      return "seats_unavailable" as const;
    }
    await ctx.db.patch("trips", trip._id, {
      availableSeats: trip.availableSeats - booking.travelers,
      updatedAt: timestamp,
    });
  }
  return "accepted" as const;
}

/** What one captured payment means for the booking. Only "accepted" confirms it and takes seats. */
async function captureOutcome(
  ctx: MutationCtx,
  args: ConfirmationArgs,
  booking: Doc<"bookings">,
  events: Doc<"bookingPaymentEvents">[],
  timestamp: number
): Promise<EventOutcome> {
  if (isPaidBooking(booking) && bookingPaymentId(booking) === args.paymentId) {
    return "ignored";
  }
  const own = events.filter((event) => event.paymentId === args.paymentId);
  const { refundAmount } = refundsIn(own);
  if (refundAmount > 0 && refundAmount >= args.paidAmount) {
    return "refunded_before_capture";
  }
  if (!paysInFull(booking, args)) {
    return "amount_mismatch";
  }
  if (booking.status === "confirmed") {
    return "second_payment";
  }
  // Older refunds can lack their amount: nobody can say how much of this payment is left.
  if (own.some((event) => event.transition === "refunded" && event.refundAmount === undefined)) {
    return "partly_refunded";
  }
  // Checkout and webhook both report a payment. Once it is with staff it stays there, even if a
  // seat has come free since: they may already be refunding it.
  const held = own.map((event) => paymentHoldReason(event.outcome)).find(Boolean);
  return held ?? (await takeSeats(ctx, booking, timestamp));
}

/** The case a capture opens when it does not get the booking, as staff see it there. */
function caseToAdd(
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  outcome: EventOutcome | undefined,
  timestamp: number
): PaymentCase | undefined {
  const reason = outcome === "amount_mismatch" ? outcome : outcome && paymentHoldReason(outcome);
  if (!(reason && args.transition === "confirmed")) {
    return;
  }
  return {
    detectedAt: timestamp,
    expectedAmount: booking.totalAmount,
    expectedCurrency: booking.currency,
    paidAmount: args.paidAmount,
    paidCurrency: args.paidCurrency,
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason,
    refundedAmount: 0,
  };
}

/** Whether the stored booking already says all of this, so a repeat leaves it untouched. */
function alreadyHolds(stored: Doc<"bookings">, patch: Partial<Doc<"bookings">>) {
  // A payment id that is only missing under its new name is no news: the backfill adds it.
  const known = { ...stored, ...paymentIdFields(bookingPaymentId(stored)) };
  return JSON.stringify({ ...known, ...patch }) === JSON.stringify(known);
}

/** What follows once, from the event that changes a booking's status. */
async function followStatusChange(
  ctx: MutationCtx,
  bookingId: Id<"bookings">,
  settled: Doc<"bookings">
) {
  // Only a booking that became confirmed or refunded sends the customer anything.
  if (isPaidBooking(settled)) {
    await scheduleBookingPaymentFollowUp(ctx, bookingId, settled.status);
  }
  await ctx.scheduler.runAfter(0, internal.sacredBharatTripStamps.syncTripStamps, { bookingId });
}

/**
 * Applies one new event: records it, then sets the booking to what all its events together say
 * (settleBooking). No event decides on its own, so the order they arrive in does not matter.
 */
async function applyNewEvent(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  stored: Doc<"bookings">
) {
  const timestamp = Date.now();
  // Bookings imported from the old site carry no payment id; the first payment or refund heard of
  // on their order is taken as theirs.
  const booking =
    isPaidBooking(stored) && bookingPaymentId(stored) === "" && args.transition !== "failed"
      ? { ...stored, ...paymentIdFields(args.paymentId) }
      : stored;
  const events = await bookingEvents(ctx, booking, args.paymentId);
  const capture =
    args.transition === "confirmed"
      ? await captureOutcome(ctx, args, booking, events, timestamp)
      : undefined;
  const confirmation =
    capture === "accepted" && args.paymentId
      ? {
          confirmedAt: timestamp,
          ...paymentIdFields(args.paymentId),
          status: "confirmed" as const,
          ...(booking.inventoryDebitedAt === undefined && {
            inventoryDebitedAt: timestamp,
            inventoryDebitedEventId: args.providerEventId,
          }),
        }
      : {};
  const settlement = settleBooking(
    { ...booking, ...confirmation },
    [...events, { ...args, ...eventMoney(args) }],
    caseToAdd(args, booking, capture, timestamp)
  );
  const refundedNow = settlement.status === "refunded" && stored.status !== "refunded";
  const keptRefundedAt = settlement.status === "refunded" ? stored.refundedAt : undefined;
  const patch = {
    ...confirmation,
    ...settlement,
    // Moved into the list by paymentCasesOf.
    paymentMismatch: undefined,
    refundedAt: refundedNow ? timestamp : keptRefundedAt,
    // Bookings confirmed on the old site have their seats without this mark. Once refunded they
    // would read as never having had any, and a further payment would take them again.
    ...(refundedNow &&
      stored.status === "confirmed" && {
        inventoryDebitedAt: stored.inventoryDebitedAt ?? stored.confirmedAt ?? stored.createdAt,
      }),
  };
  if (!alreadyHolds(stored, patch)) {
    await ctx.db.patch("bookings", booking._id, { ...patch, updatedAt: timestamp });
  }
  const settled = { ...booking, ...patch };
  const changed = settled.status !== stored.status || settled.refundAmount !== stored.refundAmount;
  const unchangedOutcome = args.transition === "refunded" ? "recorded" : "ignored";
  const outcome = capture ?? (changed ? "accepted" : unchangedOutcome);
  await ctx.db.insert("bookingPaymentEvents", {
    ...eventMoney(args),
    bookingId: booking._id,
    createdAt: timestamp,
    outcome,
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason: args.reason,
    statusAfter: settled.status,
    statusBefore: stored.status,
    transition: args.transition,
  });
  if (settled.status !== stored.status) {
    await followStatusChange(ctx, booking._id, settled);
  }
  if (capture) {
    return captureResult(settled, capture);
  }
  const result = { id: booking._id, status: settled.status };
  return changed ? result : { ...result, ignored: true };
}

const BOOKING_NOT_FOUND = {
  message: "Booking not found for this payment event",
  success: false,
} as const;

async function applyBookingPaymentTransition(ctx: MutationCtx, args: BookingTransitionArgs) {
  const existingEvent = await findPaymentEvent(ctx, args.providerEventId);
  if (existingEvent) {
    if (existingEvent.transition !== args.transition) {
      throw new ConvexError("Provider event identity was already used for another transition");
    }
    const existingBooking = existingEvent.bookingId
      ? await ctx.db.get("bookings", existingEvent.bookingId)
      : null;
    // Without a booking a repeat gives the first answer again: the webhook passes such a refund on
    // to the payment links, and must do so again if that step failed the first time.
    return existingBooking
      ? await duplicateTransitionResult(ctx, existingBooking, existingEvent)
      : { ...BOOKING_NOT_FOUND, duplicateEvent: true };
  }

  const booking =
    args.transition === "refunded"
      ? await findRefundBooking(ctx, args)
      : await findBookingByOrderId(ctx, args.orderId);
  if (!booking) {
    if (args.transition === "refunded") {
      await recordRefundWithoutBooking(ctx, args);
    }
    if (args.transition === "confirmed" && isBookingOrderId(args.orderId)) {
      await scheduleUnbookedPayment(ctx, args);
    }
    return BOOKING_NOT_FOUND;
  }
  return await applyNewEvent(ctx, args, booking);
}

export const confirmBookingByOrderIdHandler = async (
  ctx: MutationCtx,
  args: Omit<ConfirmationArgs, "transition">
) => await applyBookingPaymentTransition(ctx, { ...args, transition: "confirmed" });

export const confirmBookingByOrderId = mutation({
  args: {
    orderId: v.string(),
    // From the verified provider payment, never from the browser.
    paidAmount: v.number(),
    paidCurrency: v.string(),
    paymentId: v.string(),
    providerEventId: v.string(),
    reason: v.string(),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    return await confirmBookingByOrderIdHandler(ctx, args);
  },
  returns: bookingTransitionResultValidator,
});

export const markPaymentFailedByOrderIdHandler = async (
  ctx: MutationCtx,
  args: Omit<FailureArgs, "transition">
) => await applyBookingPaymentTransition(ctx, { ...args, transition: "failed" });

export const markPaymentFailedByOrderId = mutation({
  args: {
    orderId: v.string(),
    paymentId: v.optional(v.string()),
    providerEventId: v.string(),
    reason: v.string(),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    return await markPaymentFailedByOrderIdHandler(ctx, args);
  },
  returns: bookingTransitionResultValidator,
});

export const markRefundedByPaymentId = mutation({
  args: {
    // The order the refunded payment belongs to: before a capture it is the only way to the booking.
    orderId: v.optional(v.string()),
    paymentId: v.string(),
    reason: v.string(),
    // The amount of this one refund, in minor units, never a running total.
    refundAmount: v.number(),
    refundId: v.string(),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    if (!(Number.isSafeInteger(args.refundAmount) && args.refundAmount > 0)) {
      throw new ConvexError("A refund needs its amount");
    }
    return await applyBookingPaymentTransition(ctx, {
      ...args,
      // Cashfree reports one refund through more than one event type. The refund is the identity.
      providerEventId: `cashfree:refund:${args.refundId}`,
      transition: "refunded",
    });
  },
  returns: bookingTransitionResultValidator,
});
