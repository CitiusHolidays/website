import type { UserIdentity } from "convex/server";
import { ConvexError, v } from "convex/values";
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
  type PaymentCase,
  type PaymentHoldReason,
  paymentCasesOf,
  paymentHoldReason,
  withPaymentCase,
} from "./lib/bookingPaymentHold";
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
  customerJourneyDetailResultValidator,
  customerJourneySummariesResultValidator,
  myBookingsResultValidator,
  pendingBookingResultValidator,
} from "./publicReturnContracts";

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
  razorpayOrderId: booking.razorpayOrderId,
  razorpayPaymentId: booking.razorpayPaymentId,
  razorpaySignature: booking.razorpaySignature ?? null,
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

const getBookingByOrderId = async (ctx: QueryCtx | MutationCtx, orderId: string) => {
  const rows = await ctx.db
    .query("bookings")
    .withIndex("by_razorpayOrderId", (q) => q.eq("razorpayOrderId", orderId))
    .take(1);
  return rows[0] ?? null;
};

const getBookingByPaymentId = async (ctx: QueryCtx | MutationCtx, paymentId: string) => {
  const rows = await ctx.db
    .query("bookings")
    .withIndex("by_razorpayPaymentId", (q) => q.eq("razorpayPaymentId", paymentId))
    .take(1);
  return rows[0] ?? null;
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
 * the signed-in customer, right after it created the Razorpay order for `amount`. A browser
 * cannot call it directly, so it cannot attach a booking to an order it chose.
 */
export const createPendingBooking = mutation({
  args: {
    // The Razorpay order amount in minor units. The booking must owe exactly this.
    amount: v.number(),
    currency: v.string(),
    notes: v.optional(v.string()),
    razorpayOrderId: v.string(),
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
    if (await getBookingByOrderId(ctx, args.razorpayOrderId)) {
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
      razorpayOrderId: args.razorpayOrderId,
      razorpayPaymentId: "",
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
  args: { bookingId: v.id("bookings"), referenceNow: v.number() },
  handler: async (ctx, args) => {
    const identity = await getIdentity(ctx);
    if (!identity) {
      return null;
    }
    const booking = await ctx.db.get("bookings", args.bookingId);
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

type BookingTransition = "authorized" | "confirmed" | "failed" | "refunded";

interface BookingTransitionArgs {
  orderId?: string;
  /** What the provider reports as paid, in minor units. Required to confirm. */
  paidAmount?: number;
  paidCurrency?: string;
  paymentId?: string;
  providerEventId: string;
  reason: string;
  refundAmount?: number;
  refundId?: string;
  signature?: string;
  transition: BookingTransition;
}

async function resolveTransitionBooking(ctx: MutationCtx, args: BookingTransitionArgs) {
  if (args.transition === "refunded") {
    return await findRefundBooking(ctx, args);
  }
  if (args.orderId) {
    return await getBookingByOrderId(ctx, args.orderId);
  }
  throw new ConvexError("A payment order identity is required");
}

/**
 * A refund names its payment. The booking only knows the payment that confirmed it or the last
 * one it heard of, so ask the order first and the event log last.
 */
async function findRefundBooking(ctx: MutationCtx, args: BookingTransitionArgs) {
  const byOrder = args.orderId ? await getBookingByOrderId(ctx, args.orderId) : null;
  if (byOrder || !args.paymentId) {
    return byOrder;
  }
  const byPayment = await getBookingByPaymentId(ctx, args.paymentId);
  if (byPayment) {
    return byPayment;
  }
  const events = await paymentEventsFor(ctx, args.paymentId);
  const bookingId = events.find((event) => event.bookingId)?.bookingId;
  return bookingId ? await ctx.db.get("bookings", bookingId) : null;
}

/** Everything recorded for one payment: a handful of provider callbacks and its refunds. */
async function paymentEventsFor(ctx: MutationCtx, paymentId: string) {
  return await ctx.db
    .query("bookingPaymentEvents")
    .withIndex("by_paymentId", (q) => q.eq("paymentId", paymentId))
    .collect();
}

function refundedTotal(events: Doc<"bookingPaymentEvents">[]) {
  return events.reduce((total, event) => total + (event.refundAmount ?? 0), 0);
}

function validRefundAmount(args: BookingTransitionArgs) {
  return args.refundAmount !== undefined && Number.isSafeInteger(args.refundAmount)
    ? args.refundAmount
    : undefined;
}

async function findPaymentEvent(ctx: MutationCtx, providerEventId: string) {
  return await ctx.db
    .query("bookingPaymentEvents")
    .withIndex("by_providerEventId", (q) => q.eq("providerEventId", providerEventId))
    .unique();
}

async function recordPaymentEvent(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  statusBefore: Doc<"bookings">["status"],
  statusAfter: Doc<"bookings">["status"],
  outcome:
    | "accepted"
    | "amount_mismatch"
    | "ignored"
    | "recorded"
    | "refunded_before_capture"
    | PaymentHoldReason
) {
  await ctx.db.insert("bookingPaymentEvents", {
    bookingId: booking._id,
    createdAt: Date.now(),
    outcome,
    paidAmount: args.paidAmount,
    paidCurrency: args.paidCurrency,
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason: args.reason,
    refundAmount: validRefundAmount(args),
    statusAfter,
    statusBefore,
    transition: args.transition,
  });
}

/**
 * A refund whose order and payment are both unknown. Kept by payment all the same, so that a
 * capture arriving later cannot confirm a booking with money that has gone back.
 */
async function recordRefundWithoutBooking(ctx: MutationCtx, args: BookingTransitionArgs) {
  await ctx.db.insert("bookingPaymentEvents", {
    createdAt: Date.now(),
    outcome: "booking_not_found",
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason: args.reason,
    refundAmount: validRefundAmount(args),
    transition: "refunded",
  });
}

function duplicateTransitionResult(booking: Doc<"bookings">, event: Doc<"bookingPaymentEvents">) {
  if (event.transition === "confirmed") {
    return {
      alreadyConfirmed: booking.status === "confirmed",
      booking: toApiBooking(booking),
      duplicateEvent: true,
      ignored: booking.status !== "confirmed",
      paymentHold: paymentHoldReason(event.outcome),
      // A replayed mismatched payment still reports the mismatch, not a missing booking.
      paymentMismatch: event.outcome === "amount_mismatch",
      paymentRefunded: event.outcome === "refunded_before_capture",
      status: booking.status,
      success: booking.status === "confirmed",
    };
  }
  return {
    duplicateEvent: true,
    id: booking._id,
    status: booking.status,
  };
}

async function ignorePaymentTransition(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">
) {
  await recordPaymentEvent(ctx, args, booking, booking.status, booking.status, "ignored");
  return { id: booking._id, ignored: true, status: booking.status };
}

async function applyAuthorizedTransition(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  if (booking.status === "confirmed" || booking.status === "refunded") {
    return await ignorePaymentTransition(ctx, args, booking);
  }
  await ctx.db.patch("bookings", booking._id, {
    razorpayPaymentId: args.paymentId ?? booking.razorpayPaymentId,
    updatedAt: timestamp,
  });
  await recordPaymentEvent(ctx, args, booking, booking.status, booking.status, "accepted");
  return { id: booking._id, status: booking.status };
}

async function applyFailedTransition(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  if (booking.status !== "pending") {
    return await ignorePaymentTransition(ctx, args, booking);
  }
  await ctx.db.patch("bookings", booking._id, {
    razorpayPaymentId: args.paymentId ?? booking.razorpayPaymentId,
    status: "failed",
    updatedAt: timestamp,
  });
  await recordPaymentEvent(ctx, args, booking, booking.status, "failed", "accepted");
  return { id: booking._id, status: "failed" as const };
}

/**
 * Whether this is the payment behind a confirmed or refunded booking. Bookings imported from the
 * old site carry no payment id; the first payment heard of on their order is taken as theirs.
 */
function paidThisBooking(booking: Doc<"bookings">, args: BookingTransitionArgs) {
  return booking.razorpayPaymentId === "" || booking.razorpayPaymentId === args.paymentId;
}

/**
 * A refund of a payment that did not confirm this booking: its capture has not been accepted (it
 * may still arrive), or another payment on the order paid. The booking does not change, but the
 * refund is remembered by payment, so a later capture of the same payment cannot confirm.
 */
async function recordRefundOfOtherPayment(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  await recordPaymentEvent(ctx, args, booking, booking.status, booking.status, "recorded");
  const cases = paymentCasesOf(booking);
  if (args.paymentId && cases.some((entry) => entry.paymentId === args.paymentId)) {
    const refundedAmount = refundedTotal(await paymentEventsFor(ctx, args.paymentId));
    await savePaymentCases(
      ctx,
      booking,
      cases.map((entry) =>
        entry.paymentId === args.paymentId ? { ...entry, refundedAmount } : entry
      ),
      timestamp
    );
  }
  return { id: booking._id, ignored: true, status: booking.status };
}

async function applyRefundedTransition(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  const refundsBooking = paidThisBooking(booking, args);
  if (booking.status === "refunded" && refundsBooking) {
    return await ignorePaymentTransition(ctx, args, booking);
  }
  if (booking.status !== "confirmed" || !refundsBooking) {
    return await recordRefundOfOtherPayment(ctx, args, booking, timestamp);
  }
  await ctx.db.patch("bookings", booking._id, {
    razorpayPaymentId: args.paymentId ?? booking.razorpayPaymentId,
    refundAmount: validRefundAmount(args),
    refundedAt: timestamp,
    refundReference: args.refundId,
    status: "refunded",
    updatedAt: timestamp,
  });
  await recordPaymentEvent(ctx, args, booking, booking.status, "refunded", "accepted");
  // Only the accepted confirmed -> refunded transition reaches this line, so the
  // refund email is scheduled once however often the provider repeats the event.
  await scheduleBookingPaymentFollowUp(ctx, booking._id, "refunded");
  return { id: booking._id, status: "refunded" as const };
}

function paidAmountMatches(booking: Doc<"bookings">, args: BookingTransitionArgs) {
  return args.paidAmount === booking.totalAmount && args.paidCurrency === booking.currency;
}

async function savePaymentCases(
  ctx: MutationCtx,
  booking: Doc<"bookings">,
  paymentCases: PaymentCase[],
  timestamp: number
) {
  await ctx.db.patch("bookings", booking._id, {
    paymentCases,
    // Moved into the list by paymentCasesOf.
    paymentMismatch: undefined,
    updatedAt: timestamp,
  });
}

/** Records one payment that gets no booking: on the booking once, in the event log every time. */
async function recordPaymentCase(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number,
  { reason, refundedAmount }: Pick<PaymentCase, "reason" | "refundedAmount">
) {
  const added: PaymentCase = {
    detectedAt: timestamp,
    expectedAmount: booking.totalAmount,
    expectedCurrency: booking.currency,
    paidAmount: args.paidAmount,
    paidCurrency: args.paidCurrency,
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason,
    refundedAmount,
  };
  await savePaymentCases(ctx, booking, withPaymentCase(paymentCasesOf(booking), added), timestamp);
  await recordPaymentEvent(ctx, args, booking, booking.status, booking.status, reason);
}

/**
 * A captured payment that does not cover what the booking owes (or is in another currency)
 * never confirms it: no seats, no invoice, no confirmation email. The booking keeps its status
 * and carries the mismatch, and the event log keeps every attempt, so staff can reconcile it.
 */
async function recordPaymentMismatch(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number,
  refundedAmount: number
) {
  await recordPaymentCase(ctx, args, booking, timestamp, {
    reason: "amount_mismatch",
    refundedAmount,
  });
  return {
    id: booking._id,
    ignored: true,
    paymentMismatch: true,
    status: booking.status,
    success: false,
  };
}

/**
 * A captured payment of the right amount that cannot be given a booking. Throwing here would undo
 * the write and leave no trace of the money, so the case is recorded and the call succeeds.
 */
async function holdPayment(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number,
  hold: { reason: PaymentHoldReason; refundedAmount: number }
) {
  await recordPaymentCase(ctx, args, booking, timestamp, hold);
  return { ...unconfirmedCapture(booking), paymentHold: hold.reason };
}

/** What a capture that changes nothing answers: a confirmed booking stays good news. */
function unconfirmedCapture(booking: Doc<"bookings">) {
  return booking.status === "confirmed"
    ? { alreadyConfirmed: true, booking: toApiBooking(booking), success: true }
    : { id: booking._id, ignored: true, status: booking.status, success: false };
}

/** Why this payment may not confirm the booking, from the booking and the payment's own past. */
function holdReasonBeforeSeats(
  booking: Doc<"bookings">,
  events: Doc<"bookingPaymentEvents">[]
): PaymentHoldReason | undefined {
  if (booking.status === "confirmed") {
    return "second_payment";
  }
  if (booking.status === "refunded") {
    return "booking_refunded";
  }
  if (events.some((event) => event.transition === "refunded")) {
    return "partly_refunded";
  }
  // Checkout and webhook both report a payment. Once it is with staff it stays there, even if a
  // seat has come free since: they may already be refunding it.
  return events.map((event) => paymentHoldReason(event.outcome)).find(Boolean);
}

async function applyConfirmedTransition(
  ctx: MutationCtx,
  args: BookingTransitionArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  const settled = booking.status === "confirmed" || booking.status === "refunded";
  if (settled && paidThisBooking(booking, args)) {
    if (args.paymentId && booking.razorpayPaymentId === "") {
      await ctx.db.patch("bookings", booking._id, { razorpayPaymentId: args.paymentId });
    }
    await ignorePaymentTransition(ctx, args, booking);
    return unconfirmedCapture(booking);
  }

  const events = args.paymentId ? await paymentEventsFor(ctx, args.paymentId) : [];
  const refundedAmount = refundedTotal(events);
  if (refundedAmount > 0 && refundedAmount >= (args.paidAmount ?? Number.POSITIVE_INFINITY)) {
    await recordPaymentEvent(
      ctx,
      args,
      booking,
      booking.status,
      booking.status,
      "refunded_before_capture"
    );
    return { ...unconfirmedCapture(booking), paymentRefunded: true };
  }
  const reason = holdReasonBeforeSeats(booking, events);
  if (reason) {
    return await holdPayment(ctx, args, booking, timestamp, { reason, refundedAmount });
  }
  if (!paidAmountMatches(booking, args)) {
    return await recordPaymentMismatch(ctx, args, booking, timestamp, refundedAmount);
  }

  const trip = await ctx.db.get("trips", booking.tripId);
  if (!trip || trip.availableSeats < booking.travelers) {
    return await holdPayment(ctx, args, booking, timestamp, {
      reason: trip ? "seats_unavailable" : "trip_missing",
      refundedAmount,
    });
  }

  await Promise.all([
    ctx.db.patch("bookings", booking._id, {
      confirmedAt: timestamp,
      inventoryDebitedAt: timestamp,
      inventoryDebitedEventId: args.providerEventId,
      razorpayPaymentId: args.paymentId ?? booking.razorpayPaymentId,
      razorpaySignature: args.signature,
      status: "confirmed",
      updatedAt: timestamp,
    }),
    ctx.db.patch("trips", trip._id, {
      availableSeats: trip.availableSeats - booking.travelers,
      updatedAt: timestamp,
    }),
  ]);
  await recordPaymentEvent(ctx, args, booking, booking.status, "confirmed", "accepted");
  const updated = await ctx.db.get("bookings", booking._id);
  // Only the first accepted confirmation schedules the tax invoice and the
  // confirmation email. Every later confirmation path (checkout verification,
  // webhook capture, replays) takes the already-confirmed branch above.
  await scheduleBookingPaymentFollowUp(ctx, booking._id, "confirmed");
  return {
    alreadyConfirmed: false,
    booking: updated ? toApiBooking(updated) : null,
    success: true,
  };
}

export async function applyBookingPaymentTransition(ctx: MutationCtx, args: BookingTransitionArgs) {
  const existingEvent = await findPaymentEvent(ctx, args.providerEventId);
  if (existingEvent) {
    if (existingEvent.transition !== args.transition) {
      throw new ConvexError("Provider event identity was already used for another transition");
    }
    const existingBooking = existingEvent.bookingId
      ? await ctx.db.get("bookings", existingEvent.bookingId)
      : null;
    return existingBooking
      ? duplicateTransitionResult(existingBooking, existingEvent)
      : { duplicateEvent: true, status: existingEvent.statusAfter };
  }

  const booking = await resolveTransitionBooking(ctx, args);
  if (!booking) {
    if (args.transition === "refunded") {
      await recordRefundWithoutBooking(ctx, args);
    }
    return { message: "Booking not found for this payment event", success: false };
  }
  const timestamp = Date.now();

  switch (args.transition) {
    case "authorized":
      return await applyAuthorizedTransition(ctx, args, booking, timestamp);
    case "failed":
      return await applyFailedTransition(ctx, args, booking, timestamp);
    case "refunded":
      return await applyRefundedTransition(ctx, args, booking, timestamp);
    case "confirmed":
      return await applyConfirmedTransition(ctx, args, booking, timestamp);
    default:
      throw new ConvexError("Unsupported booking transition");
  }
}

export const confirmBookingByOrderIdHandler = async (
  ctx: MutationCtx,
  args: Omit<BookingTransitionArgs, "paidAmount" | "paidCurrency" | "transition"> & {
    paidAmount: number;
    paidCurrency: string;
  }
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
    signature: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    return await confirmBookingByOrderIdHandler(ctx, args);
  },
  returns: bookingTransitionResultValidator,
});

export const recordPaymentAuthorized = mutation({
  args: {
    orderId: v.string(),
    paymentId: v.string(),
    providerEventId: v.string(),
    reason: v.string(),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    return await applyBookingPaymentTransition(ctx, {
      ...args,
      transition: "authorized",
    });
  },
  returns: bookingTransitionResultValidator,
});

export const markPaymentFailedByOrderIdHandler = async (
  ctx: MutationCtx,
  args: Omit<BookingTransitionArgs, "transition">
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
    providerEventId: v.string(),
    reason: v.string(),
    refundAmount: v.optional(v.number()),
    refundId: v.optional(v.string()),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    assertPaymentMutationSecret(args.serverSecret);
    return await applyBookingPaymentTransition(ctx, {
      ...args,
      transition: "refunded",
    });
  },
  returns: bookingTransitionResultValidator,
});
