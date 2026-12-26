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
  customerBookingOutputValidator,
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
    if (await getBookingByOrderId(ctx, args.orderId)) {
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
      razorpayOrderId: args.orderId,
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

/**
 * The booking behind a payment order, for the checkout page to ask about after paying. Null for
 * anyone but the signed-in purchaser, whether or not the order exists.
 */
export const getMyPaymentOrder = query({
  args: { orderId: v.string() },
  handler: async (ctx, args) => {
    const identity = await getIdentity(ctx);
    const booking = identity ? await getBookingByOrderId(ctx, args.orderId) : null;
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
  const byOrder = args.orderId ? await getBookingByOrderId(ctx, args.orderId) : null;
  if (byOrder) {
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
    ...eventMoney(args),
    bookingId: booking._id,
    createdAt: Date.now(),
    outcome,
    paymentId: args.paymentId,
    providerEventId: args.providerEventId,
    reason: args.reason,
    statusAfter,
    statusBefore,
    transition: args.transition,
  });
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

async function applyFailedTransition(
  ctx: MutationCtx,
  args: FailureArgs,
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
function paidThisBooking(booking: Doc<"bookings">, paymentId: string) {
  return booking.razorpayPaymentId === "" || booking.razorpayPaymentId === paymentId;
}

/**
 * A refund of a payment that did not confirm this booking: its capture has not been accepted (it
 * may still arrive), or another payment on the order paid. The booking does not change, but the
 * refund is remembered by payment, so a later capture of the same payment cannot confirm.
 */
async function recordRefundOfOtherPayment(
  ctx: MutationCtx,
  args: RefundArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  await recordPaymentEvent(ctx, args, booking, booking.status, booking.status, "recorded");
  const cases = paymentCasesOf(booking);
  if (cases.some((entry) => entry.paymentId === args.paymentId)) {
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

/**
 * A refund of the payment that confirmed this booking. The booking shows the total refunded so far
 * and turns refunded only when that total covers what was paid; until then it stays confirmed,
 * because the customer is still travelling. The total is read from the event log, one row per
 * refund, so neither the order nor a repeat of the events changes it.
 */
async function applyRefundedTransition(
  ctx: MutationCtx,
  args: RefundArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  const settled = booking.status === "confirmed" || booking.status === "refunded";
  if (!(settled && paidThisBooking(booking, args.paymentId))) {
    return await recordRefundOfOtherPayment(ctx, args, booking, timestamp);
  }
  const wasRefunded = booking.status === "refunded";
  const events = await paymentEventsFor(ctx, args.paymentId);
  const refundAmount = refundedTotal(events) + args.refundAmount;
  // A confirmed booking's payment was exactly its total, so that is what a full refund reaches.
  const status =
    wasRefunded || refundAmount >= booking.totalAmount
      ? ("refunded" as const)
      : ("confirmed" as const);
  const refundIds = new Set([...events.flatMap((event) => event.refundId ?? []), args.refundId]);
  await ctx.db.patch("bookings", booking._id, {
    razorpayPaymentId: args.paymentId,
    refundAmount,
    refundedAt: status === "refunded" ? (booking.refundedAt ?? timestamp) : undefined,
    refundReference: [...refundIds].sort((left, right) => left.localeCompare(right)).join(", "),
    status,
    updatedAt: timestamp,
  });
  await recordPaymentEvent(
    ctx,
    args,
    booking,
    booking.status,
    status,
    wasRefunded ? "ignored" : "accepted"
  );
  if (status === "refunded" && !wasRefunded) {
    // Only the refund that completes the money back reaches this line, so the refund email is
    // scheduled once, with the whole amount.
    await scheduleBookingPaymentFollowUp(ctx, booking._id, "refunded");
  }
  return wasRefunded ? { id: booking._id, ignored: true, status } : { id: booking._id, status };
}

function paidAmountMatches(booking: Doc<"bookings">, args: ConfirmationArgs) {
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
  args: ConfirmationArgs,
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
  args: ConfirmationArgs,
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
  args: ConfirmationArgs,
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
  args: ConfirmationArgs,
  booking: Doc<"bookings">,
  timestamp: number
) {
  const settled = booking.status === "confirmed" || booking.status === "refunded";
  if (settled && paidThisBooking(booking, args.paymentId)) {
    if (booking.razorpayPaymentId === "") {
      await ctx.db.patch("bookings", booking._id, { razorpayPaymentId: args.paymentId });
    }
    await ignorePaymentTransition(ctx, args, booking);
    return unconfirmedCapture(booking);
  }

  const events = await paymentEventsFor(ctx, args.paymentId);
  const refundedAmount = refundedTotal(events);
  if (refundedAmount > 0 && refundedAmount >= args.paidAmount) {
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
      razorpayPaymentId: args.paymentId,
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
      ? duplicateTransitionResult(existingBooking, existingEvent)
      : { ...BOOKING_NOT_FOUND, duplicateEvent: true };
  }

  const booking =
    args.transition === "refunded"
      ? await findRefundBooking(ctx, args)
      : await getBookingByOrderId(ctx, args.orderId);
  if (!booking) {
    if (args.transition === "refunded") {
      await recordRefundWithoutBooking(ctx, args);
    }
    return BOOKING_NOT_FOUND;
  }
  const timestamp = Date.now();

  switch (args.transition) {
    case "failed":
      return await applyFailedTransition(ctx, args, booking, timestamp);
    case "refunded":
      return await applyRefundedTransition(ctx, args, booking, timestamp);
    default:
      return await applyConfirmedTransition(ctx, args, booking, timestamp);
  }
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
