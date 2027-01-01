import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { fieldPassportVariantValidator } from "./crm/fieldPassportOpenPolicy";
import { leaveTypeValidator } from "./crm/leavePolicy";
import { changeMarkValidator } from "./crm/lib/changeMarks";
import {
  passportCheckDecisionValidator,
  passportCheckStatusValidator,
  passportCorrectionReasonValidator,
} from "./crm/lib/passportCheckRules";
import { otherCurrencyValidator, paymentLinkStatusValidator } from "./crm/lib/paymentLinkMoney";
import { staffRoleValidator } from "./crm/lib/rolePolicy";
import { tripCountFields, tripCountKeyValidator } from "./crm/lib/travellerCounting";
import { officeCheckInTables } from "./crm/officeCheckInValidators";
import {
  passportDetailWarningValidator,
  passportNameScanTables,
} from "./crm/passportNameScanValidators";
import {
  contractingStatusValidator,
  inboundSourceValidator,
  leadStageStorageValidator,
  lostReasonValidator,
  querySourceValidator,
  queryTypeValidator,
  salesStatusValidator,
  ticketingScopeValidator,
  travelTypeValidator,
} from "./crm/queryValidators";
import { roomChangeValidator, roomPlacedByValidator } from "./crm/roomPlaceValidators";
import { travellerNotRecordedFieldValidator, tripPassportTables } from "./crm/tripPassportTables";
import { bookingInvoiceFields } from "./lib/bookingInvoiceValidators";
import { legacyPaymentMismatchValidator, paymentCaseValidator } from "./lib/bookingPaymentHold";
import { customerPhoneTables } from "./lib/customerPhoneTables";
import { dayPlanDayValidator } from "./lib/dayPlan";
import { destinationGuideContentValidator } from "./lib/destinationGuide";
import { boothAvailability, boothCounts, boothScene } from "./lib/eventPhotoBoothValidators";
import {
  importFailureValidator,
  importRoomSummaryValidator,
  travelBatchSummaryTransitionValidator,
} from "./lib/importContractValidators";
import { notificationEmailOutboxFields } from "./lib/notificationEmailValidators";
import { operationalEffectReceiptFields } from "./lib/operationalEffectReceiptValidators";
import { partUploadPurposeValidator, partUploadStatusValidator } from "./lib/partUploadValidators";
import {
  postTourCategoryValidator,
  postTourRatingValidator,
} from "./lib/postTourFeedbackValidators";
import { postTourReportContentValidator } from "./lib/postTourReportContent";
import { roomTypeValidator } from "./lib/roomTypeValidators";
import {
  staffTravelStatusValidator,
  tourExperienceSourceValidator,
} from "./lib/teamTravelValidators";
import { travelerCommentsValidator } from "./lib/travelerFeedbackValidators";
import { checklistItemValidator } from "./lib/travellerChecklist";
import { personalHashKeptFields, travellerImportMarkFields } from "./lib/travellerImportMarks";

const bookingStatus = v.union(
  v.literal("pending"),
  v.literal("confirmed"),
  v.literal("failed"),
  v.literal("cancelled"),
  v.literal("refunded")
);

const visaStatus = v.union(
  v.literal("Not Required"),
  v.literal("Visa on Arrival"),
  v.literal("Not Started"),
  v.literal("Checklist Shared"),
  v.literal("Documents Pending"),
  v.literal("Documents Verified"),
  v.literal("Appointment Scheduled"),
  v.literal("Submitted"),
  v.literal("Awaiting"),
  v.literal("Approved"),
  v.literal("Rejected"),
  v.literal("Re-applied")
);

const ticketStatus = v.union(
  v.literal("Pending Issue"),
  v.literal("Issued"),
  v.literal("Name Change Required"),
  v.literal("Reissue Required"),
  v.literal("Cancelled"),
  v.literal("Refund Pending"),
  v.literal("Refunded")
);

const paymentType = v.union(
  v.literal("Company Paid"),
  v.literal("Self Paid"),
  v.literal("Upgraded Self Paid")
);

// Storage is canonical after the snapshot-seeded room-type-v2 rehearsal
// independently verified zero legacy values. Import edges continue to accept
// reviewed spreadsheet aliases and canonicalize them before storage.
const roomType = roomTypeValidator;

const foodPreference = v.union(
  v.literal("Veg"),
  v.literal("Non-Veg"),
  v.literal("Jain"),
  v.literal("Vegan")
);

const callingStatus = v.union(v.literal("Pending"), v.literal("Done"), v.literal("No response"));

const guestType = v.union(v.literal("Employee"), v.literal("Client"), v.literal("VIP"));

const expenseCurrency = v.union(
  v.literal("INR"),
  v.literal("USD"),
  v.literal("AED"),
  v.literal("EUR"),
  v.literal("THB"),
  v.literal("SGD")
);

const approvalStatus = v.union(
  v.literal("Pending"),
  v.literal("Approved"),
  v.literal("Rejected"),
  v.literal("Needs Info")
);

const reviewStatus = v.union(v.literal("Pending"), v.literal("Approved"), v.literal("Rejected"));

const productionTestRecipeIdValidator = v.union(
  v.literal("inbound_leads"),
  v.literal("auth_email"),
  v.literal("crm_notifications"),
  v.literal("concierge"),
  v.literal("journey_planner"),
  v.literal("cashfree_new_order"),
  // Only stored runs from before the move to Cashfree name this recipe.
  v.literal("razorpay_new_order"),
  v.literal("document_preview"),
  v.literal("sacred_bharat_publication"),
  v.literal("scheduled_job:anonymise_past_travellers"),
  v.literal("scheduled_job:check_cl_sl_leave_lapse"),
  v.literal("scheduled_job:cleanup_ai_runtime"),
  v.literal("scheduled_job:cleanup_passenger_exports"),
  v.literal("scheduled_job:cleanup_portal_rate_limits"),
  v.literal("scheduled_job:cleanup_sacred_bharat_rate_limits"),
  v.literal("scheduled_job:issue_pending_booking_invoices"),
  v.literal("scheduled_job:maintain_google_drive"),
  v.literal("scheduled_job:purge_activity_logs"),
  v.literal("scheduled_job:purge_commercial_files"),
  v.literal("scheduled_job:purge_customer_app_sign_in_links"),
  v.literal("scheduled_job:purge_field_passport_audit"),
  v.literal("scheduled_job:purge_inactive_customer_accounts"),
  v.literal("scheduled_job:purge_office_check_ins"),
  v.literal("scheduled_job:purge_old_feedback"),
  v.literal("scheduled_job:purge_passport_name_scans"),
  v.literal("scheduled_job:purge_passport_scans"),
  v.literal("scheduled_job:purge_unconverted_enquiries"),
  v.literal("scheduled_job:reconcile_crm_metrics"),
  v.literal("scheduled_job:reconcile_list_search"),
  v.literal("scheduled_job:reconcile_proposal_links"),
  v.literal("scheduled_job:reconcile_proposal_relations"),
  v.literal("scheduled_job:reconcile_query_commercial"),
  v.literal("scheduled_job:retire_financial_records"),
  v.literal("scheduled_job:run_workflow_nudges"),
  v.literal("scheduled_job:stamp_finished_trips")
);

// biome-ignore assist/source/useSortedKeys: tables stay grouped by product domain and migration history
export default defineSchema({
  eventPhotoBoothConfig: defineTable({
    availability: boothAvailability,
    draftScenes: v.array(boothScene),
    key: v.literal("event"),
    publishedScenes: v.array(boothScene),
    revision: v.number(),
  }).index("by_key", ["key"]),
  eventPhotoBoothAssignments: defineTable({ staffId: v.id("staffUsers") }).index("by_staffId", [
    "staffId",
  ]),
  eventPhotoBoothArtwork: defineTable({ createdAt: v.number(), storageId: v.id("_storage") }),
  eventPhotoBoothMetrics: defineTable({ counts: boothCounts, key: v.literal("event") }).index(
    "by_key",
    ["key"]
  ),
  eventPhotoBoothRateKeys: defineTable({ expiresAt: v.number(), keyHash: v.string() }).index(
    "by_keyHash",
    ["keyHash"]
  ),
  // Transactional auth-email receipts intentionally exclude recipient, token,
  // URL, subject, and body data. The digest is a one-way correlation identity.
  authEmailDeliveries: defineTable({
    attempts: v.number(),
    correlationDigest: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    failureCode: v.optional(v.string()),
    providerStatus: v.optional(v.number()),
    purpose: v.union(
      v.literal("password_reset"),
      v.literal("verification"),
      v.literal("account_deleted")
    ),
    sentAt: v.optional(v.number()),
    status: v.union(
      v.literal("queued"),
      v.literal("sending"),
      v.literal("retrying"),
      v.literal("sent"),
      v.literal("skipped"),
      v.literal("exhausted")
    ),
    updatedAt: v.number(),
  })
    .index("by_correlationDigest", ["correlationDigest"])
    .index("by_updatedAt", ["updatedAt"]),

  // A one-way, recipient-bound intent lets trusted staff onboarding select its
  // independent control without trusting callback URL parameters.
  authEmailDeliveryIntents: defineTable({
    controlKey: v.literal("email.auth.staff_setup"),
    correlationDigest: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
    purpose: v.union(v.literal("password_reset"), v.literal("verification")),
    recipientDigest: v.string(),
  }).index("by_correlationDigest", ["correlationDigest"]),

  // Content-free proof that a customer deleted their own account (ADR 0019). It holds a one-way
  // digest of the deleted identity, the time, per-store counts and the confirmation email status;
  // no name, email, identifier or booking detail.
  accountDeletionReceipts: defineTable({
    confirmationEmail: v.union(
      v.literal("queued"),
      v.literal("sent"),
      v.literal("skipped"),
      v.literal("failed")
    ),
    deletedAt: v.number(),
    erased: v.object({
      authAccounts: v.number(),
      authSessions: v.number(),
      authUser: v.number(),
      authVerifications: v.number(),
      bookingDocumentFields: v.number(),
      bookingsDetached: v.number(),
      entitlementsRevoked: v.number(),
      feedbackPhotos: v.number(),
      identityLinks: v.number(),
      profiles: v.number(),
      sacredBharatRows: v.number(),
    }),
    subjectHash: v.string(),
  }).index("by_subjectHash", ["subjectHash"]),

  authIdentityLinks: defineTable({
    canonicalAuthUserId: v.string(),
    createdAt: v.number(),
    legacyAuthUserId: v.string(),
    status: v.union(v.literal("linked"), v.literal("quarantined")),
    updatedAt: v.number(),
  })
    .index("by_legacyAuthUserId", ["legacyAuthUserId"])
    .index("by_canonicalAuthUserId", ["canonicalAuthUserId"]),

  authIdentityQuarantines: defineTable({
    createdAt: v.number(),
    legacyAuthUserIdHash: v.string(),
    reason: v.union(v.literal("conflicting_canonical_link"), v.literal("ambiguous_owner")),
    resolvedAt: v.optional(v.number()),
    table: v.string(),
  })
    .index("by_reason_createdAt", ["reason", "createdAt"])
    .index("by_hash_table", ["legacyAuthUserIdHash", "table"])
    .index("by_table_createdAt", ["table", "createdAt"]),

  activityLogs: defineTable({
    action: v.string(),
    actorId: v.string(),
    actorName: v.string(),
    createdAt: v.number(),
    entityId: v.optional(v.string()),
    entityType: v.string(),
    message: v.string(),
    metadata: v.optional(v.any()),
  })
    .index("by_entity", ["entityType", "entityId"])
    .index("by_createdAt", ["createdAt"]),

  additionalServices: defineTable({
    amount: v.number(),
    approved: v.boolean(),
    createdAt: v.number(),
    createdBy: v.string(),
    description: v.string(),
    jobCardId: v.id("jobCards"),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_createdAt", ["createdAt"]),

  aiRateLimits: defineTable({
    count: v.number(),
    expiresAt: v.number(),
    feature: v.union(v.literal("concierge"), v.literal("journeyPlanner")),
    keyHash: v.string(),
    resetAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_feature_key", ["feature", "keyHash"])
    .index("by_expiresAt", ["expiresAt"]),

  aiTelemetry: defineTable({
    createdAt: v.number(),
    fallback: v.boolean(),
    feature: v.union(v.literal("concierge"), v.literal("journeyPlanner")),
    finishReason: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    latencyMs: v.number(),
    model: v.string(),
    outputTokens: v.optional(v.number()),
    retentionUntil: v.number(),
    terminalState: v.union(v.literal("completed"), v.literal("failed"), v.literal("interrupted")),
    // Unused: every answer now has the facts from the start. Kept because rows written before that,
    // or by the old website during a release, may hold it.
    usedApprovedFacts: v.optional(v.boolean()),
  }).index("by_retentionUntil", ["retentionUntil"]),

  approvalRequests: defineTable({
    amount: v.optional(v.number()),
    createdAt: v.number(),
    decidedAt: v.optional(v.number()),
    decidedBy: v.optional(v.string()),
    decidedByName: v.optional(v.string()),
    decisionNote: v.optional(v.string()),
    entityId: v.string(),
    entityType: v.string(),
    expenseVersion: v.optional(v.number()),
    proofDigest: v.optional(v.string()),
    requestCode: v.string(),
    requestedBy: v.string(),
    requestedByName: v.optional(v.string()),
    status: approvalStatus,
    summary: v.string(),
    type: v.string(),
    updatedAt: v.number(),
  })
    .index("by_status", ["status"])
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_entity", ["entityType", "entityId"])
    .index("by_type_status", ["type", "status"])
    .index("by_createdAt", ["createdAt"]),

  attachments: defineTable({
    contentDigest: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    entityId: v.string(),
    entityType: v.string(),
    fileName: v.string(),
    mimeType: v.optional(v.string()),
    storageId: v.optional(v.string()),
    url: v.optional(v.string()),
  })
    .index("by_entity", ["entityType", "entityId"])
    .index("by_storageId", ["storageId"]),

  bookingPaymentEvents: defineTable({
    // Absent only for a refund that found no booking (outcome "booking_not_found").
    bookingId: v.optional(v.id("bookings")),
    createdAt: v.number(),
    outcome: v.string(),
    // What the provider says was paid, for confirmation events (minor units, ISO currency).
    paidAmount: v.optional(v.number()),
    paidCurrency: v.optional(v.string()),
    paymentId: v.optional(v.string()),
    providerEventId: v.string(),
    reason: v.string(),
    // The amount of this one refund, for refund events (minor units).
    refundAmount: v.optional(v.number()),
    refundId: v.optional(v.string()),
    statusAfter: v.optional(bookingStatus),
    statusBefore: v.optional(bookingStatus),
    transition: v.union(
      // Only on older rows: Cashfree has no separate authorization step.
      v.literal("authorized"),
      v.literal("confirmed"),
      v.literal("failed"),
      v.literal("refunded")
    ),
  })
    .index("by_providerEventId", ["providerEventId"])
    .index("by_paymentId", ["paymentId"])
    .index("by_bookingId_createdAt", ["bookingId", "createdAt"])
    .index("by_outcome_and_createdAt", ["outcome", "createdAt"]),

  // One GST tax invoice per confirmed website booking payment. Issued rows are
  // immutable; pending rows wait for the company's invoice configuration.
  bookingInvoices: defineTable(bookingInvoiceFields)
    .index("by_bookingId", ["bookingId"])
    .index("by_status_createdAt", ["status", "createdAt"])
    .index("by_invoiceNumber", ["invoiceNumber"]),

  // Consecutive invoice serial per series prefix and Indian financial year.
  bookingInvoiceSeries: defineTable({
    financialYear: v.string(),
    lastSequence: v.number(),
    prefix: v.string(),
    updatedAt: v.number(),
  }).index("by_prefix_financialYear", ["prefix", "financialYear"]),

  bookings: defineTable({
    confirmedAt: v.optional(v.number()),
    createdAt: v.number(),
    currency: v.string(),
    // When the booking took its seats, which it does once. A refund leaves it set: staff put the
    // seats back on sale by hand. Bookings confirmed on the old site get it when they are refunded.
    inventoryDebitedAt: v.optional(v.number()),
    inventoryDebitedEventId: v.optional(v.string()),
    legacyBookingId: v.optional(v.string()),
    notes: v.optional(v.string()),
    // Captured payments without a booking, one entry per payment, for staff to settle.
    paymentCases: v.optional(v.array(paymentCaseValidator)),
    // Superseded by `paymentCases`; kept so that rows written before it still load.
    paymentMismatch: v.optional(legacyPaymentMismatchValidator),
    // Absent on bookings taken through the provider before Cashfree.
    paymentProvider: v.optional(v.literal("cashfree")),
    // The payment provider's order and payment ids, whichever provider it is. Absent on rows that
    // the backfill has not reached; read them through lib/bookingProviderIds.
    providerOrderId: v.optional(v.string()),
    providerPaymentId: v.optional(v.string()),
    // The same two ids under the names they had first. Written along until they are dropped
    // (docs/BOOKING_PROVIDER_IDS.md).
    razorpayOrderId: v.string(),
    razorpayPaymentId: v.string(),
    // Only on older rows. Nothing writes it any more.
    razorpaySignature: v.optional(v.string()),
    // Refunded so far (minor units): of the payment behind a confirmed booking, or on the whole
    // order of a refunded one.
    refundAmount: v.optional(v.number()),
    // When every full payment had gone back and the booking became refunded.
    refundedAt: v.optional(v.number()),
    // The provider ids of the refunds in `refundAmount`, comma-separated.
    refundReference: v.optional(v.string()),
    // Set when crm/retention/financialRecords has anonymised the booking (8 years).
    retentionAnonymisedAt: v.optional(v.number()),
    status: bookingStatus,
    totalAmount: v.number(),
    travelerDetails: v.optional(v.any()),
    travelers: v.number(),
    tripId: v.id("trips"),
    updatedAt: v.number(),
    userId: v.string(),
  })
    .index("by_userId_createdAt", ["userId", "createdAt"])
    .index("by_providerOrderId", ["providerOrderId"])
    .index("by_providerPaymentId", ["providerPaymentId"])
    .index("by_razorpayOrderId", ["razorpayOrderId"])
    .index("by_razorpayPaymentId", ["razorpayPaymentId"])
    .index("by_legacyBookingId", ["legacyBookingId"])
    .index("by_status_createdAt", ["status", "createdAt"])
    .index("by_tripId", ["tripId"]),

  customerJourneyEntitlements: defineTable({
    accountHolderProfileId: v.optional(v.id("userProfiles")),
    authUserId: v.string(),
    bookingId: v.optional(v.id("bookings")),
    capabilities: v.array(v.union(v.literal("view_booking"), v.literal("view_confirmed_trip"))),
    confirmedOfferId: v.optional(v.id("confirmedOffers")),
    /** Per child, how often this guardian's consent moved on (lib/customerAppConsent). */
    consentTurns: v.optional(v.record(v.id("travellers"), v.number())),
    createdAt: v.number(),
    grantedByStaffId: v.optional(v.id("staffUsers")),
    // Trip invites (ADR 0020): the Job Card and the Account Holder's own Traveller row. Set only
    // by claiming an invite; operator grants and bookings leave them unset.
    jobCardId: v.optional(v.id("jobCards")),
    queryId: v.optional(v.id("queries")),
    revokedAt: v.optional(v.number()),
    role: v.union(v.literal("purchaser"), v.literal("organizer"), v.literal("traveller")),
    source: v.union(
      v.literal("public_booking_owner"),
      v.literal("crm_operator_grant"),
      v.literal("identity_migration"),
      v.literal("trip_invite")
    ),
    travellerId: v.optional(v.id("travellers")),
    updatedAt: v.number(),
  })
    .index("by_authUserId_createdAt", ["authUserId", "createdAt"])
    .index("by_bookingId_authUserId", ["bookingId", "authUserId"])
    .index("by_confirmedOfferId_authUserId", ["confirmedOfferId", "authUserId"])
    .index("by_queryId_authUserId", ["queryId", "authUserId"])
    .index("by_travellerId", ["travellerId"])
    // Ended rows are kept; `revokedAt` finds the open one.
    .index("by_authUserId_and_revokedAt", ["authUserId", "revokedAt"])
    .index("by_jobCardId_and_revokedAt", ["jobCardId", "revokedAt"])
    .index("by_travellerId_and_revokedAt", ["travellerId", "revokedAt"]),

  // Trips staff took away from a customer (ADR 0020), kept after they are given back. While
  // `givenBackAt` is unset nothing opens the trip to these accounts or, when set, this Traveller.
  customerTripAccessHolds: defineTable({
    authUserIds: v.array(v.string()),
    /** The addresses those logins sign in with: a second login with one is the same person. */
    emails: v.array(v.string()),
    /** The grants this ended, which giving back opens again. */
    endedTripIds: v.array(v.id("customerJourneyEntitlements")),
    givenBackAt: v.optional(v.number()),
    givenBackByName: v.optional(v.string()),
    givenBackByStaffId: v.optional(v.id("staffUsers")),
    givenBackReason: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    /** Taken from a login that Sales let in; `travellerId` is then who the records say it is. */
    letInBySales: v.optional(v.boolean()),
    takenAt: v.number(),
    takenByName: v.string(),
    takenByStaffId: v.id("staffUsers"),
    takenReason: v.string(),
    travellerId: v.optional(v.id("travellers")),
    /** Instead of `travellerId`: the wrong account opened this Traveller's invite. */
    wrongAccountOf: v.optional(v.id("travellers")),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_givenBackAt", ["jobCardId", "givenBackAt"])
    .index("by_travellerId", ["travellerId"])
    .index("by_wrongAccountOf", ["wrongAccountOf"]),

  // Single-use trip invites for the customer app (ADR 0020). Only a SHA-256 hash of the token is
  // stored; the link is shown to staff once. Claiming one creates a traveller entitlement that
  // names the invited Traveller row.
  customerTripInvites: defineTable({
    channel: v.union(
      v.literal("link"),
      v.literal("email"),
      v.literal("rcs"),
      v.literal("sms"),
      v.literal("whatsapp")
    ),
    claimedAt: v.optional(v.number()),
    claimedByAuthUserId: v.optional(v.string()),
    /** The press of "send" that emailed this invite, so a double press sends once. */
    clientSendId: v.optional(v.string()),
    createdAt: v.number(),
    createdByName: v.string(),
    createdByStaffId: v.id("staffUsers"),
    entitlementId: v.optional(v.id("customerJourneyEntitlements")),
    expiresAt: v.number(),
    jobCardId: v.id("jobCards"),
    revokedAt: v.optional(v.number()),
    revokedByName: v.optional(v.string()),
    status: v.union(v.literal("pending"), v.literal("claimed"), v.literal("revoked")),
    tokenHash: v.string(),
    travellerId: v.id("travellers"),
    updatedAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_claimedByAuthUserId", ["claimedByAuthUserId"])
    .index("by_jobCardId_and_createdByStaffId_and_clientSendId", [
      "jobCardId",
      "createdByStaffId",
      "clientSendId",
    ])
    .index("by_travellerId_and_createdAt", ["travellerId", "createdAt"])
    .index("by_jobCardId_and_status", ["jobCardId", "status"])
    .index("by_jobCardId_and_createdAt", ["jobCardId", "createdAt"]),

  // A guardian's own consent for a minor on the trip (ADR 0018, ADR 0020), append-only: a
  // withdrawal is a new row. Separate from travellers.parentalConsent, which is the Operations
  // mark.
  // Customer app email sign-in requests (ADR 0020): digests only. Each row binds one link to the
  // device that asked for it and counts toward its address's hourly limit; rows live a day.
  customerAppSignInLinks: defineTable({
    /** Set when the requesting phone opened the link; the row still counts toward the limits. */
    consumedAt: v.optional(v.number()),
    deviceDigest: v.string(),
    /** Set for a domain that is not a large shared provider (one organisation's mail). */
    domainDigest: v.optional(v.string()),
    /** Set when a pending invite made this request trusted; counted per invite. */
    inviteTokenHash: v.optional(v.string()),
    recipientDigest: v.string(),
    requestedAt: v.number(),
    /** The Better Auth session the link opened, for the same phone opening it again. */
    sessionId: v.optional(v.string()),
    tokenDigest: v.string(),
  })
    .index("by_recipientDigest_and_requestedAt", ["recipientDigest", "requestedAt"])
    .index("by_domainDigest_and_requestedAt", ["domainDigest", "requestedAt"])
    .index("by_inviteTokenHash_and_requestedAt", ["inviteTokenHash", "requestedAt"])
    .index("by_deviceDigest_and_requestedAt", ["deviceDigest", "requestedAt"])
    .index("by_requestedAt", ["requestedAt"])
    .index("by_tokenDigest", ["tokenDigest"]),

  ...customerPhoneTables,

  customerParentalConsents: defineTable({
    action: v.union(v.literal("granted"), v.literal("withdrawn")),
    authUserId: v.string(),
    consentTextVersion: v.string(),
    entitlementId: v.id("customerJourneyEntitlements"),
    guardianTravellerId: v.id("travellers"),
    jobCardId: v.id("jobCards"),
    minorTravellerId: v.id("travellers"),
    recordedAt: v.number(),
    /** The app's id for the tap, so a retry finds this row. */
    requestId: v.optional(v.string()),
    source: v.literal("guardian_invite"),
    /** The child's consent turn this choice made; rows written before turns have none. */
    turn: v.optional(v.number()),
  })
    .index("by_minorTravellerId_and_recordedAt", ["minorTravellerId", "recordedAt"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_entitlementId", ["entitlementId"])
    .index("by_entitlementId_and_minorTravellerId_and_turn", [
      "entitlementId",
      "minorTravellerId",
      "turn",
    ])
    .index("by_entitlementId_and_requestId", ["entitlementId", "requestId"]),

  checklistTasks: defineTable({
    category: v.string(),
    completed: v.boolean(),
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.string(),
    dueDate: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    ownerRole: v.optional(staffRoleValidator),
    title: v.string(),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_completed", ["completed"]),

  clients: defineTable({
    contactPerson: v.optional(v.string()),
    corporateDetails: v.optional(v.string()),
    createdAt: v.number(),
    email: v.optional(v.string()),
    emailNormalized: v.optional(v.string()),
    name: v.string(),
    phone: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_name", ["name"])
    .index("by_emailNormalized", { fields: ["emailNormalized"] }),

  commercialFiles: defineTable({
    category: v.union(v.literal("workingFile"), v.literal("proposalDoc")),
    createdAt: v.number(),
    createdBy: v.string(),
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.string()),
    fileName: v.string(),
    fileSize: v.number(),
    historySourceId: v.optional(v.string()),
    jobCardId: v.optional(v.id("jobCards")),
    lifecycle: v.union(v.literal("active"), v.literal("history"), v.literal("deleted")),
    mimeType: v.string(),
    note: v.optional(v.string()),
    priorLifecycle: v.optional(v.union(v.literal("active"), v.literal("history"))),
    proposalId: v.optional(v.id("proposals")),
    purgeAfter: v.optional(v.number()),
    queryId: v.optional(v.id("queries")),
    restoredAt: v.optional(v.number()),
    sourceCode: v.string(),
    sourceId: v.string(),
    sourceLabel: v.string(),
    sourceType: v.union(v.literal("query"), v.literal("proposal"), v.literal("jobCard")),
    storageId: v.id("_storage"),
    teamArea: v.union(
      v.literal("sales"),
      v.literal("contracting"),
      v.literal("ticketing"),
      v.literal("accounts"),
      v.literal("operations"),
      v.literal("tourManager")
    ),
    updatedAt: v.number(),
    uploaderTeam: v.string(),
  })
    .index("by_source", ["sourceType", "sourceId"])
    .index("by_proposal_lifecycle", ["proposalId", "lifecycle"])
    .index("by_purgeAfter", ["purgeAfter"])
    .index("by_storageId", ["storageId"])
    .index("by_createdAt", ["createdAt"]),

  commercialFileUploadSessions: defineTable({
    authUserId: v.string(),
    category: v.union(v.literal("workingFile"), v.literal("proposalDoc")),
    createdAt: v.number(),
    expiresAt: v.number(),
    sourceId: v.string(),
    sourceType: v.union(v.literal("query"), v.literal("proposal"), v.literal("jobCard")),
    storageId: v.optional(v.id("_storage")),
    teamArea: v.union(
      v.literal("sales"),
      v.literal("contracting"),
      v.literal("ticketing"),
      v.literal("accounts"),
      v.literal("operations"),
      v.literal("tourManager")
    ),
    token: v.string(),
    usedAt: v.optional(v.number()),
  })
    .index("by_token", ["token"])
    .index("by_authUserId_createdAt", ["authUserId", "createdAt"])
    .index("by_storageId", ["storageId"])
    .index("by_expiresAt", ["expiresAt"]),

  commercialFilePurgeRuns: defineTable({
    completedAt: v.optional(v.number()),
    continuation: v.number(),
    createdAt: v.number(),
    cursor: v.optional(v.string()),
    cutoffAt: v.number(),
    failedFiles: v.number(),
    failedSessions: v.number(),
    failureCode: v.optional(v.string()),
    generation: v.number(),
    key: v.literal("commercialFiles"),
    leaseExpiresAt: v.number(),
    processedFiles: v.number(),
    processedSessions: v.number(),
    purgedFiles: v.number(),
    purgedSessions: v.number(),
    stage: v.union(v.literal("upload_sessions"), v.literal("deleted_files")),
    startedAt: v.optional(v.number()),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("completed_with_failures"),
      v.literal("failed")
    ),
    updatedAt: v.number(),
  })
    .index("by_key_updatedAt", ["key", "updatedAt"])
    .index("by_status_updatedAt", ["status", "updatedAt"]),

  commercialFilePurgeState: defineTable({
    activeRunId: v.optional(v.id("commercialFilePurgeRuns")),
    generation: v.number(),
    key: v.literal("commercialFiles"),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // Document Preview records contain only operation metadata and private
  // storage references. Source authorization is re-evaluated before every
  // status or byte response; an artifact never grants access on its own.
  documentPreviewOperations: defineTable({
    artifactMimeType: v.optional(v.string()),
    artifactStorageId: v.optional(v.id("_storage")),
    attemptCount: v.number(),
    createdAt: v.number(),
    durationMs: v.optional(v.number()),
    errorCode: v.optional(
      v.union(
        v.literal("conversion_failed"),
        v.literal("corrupt"),
        v.literal("encrypted"),
        v.literal("expansion_limit"),
        v.literal("processing_timeout"),
        v.literal("resource_limit"),
        v.literal("signature_mismatch"),
        v.literal("unsafe_content"),
        v.literal("unsupported_format"),
        v.literal("worker_unavailable")
      )
    ),
    generation: v.number(),
    leaseExpiresAt: v.optional(v.number()),
    leaseId: v.optional(v.string()),
    pageCount: v.optional(v.number()),
    previewKind: v.union(v.literal("presentation"), v.literal("spreadsheet"), v.literal("word")),
    sheetCount: v.optional(v.number()),
    sourceId: v.string(),
    sourceMimeType: v.string(),
    sourceSize: v.number(),
    sourceStorageId: v.id("_storage"),
    sourceType: v.union(
      v.literal("commercialFile"),
      v.literal("expenseAttachment"),
      v.literal("passport"),
      v.literal("proposalAttachment"),
      v.literal("proposalDocument"),
      v.literal("queryAttachment")
    ),
    status: v.union(v.literal("preparing"), v.literal("ready"), v.literal("unavailable")),
    updatedAt: v.number(),
    warningCodes: v.array(v.string()),
  })
    .index("by_sourceType_and_sourceId", ["sourceType", "sourceId"])
    .index("by_status_and_updatedAt", ["status", "updatedAt"])
    .index("by_sourceStorageId", ["sourceStorageId"])
    .index("by_artifactStorageId", ["artifactStorageId"]),

  // Conversion telemetry is deliberately source-free: no filename, record
  // id, actor, extracted text, formula, cell value, or storage reference.
  documentPreviewMetrics: defineTable({
    createdAt: v.number(),
    durationMs: v.number(),
    errorCode: v.optional(
      v.union(
        v.literal("conversion_failed"),
        v.literal("corrupt"),
        v.literal("encrypted"),
        v.literal("expansion_limit"),
        v.literal("processing_timeout"),
        v.literal("resource_limit"),
        v.literal("signature_mismatch"),
        v.literal("unsafe_content"),
        v.literal("unsupported_format"),
        v.literal("worker_unavailable")
      )
    ),
    format: v.union(v.literal("presentation"), v.literal("spreadsheet"), v.literal("word")),
    outcome: v.union(v.literal("ready"), v.literal("unavailable")),
    pageCount: v.optional(v.number()),
    sheetCount: v.optional(v.number()),
    sizeBand: v.union(
      v.literal("under_1mb"),
      v.literal("1mb_to_5mb"),
      v.literal("5mb_to_10mb"),
      v.literal("10mb_to_15mb"),
      v.literal("over_15mb")
    ),
  }).index("by_createdAt", ["createdAt"]),

  documentPreviewWarmRuns: defineTable({
    completedAt: v.optional(v.number()),
    continuation: v.number(),
    createdAt: v.number(),
    cursor: v.union(v.string(), v.null()),
    failureCode: v.optional(v.string()),
    generation: v.number(),
    key: v.literal("activeCommercialDocuments"),
    prepared: v.number(),
    processed: v.number(),
    stage: v.union(v.literal("commercialFiles"), v.literal("proposals"), v.literal("complete")),
    status: v.union(v.literal("running"), v.literal("completed"), v.literal("failed")),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_status_and_updatedAt", ["status", "updatedAt"]),

  // Short-lived bearer tickets bridge authorized actions to private HTTP
  // streaming without serializing file bytes or exposing storage identifiers.
  documentPreviewDeliveries: defineTable({
    actorId: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    createdAt: v.number(),
    deliveryStorageId: v.id("_storage"),
    encrypted: v.boolean(),
    expectedSourceStorageId: v.id("_storage"),
    expiresAt: v.number(),
    generation: v.number(),
    kind: v.union(v.literal("portal"), v.literal("worker")),
    leaseId: v.optional(v.string()),
    operationId: v.optional(v.id("documentPreviewOperations")),
    previewKind: v.union(
      v.literal("image"),
      v.literal("pdf"),
      v.literal("presentation"),
      v.literal("spreadsheet"),
      v.literal("text"),
      v.literal("unsupported"),
      v.literal("word")
    ),
    servingArtifact: v.boolean(),
    sourceId: v.string(),
    sourceType: v.union(
      v.literal("commercialFile"),
      v.literal("expenseAttachment"),
      v.literal("passport"),
      v.literal("proposalAttachment"),
      v.literal("proposalDocument"),
      v.literal("queryAttachment")
    ),
    tokenHash: v.string(),
    warningCodes: v.array(v.string()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_expiresAt", ["expiresAt"]),

  confirmedOffers: defineTable({
    airfarePerPax: v.number(),
    approxMargin: v.optional(v.number()),
    // Optional only for the widening window. New offers always bind one
    // confirmation clock to an immutable Proposal-Query revision handoff.
    confirmedAt: v.optional(v.number()),
    confirmedPax: v.number(),
    createdAt: v.number(),
    createdBy: v.string(),
    destination: v.optional(v.string()),
    landCostPerPax: v.number(),
    profitPerPax: v.number(),
    proposalId: v.id("proposals"),
    proposalQueryHandoffId: v.optional(v.id("proposalQueryHandoffs")),
    proposalRevision: v.optional(v.number()),
    queryId: v.id("queries"),
    sellingPricePerPax: v.number(),
    source: v.optional(querySourceValidator),
    sourceConsentAt: v.optional(v.number()),
    sourceInboundIntentId: v.optional(v.id("inboundQueryIntents")),
    taxRate: v.optional(v.number()),
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.string(),
    updatedAt: v.number(),
    visaCostPerPax: v.number(),
  })
    .index("by_queryId", ["queryId"])
    .index("by_proposalId", ["proposalId"]),

  contractingAssignments: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    notes: v.optional(v.string()),
    ownerId: v.optional(v.string()),
    ownerName: v.string(),
    queryId: v.id("queries"),
    status: contractingStatusValidator,
    updatedAt: v.number(),
  })
    .index("by_queryId", ["queryId"])
    .index("by_ownerId", ["ownerId"]),

  crmHandoffEvents: defineTable({
    convertedQueryId: v.optional(v.string()),
    createdAt: v.number(),
    inboundIntentId: v.optional(v.id("inboundQueryIntents")),
    isSynthetic: v.optional(v.boolean()),
    source: inboundSourceValidator,
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_inboundIntentId_createdAt", {
      fields: ["inboundIntentId", "createdAt"],
    }),

  crmImportBatches: defineTable({
    accepted: v.number(),
    attemptCount: v.number(),
    batchId: v.string(),
    completedAt: v.optional(v.number()),
    created: v.number(),
    createdAt: v.number(),
    errors: v.array(importFailureValidator),
    failed: v.number(),
    jobCardId: v.id("jobCards"),
    processed: v.number(),
    remaining: v.number(),
    roomSummary: importRoomSummaryValidator,
    status: v.union(v.literal("processing"), v.literal("completed"), v.literal("retryable")),
    updated: v.number(),
    updatedAt: v.number(),
  })
    .index("by_batchId", ["batchId"])
    .index("by_jobCardId", ["jobCardId"]),

  /** A file arriving in parts; see `lib/partUploads`. */
  partUploads: defineTable({
    expiresAt: v.number(),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    ownerAuthUserId: v.string(),
    partBytes: v.number(),
    purpose: partUploadPurposeValidator,
    replaces: v.optional(v.id("attachments")),
    /** Of the whole file, as the phone announced it. */
    sha256: v.string(),
    status: partUploadStatusValidator,
  })
    .index("by_ownerAuthUserId_and_status_and_expiresAt", [
      "ownerAuthUserId",
      "status",
      "expiresAt",
    ])
    .index("by_purpose_expenseId", ["purpose.expenseId"]),

  partUploadParts: defineTable({
    bytes: v.bytes(),
    partIndex: v.number(),
    uploadId: v.id("partUploads"),
  }).index("by_uploadId_and_partIndex", ["uploadId", "partIndex"]),

  passengerImportOperations: defineTable({
    batchTotal: v.number(),
    completedAt: v.optional(v.number()),
    completedBatches: v.number(),
    created: v.number(),
    errorSummary: v.object({ retryable: v.number(), terminal: v.number() }),
    failed: v.number(),
    importKinds: v.array(v.string()),
    initiatedBy: v.string(),
    initiatedByStaffId: v.optional(v.id("staffUsers")),
    jobCardId: v.id("jobCards"),
    /** Set while the sheet is not wholly in (`crm/openImports`); absent on imports from before. */
    openState: v.optional(v.union(v.literal("under_way"), v.literal("stopped"))),
    processed: v.number(),
    provenanceTracked: v.optional(v.boolean()),
    remaining: v.number(),
    roomSummary: importRoomSummaryValidator,
    sourceDigest: v.string(),
    startedAt: v.number(),
    status: v.union(v.literal("running"), v.literal("completed"), v.literal("partial")),
    terminalBatches: v.optional(v.number()),
    total: v.number(),
    updated: v.number(),
    updatedAt: v.number(),
  })
    .index("by_initiatedBy_updatedAt", ["initiatedBy", "updatedAt"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_openState", ["jobCardId", "openState"])
    .index("by_openState", ["openState"])
    .index("by_initiatedBy_jobCardId_sourceDigest", ["initiatedBy", "jobCardId", "sourceDigest"]),

  passengerImportOperationBatches: defineTable({
    accepted: v.number(),
    batchId: v.string(),
    batchIndex: v.optional(v.number()),
    conflictedRowIds: v.optional(v.array(v.string())),
    created: v.number(),
    createdAt: v.number(),
    /** Those of `created` that were there before the upload named by `uploadId`. */
    createdBefore: v.optional(v.number()),
    errorSummary: v.object({ retryable: v.number(), terminal: v.number() }),
    failed: v.number(),
    introducedPassports: v.optional(
      v.array(v.object({ passportNumberHash: v.string(), travellerId: v.id("travellers") }))
    ),
    operationId: v.id("passengerImportOperations"),
    processed: v.number(),
    remaining: v.number(),
    roomSummary: importRoomSummaryValidator,
    rowCount: v.optional(v.number()),
    status: v.optional(
      v.union(v.literal("processing"), v.literal("completed"), v.literal("retryable"))
    ),
    updated: v.number(),
    /** The press of the upload button that last wrote this batch. */
    uploadId: v.optional(v.string()),
  })
    .index("by_operationId_batchIndex", ["operationId", "batchIndex"])
    .index("by_operationId_batchId", ["operationId", "batchId"])
    .index("by_operationId", ["operationId"]),

  /** What the rebuild of `personalHashRebuild` replaced, encrypted, for the way back. */
  personalHashKept: defineTable(personalHashKeptFields).index("by_rowId_and_stage", [
    "rowId",
    "stage",
  ]),

  /** The traveller imports and the rebuild that run now, to keep them apart (`travellerImportPause`). */
  travellerImportMarks: defineTable(travellerImportMarkFields).index("by_kind", ["kind"]),

  passengerExportOperations: defineTable({
    attemptCount: v.number(),
    commandId: v.string(),
    completedAt: v.optional(v.number()),
    errorCode: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    exportKind: v.string(),
    fileName: v.optional(v.string()),
    initiatedBy: v.string(),
    initiatedByStaffId: v.optional(v.id("staffUsers")),
    jobCardId: v.id("jobCards"),
    jobCode: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    leaseId: v.optional(v.string()),
    rowsProcessed: v.number(),
    sourceChunkCount: v.optional(v.number()),
    sourceCursor: v.optional(v.string()),
    sourceDone: v.optional(v.boolean()),
    startedAt: v.number(),
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("expired")
    ),
    storageId: v.optional(v.id("_storage")),
    updatedAt: v.number(),
    // Unverified passport details left blank. Absent on exports made before the choice existed,
    // which carry every guest's details.
    verifiedPassportsOnly: v.optional(v.boolean()),
  })
    .index("by_initiatedBy_exportKind_jobCardId_commandId", [
      "initiatedBy",
      "exportKind",
      "jobCardId",
      "commandId",
    ])
    .index("by_initiatedBy_updatedAt", ["initiatedBy", "updatedAt"])
    .index("by_status_expiresAt", ["status", "expiresAt"])
    .index("by_storageId", ["storageId"]),

  passengerExportSourceChunks: defineTable({
    continueCursor: v.string(),
    createdAt: v.number(),
    cursorStart: v.string(),
    isDone: v.boolean(),
    operationId: v.id("passengerExportOperations"),
    pageIndex: v.number(),
    rowCount: v.number(),
    storageId: v.id("_storage"),
  })
    .index("by_operationId_pageIndex", ["operationId", "pageIndex"])
    .index("by_storageId", ["storageId"]),

  crmListSearchReadiness: defineTable({
    generation: v.optional(v.number()),
    ready: v.boolean(),
    reconciling: v.optional(v.boolean()),
    startedAt: v.optional(v.number()),
    table: v.string(),
    updatedAt: v.number(),
    version: v.optional(v.number()),
  }).index("by_table", ["table"]),

  crmListSearchDirty: defineTable({
    createdAt: v.number(),
    key: v.string(),
    sourceId: v.string(),
    table: v.union(
      v.literal("queries"),
      v.literal("jobCards"),
      v.literal("proposals"),
      v.literal("travellers")
    ),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_updatedAt", ["updatedAt"]),

  crmMetricDirty: defineTable({
    createdAt: v.number(),
    cursor: v.optional(v.string()),
    key: v.string(),
    kind: v.union(v.literal("source"), v.literal("jobContext"), v.literal("queryContext")),
    sourceId: v.string(),
    sourceType: v.optional(
      v.union(
        v.literal("approvalRequests"),
        v.literal("expenseEntries"),
        v.literal("invoices"),
        v.literal("jobCards"),
        v.literal("pnrs"),
        v.literal("proposals"),
        v.literal("queries"),
        v.literal("tickets"),
        v.literal("travellers"),
        v.literal("visaRecords")
      )
    ),
    stage: v.optional(
      v.union(
        v.literal("expenseEntries"),
        v.literal("invoices"),
        v.literal("jobCards"),
        v.literal("pnrs"),
        v.literal("proposals"),
        v.literal("tickets"),
        v.literal("travellers"),
        v.literal("visaRecords")
      )
    ),
    updatedAt: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_updatedAt", ["updatedAt"]),

  crmMetricBuckets: defineTable({
    periodKey: v.string(),
    periodType: v.union(v.literal("day"), v.literal("month")),
    scope: v.string(),
    updatedAt: v.number(),
    values: v.any(),
  }).index("by_scope_period", ["scope", "periodType", "periodKey"]),

  crmMetricProjections: defineTable({
    day: v.string(),
    fingerprint: v.string(),
    scopes: v.array(v.string()),
    sourceId: v.string(),
    sourceType: v.string(),
    updatedAt: v.number(),
    values: v.any(),
  })
    .index("by_source", ["sourceType", "sourceId"])
    .index("by_sourceType", ["sourceType"]),

  crmMetricPublications: defineTable({
    generation: v.number(),
    key: v.string(),
    metricVersion: v.number(),
    publishedAt: v.number(),
  }).index("by_key", ["key"]),

  crmMetricReadiness: defineTable({
    completedSourceTypes: v.array(v.string()),
    generation: v.number(),
    key: v.string(),
    lastCompletedAt: v.optional(v.number()),
    lastCompletedGeneration: v.optional(v.number()),
    lastCompletedMetricVersion: v.optional(v.number()),
    metricVersion: v.optional(v.number()),
    startedAt: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  crmMetricReadinessSourceCompletions: defineTable({
    completedAt: v.number(),
    generation: v.number(),
    metricVersion: v.number(),
    sourceType: v.string(),
  })
    .index("by_generation", ["generation"])
    .index("by_generation_source", ["generation", "sourceType"]),

  // Small, durable checkpoints for deploy-time data repairs.  The registry
  // deliberately stores cursors and counters instead of an unbounded list so
  // a retry can resume without re-reading an entire table in one mutation.
  dataMigrationRegistry: defineTable({
    converted: v.number(),
    cursor: v.union(v.string(), v.null()),
    key: v.string(),
    legacyRemaining: v.number(),
    processed: v.number(),
    quarantined: v.optional(v.number()),
    stage: v.string(),
    startedAt: v.number(),
    status: v.union(
      v.literal("pending"),
      v.literal("running"),
      v.literal("verified"),
      v.literal("failed")
    ),
    updatedAt: v.number(),
    verifiedAt: v.optional(v.number()),
  }).index("by_key", ["key"]),

  dropdownOptions: defineTable({
    active: v.boolean(),
    category: v.string(),
    createdAt: v.number(),
    label: v.string(),
    sortOrder: v.number(),
    updatedAt: v.number(),
    value: v.string(),
  })
    .index("by_category", ["category"])
    .index("by_category_value", ["category", "value"]),

  eventFlows: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    jobCardId: v.id("jobCards"),
    schedule: v.optional(v.any()),
    specialRequirements: v.optional(v.string()),
    title: v.string(),
    updatedAt: v.number(),
  }).index("by_jobCardId", ["jobCardId"]),

  expenseEntries: defineTable({
    amount: v.number(),
    approvalStatus,
    approvalVersion: v.optional(v.number()),
    cardAmount: v.optional(v.number()),
    cashAmount: v.optional(v.number()),
    category: v.string(),
    // Optional client-generated idempotency key. A retried create from the same author
    // with the same key returns the first expense instead of inserting a duplicate.
    clientRef: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    currency: v.optional(expenseCurrency),
    epayAmount: v.optional(v.number()),
    expenseDate: v.optional(v.string()),
    financeReviewedAt: v.optional(v.number()),
    financeReviewedBy: v.optional(v.string()),
    financeReviewedByName: v.optional(v.string()),
    financeReviewStatus: v.optional(reviewStatus),
    jobCardId: v.optional(v.id("jobCards")),
    managerApprovedProofDigest: v.optional(v.string()),
    managerApprovedVersion: v.optional(v.number()),
    managerApproverStaffId: v.optional(v.id("staffUsers")),
    managerReviewedAt: v.optional(v.number()),
    managerReviewedBy: v.optional(v.string()),
    managerReviewedByName: v.optional(v.string()),
    managerReviewStatus: v.optional(reviewStatus),
    notes: v.optional(v.string()),
    paidBy: v.string(),
    particulars: v.optional(v.string()),
    proofAttachmentId: v.optional(v.id("attachments")),
    proofDigest: v.optional(v.string()),
    reimbursementStatus: v.union(
      v.literal("Not Submitted"),
      v.literal("Pending"),
      v.literal("Reimbursed")
    ),
    /** Why the manager or Finance rejected it; gone once it is changed or sent again. */
    rejectionReason: v.optional(v.string()),
    submittedForApprovalAt: v.optional(v.number()),
    tourManagerName: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_approvalStatus", ["approvalStatus"])
    .index("by_createdAt", ["createdAt"])
    .index("by_createdBy_and_clientRef", ["createdBy", "clientRef"])
    .index("by_managerApproverStaffId_and_managerReviewStatus", [
      "managerApproverStaffId",
      "managerReviewStatus",
    ]),

  e2eRuns: defineTable({
    completedAt: v.optional(v.number()),
    createdAt: v.number(),
    mutatedCount: v.number(),
    ownedCount: v.number(),
    runId: v.string(),
    status: v.union(v.literal("active"), v.literal("cleaning"), v.literal("complete")),
    target: v.union(v.literal("development"), v.literal("preview")),
    targetId: v.string(),
    updatedAt: v.number(),
  })
    .index("by_runId", ["runId"])
    .index("by_status_updatedAt", ["status", "updatedAt"]),

  e2eRunActors: defineTable({
    authUserId: v.string(),
    createdAt: v.number(),
    runId: v.string(),
    status: v.union(v.literal("active"), v.literal("complete")),
  })
    .index("by_authUserId_status", ["authUserId", "status"])
    .index("by_runId", ["runId"]),

  e2eOwnedRecords: defineTable({
    cleanupOrder: v.number(),
    createdAt: v.number(),
    documentId: v.string(),
    runId: v.string(),
    storageIds: v.array(v.id("_storage")),
    tableName: v.string(),
  })
    .index("by_runId_createdAt", ["runId", "createdAt"])
    .index("by_runId_cleanupOrder_createdAt", ["runId", "cleanupOrder", "createdAt"])
    .index("by_runId_tableName_documentId", ["runId", "tableName", "documentId"]),

  e2eMutatedRecords: defineTable({
    createdAt: v.number(),
    documentId: v.string(),
    originalValue: v.any(),
    runId: v.string(),
    tableName: v.string(),
  })
    .index("by_runId_createdAt", ["runId", "createdAt"])
    .index("by_runId_tableName_documentId", ["runId", "tableName", "documentId"]),

  // Citius Connect field sync. A tour manager's phone pushes each headcount stop and each
  // announcement with a client-generated id; repeated pushes upsert the same row.
  fieldHeadcountStops: defineTable({
    clientStopId: v.string(),
    // Client clock of the pushed state. An older retry never overwrites a newer push.
    clientUpdatedAt: v.optional(v.number()),
    createdAt: v.number(),
    // The tour manager's local calendar day (YYYY-MM-DD) the stop belongs to.
    day: v.string(),
    // Travelling travellers in the recorder's group (or batch) when the stop was last pushed.
    expectedTravellerIds: v.array(v.id("travellers")),
    jobCardId: v.id("jobCards"),
    label: v.string(),
    presentTravellerIds: v.array(v.id("travellers")),
    recordedByName: v.string(),
    recordedByStaffId: v.id("staffUsers"),
    startedAt: v.number(),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_day_and_startedAt", ["jobCardId", "day", "startedAt"])
    .index("by_recordedByStaffId_and_jobCardId_and_clientStopId", [
      "recordedByStaffId",
      "jobCardId",
      "clientStopId",
    ]),

  fieldAnnouncements: defineTable({
    /**
     * "trip" only when the tour manager sent it to the whole trip (every travelling traveller,
     * no group); the customer app shows organizers only these (ADR 0020).
     */
    audience: v.optional(v.literal("trip")),
    authorName: v.string(),
    authorStaffId: v.id("staffUsers"),
    body: v.string(),
    clientAnnouncementId: v.string(),
    clientUpdatedAt: v.optional(v.number()),
    createdAt: v.number(),
    jobCardId: v.id("jobCards"),
    recipientTravellerIds: v.array(v.id("travellers")),
    seenByTravellerIds: v.array(v.id("travellers")),
    sharedAt: v.number(),
    /** Written by Operations in the CRM; without it, by a tour manager in Citius Connect. */
    source: v.optional(v.literal("office")),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_sharedAt", ["jobCardId", "sharedAt"])
    .index("by_jobCardId_and_source_and_sharedAt", ["jobCardId", "source", "sharedAt"])
    .index("by_authorStaffId_and_jobCardId_and_clientAnnouncementId", [
      "authorStaffId",
      "jobCardId",
      "clientAnnouncementId",
    ]),

  // One row per passport file a tour manager opened from the field. Kept when the Job Card or
  // traveller is deleted, and only until the trip is over (owner decision, 7 Nov 2026):
  // `retainUntil` is the trip window's close, and `crm/fieldPassportAuditRetention` deletes the
  // row after it. Holds identifiers and time only, never document content. One app "open"
  // (preview then full scan, same client `openId`) shares one row (crm/fieldPassportOpenPolicy).
  fieldPassportAccessAudit: defineTable({
    accessedAt: v.number(),
    actorAuthUserId: v.string(),
    actorName: v.string(),
    actorStaffId: v.id("staffUsers"),
    jobCardId: v.id("jobCards"),
    // The app's id for one open; absent on rows written without one.
    openId: v.optional(v.string()),
    // Deletion time: one year after `tripClosesAt` (crm/fieldPassportAuditRetention).
    retainUntil: v.optional(v.number()),
    travelBatchId: v.optional(v.id("travelBatches")),
    travellerId: v.id("travellers"),
    // The trip's field passport window close when the row was last checked.
    tripClosesAt: v.optional(v.number()),
    // Which renditions this open served (empty when it served none, e.g. a PDF preview call);
    // absent on rows written before previews.
    variants: v.optional(v.array(fieldPassportVariantValidator)),
  })
    .index("by_jobCardId_and_accessedAt", ["jobCardId", "accessedAt"])
    .index("by_actorAuthUserId_and_openId_and_accessedAt", [
      "actorAuthUserId",
      "openId",
      "accessedAt",
    ])
    .index("by_retainUntil", ["retainUntil"])
    .index("by_travellerId_and_accessedAt", ["travellerId", "accessedAt"]),

  flightGroups: defineTable({
    airline: v.string(),
    arrivalDate: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    departureDate: v.string(),
    flightNumber: v.string(),
    importKey: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    name: v.string(),
    route: v.string(),
    sourceGroupIndex: v.optional(v.number()),
    sourceSheet: v.optional(v.string()),
    ticketingType: v.optional(v.string()),
    totalSeats: v.number(),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_travelBatchId", ["travelBatchId"])
    .index("by_jobCardId_and_travelBatchId", ["jobCardId", "travelBatchId"])
    .index("by_jobCardId_importKey", ["jobCardId", "importKey"])
    .index("by_createdAt", ["createdAt"]),

  flightSegments: defineTable({
    airline: v.string(),
    arriveTime: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    dateLabel: v.string(),
    departTime: v.optional(v.string()),
    destination: v.string(),
    duration: v.optional(v.string()),
    flightGroupId: v.id("flightGroups"),
    flightNumber: v.string(),
    importKey: v.string(),
    jobCardId: v.id("jobCards"),
    origin: v.string(),
    segmentIndex: v.number(),
    sourceGroupIndex: v.number(),
    sourceRowNumber: v.optional(v.number()),
    sourceSheet: v.string(),
    transit: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_flightGroupId", ["flightGroupId"])
    .index("by_jobCardId_importKey", ["jobCardId", "importKey"]),

  // Passport Name Scan (ADR 0021): the CRM's one Google account, and pending OAuth states.
  googleDriveConnections: defineTable(passportNameScanTables.googleDriveConnections).index(
    "by_key",
    ["key"]
  ),
  googleDriveOAuthStates: defineTable(passportNameScanTables.googleDriveOAuthStates).index(
    "by_stateDigest",
    ["stateDigest"]
  ),
  googleDriveRevocations: defineTable(passportNameScanTables.googleDriveRevocations).index(
    "by_exhausted_and_nextAttemptAt",
    ["exhausted", "nextAttemptAt"]
  ),

  /** Destination information, written once by staff and reused by every trip there. */
  destinationGuides: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    draft: destinationGuideContentValidator,
    /** What travellers read; absent until the first publish. */
    published: v.optional(destinationGuideContentValidator),
    publishedAt: v.optional(v.number()),
    revision: v.number(),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_updatedAt", ["updatedAt"]),

  hotels: defineTable({
    /** Shown to travellers in the customer app, with mapPlace, phone and travellerNote. */
    address: v.optional(v.string()),
    checkInDate: v.optional(v.string()),
    checkOutDate: v.optional(v.string()),
    city: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    earlyCheckIn: v.optional(v.boolean()),
    jobCardId: v.id("jobCards"),
    lateCheckout: v.optional(v.boolean()),
    mapPlace: v.optional(v.string()),
    name: v.string(),
    phone: v.optional(v.string()),
    /** For the hotel and the office only; travellers read travellerNote. */
    specialInstructions: v.optional(v.string()),
    /** The one Travel Batch that stays here; without it, the whole trip. */
    travelBatchId: v.optional(v.id("travelBatches")),
    travellerNote: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_createdAt", ["createdAt"]),

  inboundIntentRateLimits: defineTable({
    count: v.number(),
    expiresAt: v.number(),
    keyHash: v.string(),
    resetAt: v.number(),
  })
    .index("by_keyHash", ["keyHash"])
    .index("by_expiresAt", ["expiresAt"]),

  inboundQueryIntents: defineTable({
    clientName: v.string(),
    consentAt: v.number(),
    contactEmail: v.optional(v.string()),
    contactEmailNormalized: v.optional(v.string()),
    contactMobile: v.optional(v.string()),
    convertedAt: v.optional(v.number()),
    convertedQueryId: v.optional(v.string()),
    createdAt: v.number(),
    destination: v.optional(v.string()),
    dismissalReason: v.optional(
      v.union(
        v.literal("duplicate_enquiry"),
        v.literal("not_qualified"),
        v.literal("unable_to_reach")
      )
    ),
    dismissedAt: v.optional(v.number()),
    handoffEventId: v.optional(v.id("crmHandoffEvents")),
    isSynthetic: v.optional(v.boolean()),
    listSearchText: v.optional(v.string()),
    notes: v.optional(v.string()),
    paxCount: v.optional(v.number()),
    sacredBharatContext: v.optional(
      v.object({
        entryPoint: v.union(v.literal("journey_planner"), v.literal("trail")),
        templeId: v.optional(v.string()),
        trailSlug: v.optional(v.string()),
      })
    ),
    source: inboundSourceValidator,
    status: v.union(v.literal("pending"), v.literal("converted"), v.literal("dismissed")),
    submissionKeyHash: v.optional(v.string()),
    syntheticTestSessionId: v.optional(v.id("operationalControlTestSessions")),
    travelStartDate: v.optional(v.string()),
    triagedAt: v.optional(v.number()),
    triagedByStaffId: v.optional(v.id("staffUsers")),
  })
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"])
    .index("by_status_createdAt", {
      fields: ["status", "createdAt"],
    })
    .index("by_status_source_createdAt", {
      fields: ["status", "source", "createdAt"],
    })
    .index("by_contactEmailNormalized", {
      fields: ["contactEmailNormalized"],
    })
    .index("by_submissionKeyHash", ["submissionKeyHash"])
    .index("by_submissionKeyHash_createdAt", ["submissionKeyHash", "createdAt"])
    .searchIndex("search_list", {
      filterFields: ["source", "status"],
      searchField: "listSearchText",
    }),

  invoices: defineTable({
    balanceAmount: v.number(),
    createdAt: v.number(),
    createdBy: v.string(),
    dueDate: v.optional(v.string()),
    expectedAmount: v.number(),
    generatedAt: v.optional(v.number()),
    // Optional only for the widening window. Invoice writers always project
    // this value and the bounded reconciliation verifies legacy rows before
    // outstanding reads switch to the compound index.
    hasOutstandingBalance: v.optional(v.boolean()),
    invoiceNumber: v.string(),
    jobCardId: v.id("jobCards"),
    receivedAmount: v.number(),
    status: v.union(
      v.literal("Draft"),
      v.literal("Generated"),
      v.literal("Part Paid"),
      v.literal("Paid"),
      v.literal("Overdue")
    ),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"])
    .index("by_hasOutstandingBalance_and_createdAt", ["hasOutstandingBalance", "createdAt"])
    .index("by_hasOutstandingBalance_and_dueDate", ["hasOutstandingBalance", "dueDate"])
    .index("by_updatedAt", ["updatedAt"]),

  // Cashfree payment links for an invoice, made by staff (crm/paymentLinks) or by the customer who
  // pays it (customerPayments). Amounts are paise. The
  // customer's full phone and email go to Cashfree only; what is kept here cannot reach them.
  paymentLinks: defineTable({
    amountMinor: v.number(),
    clientRequestId: v.string(),
    /** Create requests that may have made the link at Cashfree. One it was too busy to read is not. */
    createAttempts: v.number(),
    createdAt: v.number(),
    createdByName: v.string(),
    createdByStaffId: v.optional(v.id("staffUsers")),
    /** Set when the customer made it: the Journey Entitlement they paid under. */
    customerEntitlementId: v.optional(v.id("customerJourneyEntitlements")),
    customerName: v.string(),
    emailHint: v.optional(v.string()),
    expiresAt: v.number(),
    idempotencyKey: v.string(),
    invoiceId: v.id("invoices"),
    jobCardId: v.id("jobCards"),
    lastAttemptAt: v.number(),
    /** Our own id for the link at Cashfree. */
    linkId: v.string(),
    notifyEmail: v.boolean(),
    notifySms: v.boolean(),
    /** Paid on the link in a currency that is not the invoice's. It is in none of the amounts below. */
    paidInOtherCurrency: v.optional(otherCurrencyValidator),
    phoneEnding: v.string(),
    purpose: v.string(),
    /** What is with Citius now: payments less refunds. The invoice holds exactly this much of it. */
    receivedMinor: v.number(),
    /**
     * A keyed digest of the full phone and email, which are not stored (lib/paymentLinkRecipient).
     * A repeated request with another one, or a row without one, is not the same request.
     */
    recipientDigest: v.optional(v.string()),
    refundedMinor: v.number(),
    status: paymentLinkStatusValidator,
    /** Where the link stood when money first decided its status, for money that turns out not to count. */
    statusBeforeMoney: v.optional(paymentLinkStatusValidator),
    /** Refunded, but not taken off the invoice, because staff had already lowered its received amount. */
    unappliedRefundMinor: v.optional(v.number()),
    updatedAt: v.number(),
    url: v.optional(v.string()),
  })
    .index("by_linkId", ["linkId"])
    .index("by_clientRequestId", ["clientRequestId"])
    .index("by_invoiceId_and_createdAt", ["invoiceId", "createdAt"])
    .index("by_invoiceId_and_status", ["invoiceId", "status"])
    .index("by_jobCardId_and_status", ["jobCardId", "status"])
    .index("by_status_and_expiresAt", ["status", "expiresAt"])
    .index("by_status_and_updatedAt", ["status", "updatedAt"])
    .index("by_unappliedRefundMinor", ["unappliedRefundMinor"])
    .index("by_createdAt", ["createdAt"]),

  // What Cashfree's signed notifications said, one row per payment, link order, refund or link
  // state, kept even when no payment link here knows it (crm/paymentLinkEvents).
  paymentLinkFacts: defineTable({
    amountMinor: v.optional(v.number()),
    automatic: v.optional(v.boolean()),
    createdAt: v.number(),
    currency: v.optional(v.string()),
    kind: v.union(
      v.literal("payment"),
      v.literal("link_order"),
      v.literal("link_status"),
      v.literal("refund")
    ),
    linkId: v.optional(v.string()),
    linkStatus: v.optional(v.union(v.literal("cancelled"), v.literal("expired"))),
    orderId: v.optional(v.string()),
    paymentId: v.optional(v.string()),
    providerKey: v.string(),
  })
    .index("by_providerKey", ["providerKey"])
    .index("by_linkId", ["linkId"])
    .index("by_orderId", ["orderId"])
    .index("by_paymentId", ["paymentId"])
    .index("by_kind_and_createdAt", ["kind", "createdAt"])
    .index("by_createdAt", ["createdAt"]),

  // Payments Cashfree took for a website order (`cit_bk_`) that no booking here had (unbookedPayments).
  // One row for each payment, and no personal data. Whether it still needs somebody is worked out when
  // it is read: a booking may carry it by now, or the money may have gone back.
  unbookedPayments: defineTable({
    /** Absent when what came was not an amount. */
    amountMinor: v.optional(v.number()),
    /** When this row was written, which is later than `paidAt`. */
    createdAt: v.number(),
    currency: v.string(),
    orderId: v.string(),
    /** When we first heard of the payment. */
    paidAt: v.number(),
    paymentId: v.string(),
  })
    .index("by_paymentId", ["paymentId"])
    .index("by_createdAt", ["createdAt"]),

  // Payments of Payment review that somebody marked as checked (crm/paymentReview). It moves no money.
  paymentReviewChecks: defineTable({
    checkedAt: v.number(),
    checkedByName: v.string(),
    checkedByStaffId: v.id("staffUsers"),
    reason: v.string(),
    /** The problem with its payments, refunds and amounts, so nothing newer is covered. */
    rowId: v.string(),
    undoneAt: v.optional(v.number()),
    undoneByName: v.optional(v.string()),
    undoneByStaffId: v.optional(v.id("staffUsers")),
  })
    .index("by_checkedAt", ["checkedAt"])
    .index("by_rowId_and_undoneAt", ["rowId", "undoneAt"]),

  // Where Payment review found something to check, so it need not read every good payment again
  // (crm/paymentReviewJob). Ids only: what is wrong is worked out from the live records.
  paymentReviewFinds: defineTable({
    lookedAt: v.number(),
    /** A booking, payment notice, invoice, link or payment without a booking, as `booking:<id>`. */
    source: v.string(),
  })
    .index("by_source", ["source"])
    .index("by_lookedAt", ["lookedAt"]),

  // How far the job of Payment review has looked, for each list it reads. Two rows: `job` moves at
  // every step, and `page` follows it once a minute, so that an open page is not read again each step.
  paymentReviewProgress: defineTable({
    /** The job has more to look at and goes on by itself. */
    goesOn: v.boolean(),
    key: v.union(v.literal("job"), v.literal("page")),
    /** By the list's name: the time and creation time of the last record looked at. */
    lists: v.record(v.string(), v.object({ at: v.number(), created: v.number() })),
    ranAt: v.number(),
  }).index("by_key", ["key"]),

  invoiceOutstandingProjectionReadiness: defineTable({
    cursor: v.union(v.string(), v.null()),
    failureCode: v.optional(v.string()),
    generation: v.number(),
    key: v.literal("invoices.outstanding.v1"),
    processed: v.number(),
    ready: v.boolean(),
    residuals: v.number(),
    stage: v.union(v.literal("backfill"), v.literal("verify"), v.literal("complete")),
    startedAt: v.number(),
    status: v.union(v.literal("running"), v.literal("complete"), v.literal("failed")),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_key", ["key"]),

  // The day plan of a trip, or of one Travel Batch. `frozen` rows are published versions and
  // never change; a target has at most one row that is not frozen, its draft (crm/dayPlans).
  itineraries: defineTable({
    changeNote: v.optional(v.union(v.string(), v.null())),
    // Written from `days` on publishing: the text the installed apps read.
    content: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    days: v.optional(v.array(dayPlanDayValidator)),
    frozen: v.boolean(),
    jobCardId: v.id("jobCards"),
    revision: v.optional(v.number()),
    title: v.string(),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
    updatedByName: v.optional(v.string()),
    version: v.number(),
    /** On a Travel Batch's newest version: when the group went back to the trip's plan. */
    withdrawnAt: v.optional(v.number()),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_travelBatchId_and_frozen_and_version", [
      "jobCardId",
      "travelBatchId",
      "frozen",
      "version",
    ]),

  commandReceipts: defineTable({
    actorKey: v.string(),
    commandId: v.string(),
    createdAt: v.number(),
    operation: v.string(),
    payloadDigest: v.string(),
    resultId: v.string(),
    targetId: v.string(),
  })
    .index("by_actorKey_operation_commandId", ["actorKey", "operation", "commandId"])
    .index("by_createdAt", ["createdAt"]),

  jobCardDeletionOperations: defineTable({
    completedAt: v.optional(v.number()),
    deletedCount: v.number(),
    failedAt: v.optional(v.number()),
    failureSummary: v.optional(v.string()),
    initiatedBy: v.string(),
    initiatedByStaffId: v.optional(v.id("staffUsers")),
    jobCardId: v.string(),
    jobCode: v.string(),
    lastProgressAt: v.number(),
    stage: v.string(),
    stageCounts: v.array(
      v.object({
        count: v.number(),
        stage: v.string(),
      })
    ),
    startedAt: v.number(),
    status: v.union(v.literal("running"), v.literal("complete"), v.literal("failed")),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_initiatedBy_startedAt", ["initiatedBy", "startedAt"]),

  jobCardDeletionWorkers: defineTable({
    completedAt: v.optional(v.number()),
    kind: v.union(v.literal("traveller"), v.literal("approval")),
    operationId: v.id("jobCardDeletionOperations"),
    status: v.union(v.literal("pending"), v.literal("running"), v.literal("complete")),
    workerKey: v.string(),
  })
    .index("by_operation_status", ["operationId", "status"])
    .index("by_operation_workerKey", ["operationId", "workerKey"]),

  jobCards: defineTable({
    airfarePerPax: v.optional(v.number()),
    // Per-trip app pilot (owner decision, 7 Nov 2026), set by crm/jobCards:setAppPilot. The tour
    // manager app (and later the customer app) shows nothing about this Job Card unless
    // enabled is true; missing means off. The Staff Workspace ignores it.
    appPilot: v.optional(
      v.object({
        changedAt: v.number(),
        changedBy: v.string(),
        changedByName: v.string(),
        enabled: v.boolean(),
      })
    ),
    approxMargin: v.optional(v.number()),
    // Derived from tourManagerAssignments (status "Assigned" with a staffId and no external
    // profile) by syncJobCardTourManagerVisibility. Grants Job Card scope to every assigned
    // staff Tour Manager, independent of the latest-wins tourManagerName.
    assignedTourManagerStaffIds: v.optional(v.array(v.id("staffUsers"))),
    clientName: v.string(),
    collaboratorStaffIds: v.optional(v.array(v.id("staffUsers"))),
    confirmedOfferId: v.optional(v.id("confirmedOffers")),
    confirmedPax: v.number(),
    contractingOwnerId: v.optional(v.string()),
    contractingOwnerName: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    destination: v.optional(v.string()),
    /** The destination page travellers read, and one line about it for this trip alone. */
    destinationGuideId: v.optional(v.id("destinationGuides")),
    destinationGuideNote: v.optional(v.string()),
    // Also derived by syncJobCardTourManagerVisibility: the app logins of external tour managers
    // with an active assignment (rows with both an external profile and a staffId). Kept apart
    // from assignedTourManagerStaffIds so an external login never ends an employee's legacy
    // name route. Missing means none.
    externalTourManagerStaffIds: v.optional(v.array(v.id("staffUsers"))),
    jobCode: v.string(),
    landCostPerPax: v.optional(v.number()),
    lastEditedAt: v.optional(v.number()),
    lastEditedBy: v.optional(v.string()),
    lastEditedByName: v.optional(v.string()),
    // Also derived by syncJobCardTourManagerVisibility: normalized names of active name-only
    // assignments (no staff identity, no external profile). Once written it replaces the
    // tourManagerName fallback, so an external tour manager's name never grants scope.
    legacyTourManagerNames: v.optional(v.array(v.string())),
    listSearchText: v.optional(v.string()),
    operationsOwnerId: v.optional(v.string()),
    operationsOwnerName: v.optional(v.string()),
    paymentTerms: v.optional(v.any()),
    preDepartureChecklist: v.optional(v.any()),
    profitPerPax: v.optional(v.number()),
    proposalId: v.optional(v.id("proposals")),
    queryId: v.optional(v.id("queries")),
    queryType: v.optional(queryTypeValidator),
    roomCount: v.optional(v.number()),
    // Sacred places passport: the places this trip visits (src/data/sacredBharat/sites.ts).
    sacredSiteIds: v.optional(v.array(v.string())),
    sellingPricePerPax: v.optional(v.number()),
    status: v.union(
      v.literal("Open"),
      v.literal("In Operations"),
      v.literal("Ready for Departure"),
      v.literal("On Tour"),
      v.literal("Closed")
    ),
    ticketingOwnerId: v.optional(v.string()),
    ticketingOwnerName: v.optional(v.string()),
    ticketingRequired: v.optional(v.boolean()),
    ticketingScope: v.optional(v.string()),
    tourManagerId: v.optional(v.id("tourManagerAssignments")),
    tourManagerName: v.optional(v.string()),
    travelBatchCount: v.optional(v.number()),
    travelBatchSummaries: v.optional(v.array(travelBatchSummaryTransitionValidator)),
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
    /**
     * When its end last came earlier, or was set (`tripEndMark`): the passport clean up waits 14 days,
     * because it may be a typing mistake. Absent on rows from before.
     */
    tripEndMovedAt: v.optional(v.number()),
    updatedAt: v.number(),
    visaCostPerPax: v.optional(v.number()),
  })
    .index("by_jobCode", ["jobCode"])
    .index("by_queryId", ["queryId"])
    .index("by_proposalId", ["proposalId"])
    .index("by_destinationGuideId_and_travelStartDate", ["destinationGuideId", "travelStartDate"])
    .index("by_createdBy", ["createdBy"])
    .index("by_contractingOwnerId", ["contractingOwnerId"])
    .index("by_operationsOwnerId", ["operationsOwnerId"])
    .index("by_ticketingOwnerId", ["ticketingOwnerId"])
    .index("by_status", ["status"])
    // The open Job Cards of one person, and those that name an owner without an id.
    .index("by_contractingOwnerId_and_status_and_name", [
      "contractingOwnerId",
      "status",
      "contractingOwnerName",
    ])
    .index("by_operationsOwnerId_and_status_and_name", [
      "operationsOwnerId",
      "status",
      "operationsOwnerName",
    ])
    .index("by_ticketingOwnerId_and_status_and_name", [
      "ticketingOwnerId",
      "status",
      "ticketingOwnerName",
    ])
    .index("by_createdAt", ["createdAt"])
    .index("by_travelStartDate", ["travelStartDate"])
    .index("by_travelEndDate", ["travelEndDate"])
    .searchIndex("search_list", { searchField: "listSearchText" }),

  travelerFeedbackRequests: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    createdByStaffId: v.optional(v.id("staffUsers")),
    expiresAt: v.number(),
    formWindowCount: v.optional(v.number()),
    formWindowStartedAt: v.optional(v.number()),
    jobCardId: v.id("jobCards"),
    photoWindowCount: v.optional(v.number()),
    photoWindowStartedAt: v.optional(v.number()),
    publicTripLabel: v.string(),
    responseCount: v.number(),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.string()),
    /** "app": the Job Card's one request for signed-in travellers. No link opens it. */
    source: v.optional(v.literal("app")),
    submissionWindowCount: v.optional(v.number()),
    submissionWindowStartedAt: v.optional(v.number()),
    tokenHash: v.string(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_source", ["jobCardId", "source"])
    .index("by_tokenHash", ["tokenHash"])
    .index("by_createdBy_and_createdAt", ["createdBy", "createdAt"])
    .index("by_revokedBy_and_revokedAt", ["revokedBy", "revokedAt"]),

  travelerFeedbackResponses: defineTable({
    comments: travelerCommentsValidator,
    createdAt: v.number(),
    jobCardId: v.id("jobCards"),
    payloadHash: v.string(),
    photoCount: v.number(),
    requestId: v.id("travelerFeedbackRequests"),
    respondentEmail: v.string(),
    respondentName: v.string(),
    responseTokenHash: v.string(),
    /** The account that sent it from the app, so deleting the account finds it (ADR 0019). */
    sentByAuthUserId: v.optional(v.string()),
    source: v.optional(v.literal("app")),
    travellerId: v.optional(v.id("travellers")),
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_requestId", ["requestId"])
    .index("by_responseTokenHash", ["responseTokenHash"])
    .index("by_sentByAuthUserId", ["sentByAuthUserId"])
    .index("by_travellerId", ["travellerId"]),

  travelerFeedbackPhotos: defineTable({
    category: postTourCategoryValidator,
    contentDigest: v.optional(v.string()),
    createdAt: v.number(),
    fileName: v.string(),
    fileSize: v.number(),
    jobCardId: v.id("jobCards"),
    mimeType: v.string(),
    requestId: v.id("travelerFeedbackRequests"),
    responseId: v.id("travelerFeedbackResponses"),
    storageId: v.id("_storage"),
    thumbnailStorageId: v.id("_storage"),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_responseId", ["responseId"])
    .index("by_responseId_contentDigest", ["responseId", "contentDigest"])
    .index("by_requestId", ["requestId"])
    .index("by_storageId", ["storageId"])
    .index("by_thumbnailStorageId", ["thumbnailStorageId"]),

  postTourReports: defineTable({
    archivedAt: v.optional(v.number()),
    archivedByStaffId: v.optional(v.id("staffUsers")),
    content: postTourReportContentValidator,
    createdAt: v.number(),
    createdByName: v.string(),
    createdByStaffId: v.id("staffUsers"),
    jobCardId: v.id("jobCards"),
    previousStatus: v.optional(v.union(v.literal("draft"), v.literal("submitted"))),
    revision: v.number(),
    status: v.union(v.literal("draft"), v.literal("submitted"), v.literal("archived")),
    submissionAlertsCancelled: v.optional(v.boolean()),
    submittedAt: v.optional(v.number()),
    submittedByName: v.optional(v.string()),
    submittedByStaffId: v.optional(v.id("staffUsers")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_status", ["jobCardId", "status"]),

  postTourFeedback: defineTable({
    authorAuthUserId: v.string(),
    authorName: v.string(),
    authorStaffId: v.id("staffUsers"),
    category: postTourCategoryValidator,
    comment: v.string(),
    createdAt: v.number(),
    jobCardId: v.id("jobCards"),
    lastEditedBy: v.optional(v.string()),
    lastEditedByName: v.optional(v.string()),
    updatedAt: v.number(),
    vendorName: v.string(),
    vendorRating: postTourRatingValidator,
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_createdAt", ["createdAt"]),

  postTourFeedbackPhotos: defineTable({
    createdAt: v.number(),
    feedbackId: v.id("postTourFeedback"),
    fileName: v.string(),
    fileSize: v.number(),
    jobCardId: v.id("jobCards"),
    mimeType: v.string(),
    storageId: v.id("_storage"),
    thumbnailStorageId: v.id("_storage"),
    uploadedBy: v.string(),
  })
    .index("by_feedbackId", ["feedbackId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_storageId", ["storageId"])
    .index("by_thumbnailStorageId", ["thumbnailStorageId"]),

  mealPreferences: defineTable({
    createdAt: v.number(),
    flightMealCode: v.optional(v.string()),
    foodPreference,
    notes: v.optional(v.string()),
    ticketId: v.optional(v.id("tickets")),
    travellerId: v.id("travellers"),
    updatedAt: v.number(),
  }).index("by_travellerId", ["travellerId"]),

  // Private work queue. Only internal functions read addresses and frozen messages.
  // Public delivery summaries remain in the opaque delivery ledger.
  notificationEmailOutbox: defineTable(notificationEmailOutboxFields)
    .index("by_deliveryKey", ["idempotencyKey"])
    .index("by_eventId", ["eventId"]),

  // Privacy-safe per-recipient delivery state for CRM email. Recipient
  // addresses are never stored here; the hash is derived from the provider
  // idempotency key and is only useful for distinguishing failed recipients.
  notificationEmailDeliveries: defineTable({
    attempts: v.number(),
    createdAt: v.number(),
    eventId: v.string(),
    failureCode: v.optional(v.string()),
    failureCountedStartedAt: v.optional(v.number()),
    idempotencyKey: v.string(),
    /** As on the job: an attempt got no clear answer. */
    mayHaveArrived: v.optional(v.boolean()),
    providerStatus: v.optional(v.number()),
    recipientHash: v.string(),
    sentAt: v.optional(v.number()),
    status: v.union(
      v.literal("queued"),
      v.literal("sending"),
      v.literal("retrying"),
      v.literal("sent"),
      v.literal("skipped"),
      v.literal("exhausted")
    ),
    summaryProjectedEventId: v.optional(v.string()),
    summaryProjectedStatus: v.optional(
      v.union(
        v.literal("queued"),
        v.literal("sending"),
        v.literal("retrying"),
        v.literal("sent"),
        v.literal("skipped"),
        v.literal("exhausted")
      )
    ),
    updatedAt: v.number(),
  })
    .index("by_deliveryKey", ["idempotencyKey"])
    .index("by_eventId", ["eventId"])
    .index("by_status_updatedAt", ["status", "updatedAt"])
    .index("by_updatedAt", ["updatedAt"]),

  // Exact, privacy-safe aggregate for Activity. Legacy delivery rows are
  // projected by a bounded backfill before the readiness row becomes ready.
  notificationEmailEventSummaries: defineTable({
    eventId: v.string(),
    exhausted: v.number(),
    queued: v.number(),
    retrying: v.number(),
    sending: v.number(),
    sent: v.number(),
    skipped: v.number(),
    total: v.number(),
    updatedAt: v.number(),
  })
    .index("by_eventId", ["eventId"])
    .index("by_updatedAt", ["updatedAt"]),

  // Authorization-safe origin for email events that may not have a matching
  // bell row. This stores staff identities only; recipient email addresses and
  // provider payloads remain outside the CRM ledger.
  notificationEmailEventOrigins: defineTable({
    audienceStaffIds: v.array(v.id("staffUsers")),
    audienceUserIds: v.array(v.string()),
    createdAt: v.number(),
    entityId: v.optional(v.string()),
    entityType: v.optional(v.string()),
    eventId: v.string(),
    label: v.string(),
  })
    .index("by_eventId", ["eventId"])
    .index("by_createdAt", ["createdAt"]),

  notificationEmailSummaryReadiness: defineTable({
    failureCode: v.optional(v.string()),
    generation: v.number(),
    key: v.string(),
    ready: v.boolean(),
    residuals: v.number(),
    scanned: v.number(),
    stage: v.union(v.literal("backfill"), v.literal("verify"), v.literal("complete")),
    startedAt: v.number(),
    status: v.union(v.literal("running"), v.literal("complete"), v.literal("failed")),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_key", ["key"]),

  // Per-person navigation acknowledgement is independent of inbox read state.
  portalNavigationActivity: defineTable({
    href: v.string(),
    notificationId: v.id("notifications"),
    seenAt: v.optional(v.number()),
    staffId: v.id("staffUsers"),
    updatedAt: v.number(),
  })
    .index("by_staffId_and_href", ["staffId", "href"])
    .index("by_notificationId", ["notificationId"]),

  notifications: defineTable({
    body: v.string(),
    createdAt: v.number(),
    entityId: v.optional(v.string()),
    entityType: v.optional(v.string()),
    projectionTargetKey: v.optional(v.string()),
    projectionVersion: v.optional(v.number()),
    readAt: v.optional(v.number()),
    recipientRole: v.optional(staffRoleValidator),
    recipientStaffId: v.optional(v.id("staffUsers")),
    recipientUserId: v.optional(v.string()),
    title: v.string(),
  })
    .index("by_recipientStaffId", ["recipientStaffId"])
    .index("by_recipientStaffId_createdAt", ["recipientStaffId", "createdAt"])
    .index("by_recipientUserId", ["recipientUserId"])
    .index("by_recipientRole", ["recipientRole"])
    .index("by_entity", ["entityType", "entityId"])
    .index("by_createdAt", ["createdAt"])
    .index("by_recipientUserId_createdAt", ["recipientUserId", "createdAt"])
    .index("by_recipientRole_createdAt", ["recipientRole", "createdAt"]),

  operationalControlAuditEvents: defineTable({
    action: v.union(
      v.literal("global_set"),
      v.literal("global_rollback"),
      v.literal("test_created"),
      v.literal("test_revoked"),
      v.literal("change_set_applied"),
      v.literal("change_set_restoration_failed"),
      v.literal("change_set_restored"),
      v.literal("change_set_undone"),
      v.literal("catalog_migrated"),
      v.literal("plane_activated")
    ),
    actorId: v.string(),
    actorName: v.string(),
    after: v.optional(
      v.object({
        expiresAt: v.optional(v.number()),
        state: v.union(
          v.literal("default"),
          v.literal("enabled"),
          v.literal("disabled"),
          v.literal("safe_default")
        ),
      })
    ),
    before: v.optional(
      v.object({
        expiresAt: v.optional(v.number()),
        state: v.union(
          v.literal("default"),
          v.literal("enabled"),
          v.literal("disabled"),
          v.literal("safe_default")
        ),
      })
    ),
    changeSetId: v.optional(v.id("operationalControlChangeSets")),
    commandId: v.string(),
    controlKey: v.optional(v.string()),
    createdAt: v.number(),
    initializedControlKeys: v.optional(v.array(v.string())),
    reason: v.string(),
    revision: v.optional(v.number()),
    rollbackOfAuditEventId: v.optional(v.id("operationalControlAuditEvents")),
    targetDeployment: v.optional(v.string()),
    targetEnvironment: v.optional(v.string()),
    targetRevision: v.optional(v.string()),
    testAfter: v.optional(
      v.union(
        v.object({ status: v.literal("absent") }),
        v.object({
          expiresAt: v.number(),
          overrideCount: v.number(),
          scope: v.literal("inbound_contact"),
          status: v.union(v.literal("active"), v.literal("revoked")),
        })
      )
    ),
    testBefore: v.optional(
      v.union(
        v.object({ status: v.literal("absent") }),
        v.object({
          expiresAt: v.number(),
          overrideCount: v.number(),
          scope: v.literal("inbound_contact"),
          status: v.union(v.literal("active"), v.literal("revoked")),
        })
      )
    ),
    testSessionId: v.optional(v.id("operationalControlTestSessions")),
  })
    .index("by_commandId", ["commandId"])
    .index("by_controlKey_createdAt", ["controlKey", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_testSessionId_createdAt", ["testSessionId", "createdAt"]),

  operationalControlStates: defineTable({
    changeSetId: v.optional(v.id("operationalControlChangeSets")),
    expiresAt: v.optional(v.number()),
    key: v.string(),
    reason: v.string(),
    revision: v.number(),
    state: v.union(
      v.literal("default"),
      v.literal("enabled"),
      v.literal("disabled"),
      v.literal("safe_default")
    ),
    updatedAt: v.number(),
    updatedBy: v.string(),
    updatedByName: v.string(),
  }).index("by_key", ["key"]),

  operationalControlChangeSets: defineTable({
    appliedAt: v.number(),
    appliedBy: v.string(),
    appliedByName: v.string(),
    auditEventId: v.id("operationalControlAuditEvents"),
    changes: v.array(
      v.object({
        after: v.object({
          state: v.union(v.literal("default"), v.literal("enabled"), v.literal("disabled")),
        }),
        appliedRevision: v.number(),
        before: v.object({
          expiresAt: v.optional(v.number()),
          state: v.union(
            v.literal("default"),
            v.literal("enabled"),
            v.literal("disabled"),
            v.literal("safe_default")
          ),
        }),
        beforeChangeSetId: v.optional(v.id("operationalControlChangeSets")),
        beforeRevision: v.number(),
        key: v.string(),
      })
    ),
    commandId: v.string(),
    reason: v.string(),
    resolutionReason: v.optional(v.string()),
    resolvedByName: v.optional(v.string()),
    restorationAt: v.optional(v.number()),
    restorationAuditEventId: v.optional(v.id("operationalControlAuditEvents")),
    restorationFailure: v.optional(v.string()),
    restoredAt: v.optional(v.number()),
    scheduledRestorationId: v.optional(v.id("_scheduled_functions")),
    status: v.union(
      v.literal("applied"),
      v.literal("restoration_failed"),
      v.literal("restored"),
      v.literal("undone")
    ),
    targetDeployment: v.string(),
    targetEnvironment: v.string(),
    targetRevision: v.string(),
    undoCommandId: v.optional(v.string()),
  })
    .index("by_commandId", ["commandId"])
    .index("by_appliedAt", ["appliedAt"])
    .index("by_status_restorationAt", ["status", "restorationAt"]),

  operationalControlPlaneState: defineTable({
    activatedAt: v.number(),
    activatedBy: v.string(),
    activatedByName: v.string(),
    key: v.literal("global"),
    reason: v.string(),
    revision: v.number(),
  }).index("by_key", ["key"]),

  // Compatibility-only storage for legacy isolated-test evidence. Runtime
  // creation and enforcement have been retired; the table remains readable
  // until a later verified contraction can remove existing rows safely.
  operationalControlTestSessions: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    createdByName: v.string(),
    expiresAt: v.number(),
    overrides: v.array(
      v.object({
        key: v.string(),
        state: v.union(v.literal("enabled"), v.literal("disabled")),
      })
    ),
    reason: v.string(),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.string()),
    scope: v.literal("inbound_contact"),
    tokenHash: v.string(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_expiresAt", ["expiresAt"]),

  operationalEffectReceipts: defineTable(operationalEffectReceiptFields)
    .index("by_effectId", ["effectId"])
    .index("by_controlKey_createdAt", ["controlKey", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_entity", ["entityType", "entityId"]),

  productionTestRuns: defineTable({
    actorId: v.string(),
    actorName: v.string(),
    commandId: v.string(),
    completedAt: v.optional(v.number()),
    note: v.optional(v.string()),
    recipeIds: v.array(productionTestRecipeIdValidator),
    results: v.optional(
      v.array(
        v.object({
          cleanup: v.union(v.literal("failed"), v.literal("passed")),
          detail: v.string(),
          durationMs: v.number(),
          label: v.string(),
          recipeId: productionTestRecipeIdValidator,
          recordedEffects: v.array(v.string()),
          status: v.union(v.literal("failed"), v.literal("passed"), v.literal("skipped")),
          steps: v.array(
            v.object({
              detail: v.string(),
              id: v.string(),
              label: v.string(),
              status: v.union(v.literal("failed"), v.literal("passed"), v.literal("skipped")),
            })
          ),
        })
      )
    ),
    startedAt: v.number(),
    status: v.union(v.literal("failed"), v.literal("passed"), v.literal("running")),
    targetDeployment: v.string(),
    targetEnvironment: v.string(),
    targetRevision: v.string(),
  })
    .index("by_commandId", ["commandId"])
    .index("by_completedAt", ["completedAt"])
    .index("by_actorId_status", ["actorId", "status"]),

  notificationReads: defineTable({
    authUserId: v.optional(v.string()),
    notificationId: v.id("notifications"),
    projectionIdentityKey: v.optional(v.string()),
    projectionTargetKey: v.optional(v.string()),
    projectionVersion: v.optional(v.number()),
    readAt: v.number(),
    staffId: v.optional(v.id("staffUsers")),
  })
    .index("by_notificationId", ["notificationId"])
    .index("by_notification_staff", ["notificationId", "staffId"])
    .index("by_notification_user", ["notificationId", "authUserId"])
    .index("by_staffId", ["staffId"])
    .index("by_authUserId", ["authUserId"]),

  notificationTargetCounts: defineTable({
    key: v.string(),
    total: v.number(),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_key", ["key"]),

  notificationReadTargetCounts: defineTable({
    identityKey: v.string(),
    key: v.string(),
    readCount: v.number(),
    targetKey: v.string(),
    updatedAt: v.number(),
    version: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_identityKey", ["identityKey"]),

  notificationUnreadProjectionReadiness: defineTable({
    failureCode: v.optional(v.string()),
    generation: v.number(),
    key: v.string(),
    ready: v.boolean(),
    residuals: v.number(),
    scanned: v.number(),
    stage: v.union(
      v.literal("notifications"),
      v.literal("receipts"),
      v.literal("verifyNotifications"),
      v.literal("verifyReceipts"),
      v.literal("complete")
    ),
    startedAt: v.number(),
    status: v.union(v.literal("running"), v.literal("complete"), v.literal("failed")),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_key", ["key"]),

  offices: defineTable({
    active: v.boolean(),
    city: v.optional(v.string()),
    code: v.string(),
    createdAt: v.number(),
    name: v.string(),
    updatedAt: v.number(),
  }).index("by_code", ["code"]),

  officeCheckInAudit: defineTable(officeCheckInTables.officeCheckInAudit)
    .index("by_checkInId", ["checkInId"])
    .index("by_officeId_and_at", ["officeId", "at"])
    .index("by_at", ["at"]),

  officeCheckInRules: defineTable(officeCheckInTables.officeCheckInRules).index("by_officeId", [
    "officeId",
  ]),

  officeCheckInPresses: defineTable(officeCheckInTables.officeCheckInPresses)
    .index("by_staffId_and_action_and_pressId", ["staffId", "action", "pressId"])
    .index("by_checkInId", ["checkInId"])
    .index("by_createdAt", ["createdAt"]),

  officeCheckIns: defineTable(officeCheckInTables.officeCheckIns)
    .index("by_staffId_and_workDate", ["staffId", "workDate"])
    .index("by_officeId_and_workDate", ["officeId", "workDate"])
    .index("by_workDate", ["workDate"]),

  passportDetails: defineTable({
    checkedAt: v.optional(v.number()),
    checkedBy: v.optional(v.id("staffUsers")),
    // Their name at the decision, for when their staff record is gone.
    checkedByName: v.optional(v.string()),
    // The staff check (ADR 0022). No status is pending; any change of the details, the scan or the
    // traveller's name clears the decision, and `checkRevision` grows with every change.
    checkReason: v.optional(passportCorrectionReasonValidator),
    checkRevision: v.optional(v.number()),
    checkStatus: v.optional(passportCheckDecisionValidator),
    checkWarnings: v.optional(v.array(passportDetailWarningValidator)),
    createdAt: v.number(),
    createdBy: v.string(),
    // The scan in Google Drive that these details were read from (ADR 0022). It goes with them.
    driveFileId: v.optional(v.string()),
    encryptedPayload: v.string(),
    expiryDate: v.optional(v.string()),
    fileName: v.optional(v.string()),
    // The `updatedAt` of the last upload's own write: any later write moves the other one on.
    importedAt: v.optional(v.number()),
    lastFour: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    passportNumberHash: v.optional(v.string()),
    status: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    travellerId: v.id("travellers"),
    updatedAt: v.number(),
    /**
     * Somebody noted that the visa desk checked this passport, which ends soon after the trip. It counts
     * only for the `revision` it names: a write that leaves number and dates alone takes it along, and
     * every other one ends it. It says nothing of the staff check above.
     */
    visaDesk: v.optional(
      v.object({
        at: v.number(),
        by: v.id("staffUsers"),
        byName: v.string(),
        revision: v.number(),
      })
    ),
  })
    .index("by_travellerId", ["travellerId"])
    .index("by_passportNumberHash", ["passportNumberHash"])
    .index("by_lastFour", ["lastFour"])
    .index("by_storageId", ["storageId"]),

  // Passport Name Scan (ADR 0021, ADR 0022): names read from a Drive folder, and the other
  // passport fields as ciphertext until staff review the row. Purged 90 days after the
  // trip, as passport scans are.
  passportNameScanApplications: defineTable(passportNameScanTables.passportNameScanApplications)
    .index("by_resultId", ["resultId"])
    .index("by_runId", ["runId"])
    .index("by_jobCardId_and_travellerId", ["jobCardId", "travellerId"]),
  passportNameScanFolderBindings: defineTable(passportNameScanTables.passportNameScanFolderBindings)
    .index("by_folderId", ["folderId"])
    .index("by_jobCardId", ["jobCardId"]),
  passportNameScanResults: defineTable(passportNameScanTables.passportNameScanResults)
    .index("by_runId_and_driveFileId", ["runId", "driveFileId"])
    .index("by_runId_and_ocrStatus", ["runId", "ocrStatus"])
    .index("by_jobCardId", ["jobCardId"]),
  passportNameScanRuns: defineTable(passportNameScanTables.passportNameScanRuns)
    .index("by_jobCardId_and_folderId", ["jobCardId", "folderId"])
    .index("by_jobCardId_and_status", ["jobCardId", "status"])
    .index("by_jobCardId_and_startedAt", ["jobCardId", "startedAt"]),
  passportNameScanTempDocs: defineTable(passportNameScanTables.passportNameScanTempDocs)
    .index("by_driveFileId", ["driveFileId"])
    .index("by_runId", ["runId"])
    .index("by_accountEmail_and_exhausted_and_nextAttemptAt", [
      "accountEmail",
      "exhausted",
      "nextAttemptAt",
    ]),

  // Trip passports (ADR 0023): the Job Card's Drive folder, the drops into it and each file until a
  // traveller has it. Purged with the folder 90 days after the trip.
  tripPassportDriveDeletions: defineTable(tripPassportTables.tripPassportDriveDeletions)
    .index("by_driveFileId", ["driveFileId"])
    .index("by_accountEmail_and_exhausted_and_nextAttemptAt", [
      "accountEmail",
      "exhausted",
      "nextAttemptAt",
    ]),
  tripPassportDrops: defineTable(tripPassportTables.tripPassportDrops)
    .index("by_jobCardId", ["jobCardId"])
    .index("by_createdBy_and_clientDropId", ["createdBy", "clientDropId"])
    .index("by_sealedAt_and_lastActivityAt", ["sealedAt", "lastActivityAt"]),
  tripPassportFiles: defineTable(tripPassportTables.tripPassportFiles)
    .index("by_dropId", ["dropId"])
    .index("by_dueAt", ["dueAt"])
    .index("by_driveFileId", ["driveFileId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_contentHash", ["jobCardId", "contentHash"])
    .index("by_jobCardId_and_status", ["jobCardId", "status"])
    .index("by_storageId", ["storageId"])
    .index("by_travellerId", ["travellerId"]),
  tripPassportFolders: defineTable(tripPassportTables.tripPassportFolders)
    .index("by_folderId", ["folderId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_nextAttemptAt", ["nextAttemptAt"])
    .index("by_accountEmail_and_status", ["accountEmail", "status"]),
  tripPassportLanes: defineTable(tripPassportTables.tripPassportLanes).index("by_lane", ["lane"]),
  tripPassportTrips: defineTable(tripPassportTables.tripPassportTrips).index("by_jobCardId", [
    "jobCardId",
  ]),

  paymentTerms: defineTable({
    createdAt: v.number(),
    label: v.string(),
    maxAdvancePercent: v.number(),
    minAdvancePercent: v.number(),
    queryType: queryTypeValidator,
    updatedAt: v.number(),
  }).index("by_queryType", ["queryType"]),

  pnrs: defineTable({
    airline: v.string(),
    createdAt: v.number(),
    createdBy: v.string(),
    fareType: v.optional(v.string()),
    flightGroupId: v.optional(v.id("flightGroups")),
    issuedSeats: v.number(),
    jobCardId: v.id("jobCards"),
    pnrCode: v.string(),
    route: v.string(),
    status: v.optional(v.string()),
    totalSeats: v.number(),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_flightGroupId", ["jobCardId", "flightGroupId"])
    .index("by_pnrCode", ["pnrCode"])
    .index("by_createdAt", ["createdAt"]),

  portalSavedViews: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    filterState: v.any(),
    isFavorite: v.boolean(),
    isPinnedToDashboard: v.boolean(),
    name: v.string(),
    ownerAuthUserId: v.optional(v.string()),
    ownerStaffId: v.optional(v.id("staffUsers")),
    pathname: v.string(),
    sharedRole: v.optional(staffRoleValidator),
    updatedAt: v.number(),
    view: v.string(),
  })
    .index("by_ownerAuthUserId", ["ownerAuthUserId"])
    .index("by_sharedRole", ["sharedRole"])
    .index("by_view", ["view"])
    .index("by_createdBy", ["createdBy"]),

  // Columns, order and sorting of a staff table under a name: one person's, or a role's.
  portalTableLayouts: defineTable({
    columns: v.array(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    hidden: v.array(v.string()),
    name: v.string(),
    ownerAuthUserId: v.optional(v.string()),
    sharedRole: v.optional(staffRoleValidator),
    sort: v.optional(
      v.object({
        columnId: v.string(),
        direction: v.union(v.literal("asc"), v.literal("desc")),
      })
    ),
    tableId: v.string(),
    updatedAt: v.number(),
  })
    .index("by_ownerAuthUserId_and_tableId", ["ownerAuthUserId", "tableId"])
    .index("by_sharedRole_and_tableId", ["sharedRole", "tableId"]),

  portalFileDownloadRateLimits: defineTable({
    authUserId: v.string(),
    count: v.number(),
    expiresAt: v.number(),
    startedAt: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_expiresAt", ["expiresAt"]),

  // A single daily nudge run advances through bounded pages. Keeping the
  // cursor and counters in a row makes retries resumable and prevents a
  // cron invocation from collecting every CRM table in one transaction.
  portalWorkflowNudgeRuns: defineTable({
    checked: v.number(),
    consecutiveFailedRuns: v.optional(v.number()),
    continuationToken: v.optional(v.number()),
    cursor: v.union(v.string(), v.null()),
    failedAt: v.optional(v.number()),
    failureCode: v.optional(v.string()),
    failureCountedStartedAt: v.optional(v.number()),
    failureKind: v.optional(
      v.union(v.literal("deterministic"), v.literal("stale"), v.literal("transient"))
    ),
    failureMessage: v.optional(v.string()),
    key: v.string(),
    lastRetryAt: v.optional(v.number()),
    previousFailedAt: v.optional(v.number()),
    previousFailureCode: v.optional(v.string()),
    previousFailureKind: v.optional(
      v.union(v.literal("deterministic"), v.literal("stale"), v.literal("transient"))
    ),
    referenceNow: v.number(),
    retryCount: v.optional(v.number()),
    sent: v.number(),
    stage: v.union(
      v.literal("queries"),
      v.literal("jobCards"),
      v.literal("travellers"),
      v.literal("tickets"),
      v.literal("invoices"),
      v.literal("complete")
    ),
    staleAt: v.optional(v.number()),
    startedAt: v.number(),
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("stale")
    ),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  portalWorkflowRuleRuns: defineTable({
    entityId: v.string(),
    entityType: v.string(),
    lastTriggeredAt: v.number(),
    ruleKey: v.string(),
  })
    .index("by_ruleKey", ["ruleKey"])
    .index("by_entity", ["entityType", "entityId"])
    .index("by_rule_entity", ["ruleKey", "entityType", "entityId"]),

  portalWorkflowRules: defineTable({
    createdAt: v.number(),
    enabled: v.boolean(),
    key: v.string(),
    recipientRole: v.optional(staffRoleValidator),
    thresholdHours: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  proposalAttachments: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    /** Written in Commercial Files. */
    note: v.optional(v.string()),
    orderId: v.optional(v.string()),
    proposalId: v.id("proposals"),
    storageId: v.id("_storage"),
  })
    .index("by_proposalId", ["proposalId"])
    .index("by_proposalId_and_createdAt_and_orderId", ["proposalId", "createdAt", "orderId"])
    .index("by_storageId", ["storageId"]),

  proposalAttachmentSummaryReadiness: defineTable({
    generation: v.number(),
    key: v.string(),
    ready: v.boolean(),
    reconciling: v.boolean(),
    startedAt: v.number(),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_key", ["key"]),

  proposalQueryLinks: defineTable({
    clientName: v.optional(v.string()),
    contractingOwnerId: v.optional(v.string()),
    contractingOwnerName: v.optional(v.string()),
    contractingOwnerNameNormalized: v.optional(v.string()),
    contractingStatus: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    handedOffAt: v.optional(v.number()),
    handedOffRevision: v.optional(v.number()),
    paxCount: v.optional(v.number()),
    proposalId: v.id("proposals"),
    queryCode: v.optional(v.string()),
    queryCreatedBy: v.optional(v.string()),
    queryId: v.id("queries"),
    queryType: v.optional(v.string()),
    revisionRequestedAt: v.optional(v.number()),
    salesOwnerId: v.optional(v.string()),
    salesOwnerName: v.optional(v.string()),
    salesOwnerNameNormalized: v.optional(v.string()),
    salesStatus: v.optional(v.string()),
    ticketingOwnerId: v.optional(v.string()),
    ticketingOwnerName: v.optional(v.string()),
    ticketingOwnerNameNormalized: v.optional(v.string()),
    ticketingScope: v.optional(v.string()),
  })
    .index("by_proposalId", ["proposalId"])
    .index("by_queryId", ["queryId"])
    .index("by_proposalId_and_queryId", ["proposalId", "queryId"])
    .index("by_proposalId_and_queryType", {
      fields: ["proposalId", "queryType"],
    })
    .index("by_proposalId_and_queryCreatedBy", {
      fields: ["proposalId", "queryCreatedBy"],
    })
    .index("by_proposalId_and_salesOwnerId", {
      fields: ["proposalId", "salesOwnerId"],
    })
    .index("by_proposalId_and_contractingOwnerId", {
      fields: ["proposalId", "contractingOwnerId"],
    })
    .index("by_proposalId_and_ticketingOwnerId", {
      fields: ["proposalId", "ticketingOwnerId"],
    })
    .index("by_proposalId_and_salesOwnerName", {
      fields: ["proposalId", "salesOwnerNameNormalized"],
    })
    .index("by_proposalId_and_contractingOwnerName", {
      fields: ["proposalId", "contractingOwnerNameNormalized"],
    })
    .index("by_proposalId_and_ticketingOwnerName", {
      fields: ["proposalId", "ticketingOwnerNameNormalized"],
    })
    .index("by_proposalId_and_salesStatus", {
      fields: ["proposalId", "salesStatus"],
    })
    .index("by_proposalId_and_contractingStatus", {
      fields: ["proposalId", "contractingStatus"],
    })
    .index("by_proposal_type_createdBy", {
      fields: ["proposalId", "queryType", "queryCreatedBy"],
    })
    .index("by_proposal_type_salesOwnerId", {
      fields: ["proposalId", "queryType", "salesOwnerId"],
    })
    .index("by_proposal_type_contractingOwnerId", {
      fields: ["proposalId", "queryType", "contractingOwnerId"],
    })
    .index("by_proposal_type_ticketingOwnerId", {
      fields: ["proposalId", "queryType", "ticketingOwnerId"],
    })
    .index("by_proposal_type_salesOwnerName", {
      fields: ["proposalId", "queryType", "salesOwnerNameNormalized"],
    })
    .index("by_proposal_type_contractingOwnerName", {
      fields: ["proposalId", "queryType", "contractingOwnerNameNormalized"],
    })
    .index("by_proposal_type_ticketingOwnerName", {
      fields: ["proposalId", "queryType", "ticketingOwnerNameNormalized"],
    }),

  proposalQueryHandoffs: defineTable({
    airfarePerPax: v.number(),
    clientName: v.string(),
    commandId: v.string(),
    costPrice: v.number(),
    handedOffAt: v.number(),
    handedOffBy: v.string(),
    itinerarySummary: v.string(),
    landCostPerPax: v.number(),
    proposalCode: v.string(),
    proposalId: v.id("proposals"),
    proposalRevision: v.number(),
    queryId: v.id("queries"),
    sellingPrice: v.number(),
    taxRate: v.optional(v.number()),
    visaCostPerPax: v.number(),
  })
    .index("by_proposalId_queryId_revision", ["proposalId", "queryId", "proposalRevision"])
    .index("by_queryId_handedOffAt", ["queryId", "handedOffAt"]),

  proposals: defineTable({
    airfarePerPax: v.optional(v.number()),
    attachmentCount: v.optional(v.number()),
    attachmentPreview: v.optional(
      v.array(
        v.object({
          createdAt: v.number(),
          fileName: v.string(),
          fileSize: v.number(),
          id: v.id("proposalAttachments"),
          mimeType: v.string(),
        })
      )
    ),
    attachmentSummaryGeneration: v.optional(v.number()),
    attachmentSummaryState: v.optional(
      v.union(v.literal("pending"), v.literal("reconciling"), v.literal("ready"))
    ),
    attachmentSummaryVersion: v.optional(v.number()),
    clientName: v.string(),
    collaboratorStaffIds: v.optional(v.array(v.id("staffUsers"))),
    costPrice: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.string(),
    finalizedPdfFileName: v.optional(v.string()),
    finalizedPdfStorageId: v.optional(v.id("_storage")),
    finalizedPdfUploadedAt: v.optional(v.number()),
    finalizedPdfUploadedBy: v.optional(v.string()),
    itinerarySummary: v.optional(v.string()),
    landCostPerPax: v.optional(v.number()),
    lastEditedAt: v.optional(v.number()),
    lastEditedBy: v.optional(v.string()),
    lastEditedByName: v.optional(v.string()),
    linkedQueryCount: v.optional(v.number()),
    linkedQueryPreview: v.optional(
      v.array(
        v.object({
          clientName: v.string(),
          contractingOwnerId: v.string(),
          contractingOwnerName: v.string(),
          contractingOwnerNameNormalized: v.optional(v.string()),
          contractingStatus: v.string(),
          paxCount: v.number(),
          queryCode: v.string(),
          queryCreatedBy: v.string(),
          queryId: v.id("queries"),
          queryType: v.string(),
          salesOwnerId: v.string(),
          salesOwnerName: v.string(),
          salesOwnerNameNormalized: v.optional(v.string()),
          salesStatus: v.string(),
          ticketingOwnerId: v.string(),
          ticketingOwnerName: v.string(),
          ticketingOwnerNameNormalized: v.optional(v.string()),
          ticketingScope: v.string(),
        })
      )
    ),
    linkedQueryProjection: v.optional(
      v.array(
        v.object({
          clientName: v.string(),
          contractingOwnerId: v.string(),
          contractingOwnerName: v.string(),
          contractingStatus: v.string(),
          paxCount: v.number(),
          queryCode: v.string(),
          queryCreatedBy: v.string(),
          queryId: v.id("queries"),
          queryType: v.string(),
          salesOwnerId: v.string(),
          salesOwnerName: v.string(),
          salesStatus: v.string(),
          ticketingOwnerId: v.string(),
          ticketingOwnerName: v.string(),
          ticketingScope: v.string(),
        })
      )
    ),
    linkedQuerySummaryGeneration: v.optional(v.number()),
    linkedQuerySummaryState: v.optional(
      v.union(v.literal("pending"), v.literal("reconciling"), v.literal("ready"))
    ),
    linkedQuerySummaryVersion: v.optional(v.number()),
    listSearchText: v.optional(v.string()),
    preparedBy: v.string(),
    pricingEnteredAt: v.optional(v.number()),
    proposalCode: v.string(),
    proposalRevision: v.optional(v.number()),
    queryId: v.optional(v.id("queries")),
    sellingPrice: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    sentToClientAt: v.optional(v.number()),
    sentToSalesAt: v.optional(v.number()),
    status: v.union(
      v.literal("Draft"),
      v.literal("Sent"),
      v.literal("Accepted"),
      v.literal("Rejected")
    ),
    taxRate: v.optional(v.number()),
    updatedAt: v.number(),
    visaCostPerPax: v.optional(v.number()),
  })
    .index("by_queryId", ["queryId"])
    .index("by_createdBy", ["createdBy"])
    .index("by_status", ["status"])
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_finalizedPdfStorageId", ["finalizedPdfStorageId"])
    .index("by_createdAt", ["createdAt"])
    .searchIndex("search_list", { searchField: "listSearchText" }),

  queries: defineTable({
    acceptedProposalId: v.optional(v.id("proposals")),
    approxMargin: v.optional(v.number()),
    attachmentCount: v.optional(v.number()),
    attachmentPreview: v.optional(
      v.array(
        v.object({
          createdAt: v.number(),
          fileName: v.string(),
          fileSize: v.number(),
          id: v.id("queryAttachments"),
          mimeType: v.string(),
        })
      )
    ),
    batchingNotes: v.optional(v.string()),
    budgetAmount: v.optional(v.number()),
    clientId: v.optional(v.id("clients")),
    clientName: v.string(),
    commercialProjectionGeneration: v.optional(v.number()),
    commercialProjectionState: v.optional(
      v.union(v.literal("pending"), v.literal("reconciling"), v.literal("ready"))
    ),
    commercialProjectionVersion: v.optional(v.number()),
    confirmedAt: v.optional(v.number()),
    confirmedOfferId: v.optional(v.id("confirmedOffers")),
    contactMobile: v.optional(v.string()),
    contactPerson: v.optional(v.string()),
    contractingAirlinesCost: v.optional(v.number()),
    contractingLandCost: v.optional(v.number()),
    contractingOwnerId: v.optional(v.string()),
    contractingOwnerName: v.optional(v.string()),
    contractingStageChangedAt: v.optional(v.number()),
    contractingStatus: contractingStatusValidator,
    contractingVisaCost: v.optional(v.number()),
    createdAt: v.number(),
    createdBy: v.string(),
    destination: v.optional(v.string()),
    inboundIntentId: v.optional(v.id("inboundQueryIntents")),
    jobCardCreatorName: v.optional(v.string()),
    jobCardCreatorStaffId: v.optional(v.id("staffUsers")),
    jobCardPreview: v.optional(
      v.object({
        jobCardCode: v.string(),
        jobCardId: v.id("jobCards"),
      })
    ),
    leadStage: v.optional(leadStageStorageValidator),
    listSearchText: v.optional(v.string()),
    lostReason: v.optional(lostReasonValidator),
    lostReasonOther: v.optional(v.string()),
    notes: v.optional(v.string()),
    paxCount: v.number(),
    proposalDocumentPreview: v.optional(
      v.object({
        fileName: v.string(),
        proposalId: v.id("proposals"),
        uploadedAt: v.optional(v.number()),
      })
    ),
    proposalPreview: v.optional(
      v.object({
        costPrice: v.number(),
        handedOffRevision: v.optional(v.number()),
        proposalCode: v.string(),
        proposalId: v.id("proposals"),
        proposalRevision: v.optional(v.number()),
        status: v.string(),
        updatedAt: v.number(),
      })
    ),
    queryCode: v.string(),
    queryType: queryTypeValidator,
    reassignToTeams: v.optional(v.boolean()),
    salesOwnerId: v.optional(v.string()),
    salesOwnerName: v.optional(v.string()),
    salesStageChangedAt: v.optional(v.number()),
    salesStatus: salesStatusValidator,
    source: v.optional(querySourceValidator),
    sourceConsentAt: v.optional(v.number()),
    submittedToContractingAt: v.optional(v.number()),
    ticketingOwnerId: v.optional(v.string()),
    ticketingOwnerName: v.optional(v.string()),
    ticketingScope: v.optional(ticketingScopeValidator),
    travelEndDate: v.optional(v.string()),
    travelInBatches: v.optional(v.boolean()),
    travelStartDate: v.optional(v.string()),
    travelType: travelTypeValidator,
    updatedAt: v.number(),
  })
    .index("by_queryCode", ["queryCode"])
    .index("by_clientId", { fields: ["clientId"] })
    .index("by_salesStatus", ["salesStatus"])
    .index("by_salesStatus_and_createdAt", ["salesStatus", "createdAt"])
    .index("by_salesStatus_and_jobCardId_and_createdAt", [
      "salesStatus",
      "jobCardPreview.jobCardId",
      "createdAt",
    ])
    .index("by_contractingStatus_and_createdAt", ["contractingStatus", "createdAt"])
    .index("by_leadStage_and_createdAt", ["leadStage", "createdAt"])
    .index("by_createdBy", ["createdBy"])
    // The home reads the queries a person made for somebody else, older than its newest page.
    .index("by_createdBy_and_salesOwnerId_and_createdAt", [
      "createdBy",
      "salesOwnerId",
      "createdAt",
    ])
    .index("by_salesOwnerId", ["salesOwnerId"])
    .index("by_salesOwnerId_and_createdAt", ["salesOwnerId", "createdAt"])
    .index("by_contractingOwnerId", ["contractingOwnerId"])
    .index("by_contractingOwnerId_and_createdAt", ["contractingOwnerId", "createdAt"])
    // The rows whose owner is only a name are the ones without an id here.
    .index("by_salesOwnerId_and_salesOwnerName", ["salesOwnerId", "salesOwnerName"])
    .index("by_contractingOwnerId_and_contractingOwnerName", [
      "contractingOwnerId",
      "contractingOwnerName",
    ])
    .index("by_ticketingOwnerId", ["ticketingOwnerId"])
    .index("by_ticketingOwnerId_and_createdAt", ["ticketingOwnerId", "createdAt"])
    // One person's queries by outcome, and those that name an owner without an id.
    .index("by_salesOwnerId_and_salesStatus_and_name", [
      "salesOwnerId",
      "salesStatus",
      "salesOwnerName",
    ])
    .index("by_salesOwnerName_and_salesStatus", ["salesOwnerName", "salesStatus"])
    .index("by_contractingOwnerId_and_salesStatus_and_name", [
      "contractingOwnerId",
      "salesStatus",
      "contractingOwnerName",
    ])
    .index("by_ticketingOwnerId_and_salesStatus_and_name", [
      "ticketingOwnerId",
      "salesStatus",
      "ticketingOwnerName",
    ])
    .index("by_queryType_createdAt", ["queryType", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_travelStartDate", ["travelStartDate"])
    .index("by_travelEndDate", ["travelEndDate"])
    .searchIndex("search_list", { searchField: "listSearchText" }),

  queryCommercialProjectionReadiness: defineTable({
    completedCount: v.optional(v.number()),
    generation: v.number(),
    key: v.string(),
    ready: v.boolean(),
    reconciling: v.boolean(),
    scheduledCount: v.optional(v.number()),
    schedulingComplete: v.boolean(),
    startedAt: v.number(),
    updatedAt: v.number(),
    version: v.number(),
  }).index("by_key", ["key"]),

  queryCommercialProjectionWorkers: defineTable({
    bestAcceptedProposal: v.optional(
      v.object({
        costPrice: v.number(),
        handedOffRevision: v.optional(v.number()),
        proposalCode: v.string(),
        proposalId: v.id("proposals"),
        proposalRevision: v.optional(v.number()),
        status: v.string(),
        updatedAt: v.number(),
      })
    ),
    bestDocument: v.optional(
      v.object({
        fileName: v.string(),
        proposalId: v.id("proposals"),
        rank: v.number(),
        updatedAt: v.number(),
        uploadedAt: v.optional(v.number()),
      })
    ),
    bestProposal: v.optional(
      v.object({
        costPrice: v.number(),
        handedOffRevision: v.optional(v.number()),
        proposalCode: v.string(),
        proposalId: v.id("proposals"),
        proposalRevision: v.optional(v.number()),
        status: v.string(),
        updatedAt: v.number(),
      })
    ),
    cursor: v.optional(v.string()),
    generation: v.number(),
    queryId: v.id("queries"),
    status: v.union(v.literal("pending"), v.literal("running"), v.literal("complete")),
    updatedAt: v.number(),
  })
    .index("by_queryId", ["queryId"])
    .index("by_status", ["status"]),

  queryAttachments: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    /** Written in Commercial Files. */
    note: v.optional(v.string()),
    queryId: v.id("queries"),
    storageId: v.id("_storage"),
  })
    .index("by_queryId", ["queryId"])
    .index("by_queryId_createdAt", ["queryId", "createdAt"])
    .index("by_storageId", ["storageId"]),

  roleDefinitions: defineTable({
    createdAt: v.number(),
    description: v.optional(v.string()),
    permissions: v.array(v.string()),
    role: staffRoleValidator,
    updatedAt: v.number(),
  }).index("by_role", ["role"]),

  roomingListEntries: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    /** One child on an extra bed in the room of a parent or guardian. */
    extraBed: v.optional(v.boolean()),
    hotelId: v.optional(v.id("hotels")),
    jobCardId: v.id("jobCards"),
    notes: v.optional(v.string()),
    /** Who chose the room. By staff without a room: staff keep this person out of the rooms. */
    placedBy: v.optional(roomPlacedByValidator),
    roomNumber: v.optional(v.string()),
    roomType,
    sharingWith: v.optional(v.string()),
    /** The travel batch the room was given in. In another batch it is no room any more. */
    travelBatchId: v.optional(v.id("travelBatches")),
    travellerId: v.optional(v.id("travellers")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_travellerId", ["travellerId"]),

  /** The highest number of a deleted record's code, so the next record never takes it. */
  retiredCodes: defineTable({
    highest: v.number(),
    table: v.union(
      v.literal("approvalRequests"),
      v.literal("jobCards"),
      v.literal("proposals"),
      v.literal("queries")
    ),
  }).index("by_table", ["table"]),

  sacredBharatGroupMembers: defineTable({
    authUserId: v.string(),
    groupId: v.id("sacredBharatGroups"),
    joinedAt: v.number(),
    role: v.union(v.literal("owner"), v.literal("member")),
  })
    .index("by_groupId", ["groupId"])
    .index("by_authUserId", ["authUserId"])
    .index("by_groupId_authUserId", ["groupId", "authUserId"]),

  // One row per person who joined the leaderboard, refreshed by every visit change and deleted on
  // leaving. Rows without `joinedAt` are from the first tracker, which listed everyone.
  sacredBharatLeaderboardSummaries: defineTable({
    authUserId: v.string(),
    completedTrailCount: v.number(),
    // The name chosen when joining. Older rows hold an account name and are never shown.
    displayName: v.string(),
    // Set when the person joined the leaderboard. Without it the row is not listed.
    joinedAt: v.optional(v.number()),
    levelSlug: v.string(),
    levelTitle: v.string(),
    optedOut: v.boolean(),
    passportSlug: v.union(v.string(), v.null()),
    score: v.number(),
    templeCount: v.number(),
    updatedAt: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_score", ["score", "templeCount", "authUserId"]),

  sacredBharatGroups: defineTable({
    createdAt: v.number(),
    inviteCode: v.string(),
    isArchived: v.boolean(),
    // Optional while sacred-bharat-group-count-v1 is backfilled and verified.
    memberCount: v.optional(v.number()),
    name: v.string(),
    ownerAuthUserId: v.string(),
    updatedAt: v.number(),
  })
    .index("by_ownerAuthUserId", ["ownerAuthUserId"])
    .index("by_inviteCode", ["inviteCode"]),

  sacredBharatInviteAttempts: defineTable({
    attemptCount: v.number(),
    authUserId: v.string(),
    updatedAt: v.number(),
    windowStartedAt: v.number(),
  }).index("by_authUserId", ["authUserId"]),

  sacredBharatProfiles: defineTable({
    authUserId: v.string(),
    bio: v.optional(v.string()),
    createdAt: v.number(),
    displayName: v.string(),
    homeCity: v.optional(v.string()),
    isPublic: v.boolean(),
    shareRecentVisits: v.boolean(),
    shareWishlist: v.boolean(),
    slug: v.string(),
    updatedAt: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_slug", ["slug"])
    .index("by_isPublic", ["isPublic"]),

  sacredBharatVisits: defineTable({
    authUserId: v.string(),
    citiusBookingId: v.optional(v.id("bookings")),
    // When the pilgrim last chose the date, or chose to have none, and with which change. Zero when
    // they never did.
    datedAt: v.optional(v.number()),
    datedBy: v.optional(v.string()),
    note: v.optional(v.string()),
    // Set when the pilgrim took a trip stamp off their passport, so that it does not come back.
    removedAt: v.optional(v.number()),
    // When the pilgrim last saved this, and with which change, so that an old removal spares it.
    savedAt: v.optional(v.number()),
    savedBy: v.optional(v.string()),
    source: v.optional(v.union(v.literal("self"), v.literal("citius_booking"))),
    templeId: v.string(),
    // A stamp from a trip staff run: the traveller's own access to it. A stamp has this or a booking.
    tripAccessId: v.optional(v.id("customerJourneyEntitlements")),
    visitedAt: v.number(),
    visitedOn: v.optional(v.string()),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_authUserId_templeId", ["authUserId", "templeId"])
    .index("by_tripAccessId", ["tripAccessId"]),

  sacredBharatWishlist: defineTable({
    authUserId: v.string(),
    createdAt: v.number(),
    itemId: v.string(),
    itemType: v.union(v.literal("temple"), v.literal("trail")),
    savedBy: v.optional(v.string()),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_authUserId_item", ["authUserId", "itemType", "itemId"]),

  // Anonymous Edition 001 product analytics. This intentionally remains
  // separate from legacy Yatri identity, progress, visit, and wishlist data.
  sacredBharatEditionEvents: defineTable({
    attributedReferrerPlayerTokenHash: v.optional(v.string()),
    attributionExpiresAt: v.optional(v.number()),
    correct: v.optional(v.boolean()),
    createdAt: v.number(),
    edition: v.literal("001"),
    event: v.union(
      v.literal("edition_started"),
      v.literal("question_answered"),
      v.literal("edition_completed"),
      v.literal("share_clicked"),
      v.literal("share_link_copied"),
      v.literal("result_downloaded"),
      v.literal("journey_cta_clicked"),
      v.literal("edition_restarted")
    ),
    eventId: v.string(),
    playerTokenHash: v.string(),
    questionId: v.optional(
      v.union(
        v.literal("varanasi"),
        v.literal("amritsar"),
        v.literal("madurai"),
        v.literal("kedarnath"),
        v.literal("konark")
      )
    ),
    referrerTokenHash: v.optional(v.string()),
    score: v.optional(v.number()),
    shareTokenHash: v.optional(v.string()),
    style: v.optional(v.union(v.literal("archive"), v.literal("temple-red"), v.literal("monsoon"))),
  })
    .index("by_eventId", ["eventId"])
    .index("by_playerTokenHash_createdAt", ["playerTokenHash", "createdAt"])
    .index("by_shareTokenHash", ["shareTokenHash"])
    .index("by_edition_createdAt", ["edition", "createdAt"]),

  sacredBharatRateLimitKeys: defineTable({
    cleanupAfter: v.number(),
    keyHash: v.string(),
    lastSeenAt: v.number(),
  })
    .index("by_keyHash", ["keyHash"])
    .index("by_cleanupAfter", ["cleanupAfter"]),

  seatAllocations: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    flightGroupId: v.optional(v.id("flightGroups")),
    jobCardId: v.id("jobCards"),
    notes: v.optional(v.string()),
    pnrId: v.optional(v.id("pnrs")),
    seatNumber: v.string(),
    status: v.union(
      v.literal("Available"),
      v.literal("Held"),
      v.literal("Assigned"),
      v.literal("Blocked")
    ),
    travellerId: v.optional(v.id("travellers")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_pnrId", ["pnrId"])
    .index("by_travellerId", ["travellerId"])
    .index("by_flightGroupId_and_travellerId", ["flightGroupId", "travellerId"])
    .index("by_createdAt", ["createdAt"]),

  staffLeaveBalances: defineTable({
    accruedDays: v.number(),
    availableDays: v.number(),
    carriedForwardDays: v.number(),
    encashableDays: v.number(),
    fiscalYear: v.string(),
    leaveType: leaveTypeValidator,
    openingDays: v.number(),
    staffId: v.id("staffUsers"),
    updatedAt: v.number(),
    usedDays: v.number(),
  })
    .index("by_staffId", ["staffId"])
    .index("by_staffId_and_fiscalYear", ["staffId", "fiscalYear"])
    .index("by_staffId_and_fiscalYear_and_leaveType", ["staffId", "fiscalYear", "leaveType"]),

  staffLeaveLedger: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    days: v.number(),
    entryType: v.union(
      v.literal("opening"),
      v.literal("accrual"),
      v.literal("usage"),
      v.literal("reversal"),
      v.literal("lapse"),
      v.literal("carry_forward"),
      v.literal("encashment")
    ),
    fiscalYear: v.string(),
    leaveRecordId: v.optional(v.id("staffLeaveRecords")),
    leaveType: leaveTypeValidator,
    note: v.optional(v.string()),
    staffId: v.id("staffUsers"),
  })
    .index("by_staffId", ["staffId"])
    .index("by_staffId_and_fiscalYear", ["staffId", "fiscalYear"])
    .index("by_staffId_and_fiscalYear_and_leaveType", ["staffId", "fiscalYear", "leaveType"])
    .index("by_staffId_and_fiscalYear_and_leaveType_and_entryType", [
      "staffId",
      "fiscalYear",
      "leaveType",
      "entryType",
    ])
    .index("by_leaveRecordId", ["leaveRecordId"]),

  staffLeaveLapseRuns: defineTable({
    completedAt: v.optional(v.number()),
    continuation: v.number(),
    createdAt: v.number(),
    cursor: v.optional(v.string()),
    cutoffAt: v.number(),
    failureCode: v.optional(v.string()),
    fiscalYear: v.string(),
    generation: v.number(),
    initiatedBy: v.string(),
    lapsedRows: v.number(),
    processedStaff: v.number(),
    startedAt: v.optional(v.number()),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed")
    ),
    trigger: v.union(v.literal("automatic"), v.literal("manual")),
    updatedAt: v.number(),
  })
    .index("by_fiscalYear_generation", ["fiscalYear", "generation"])
    .index("by_status_updatedAt", ["status", "updatedAt"]),

  staffLeaveLapseState: defineTable({
    activeRunId: v.optional(v.id("staffLeaveLapseRuns")),
    fiscalYear: v.string(),
    generation: v.number(),
    updatedAt: v.number(),
  }).index("by_fiscalYear", ["fiscalYear"]),

  staffLeaveRecords: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    decisionNote: v.optional(v.string()),
    endDate: v.string(),
    finalAuthorityName: v.optional(v.string()),
    finalAuthorityStaffId: v.optional(v.id("staffUsers")),
    finalDecisionNote: v.optional(v.string()),
    finalReviewedAt: v.optional(v.number()),
    finalReviewedBy: v.optional(v.string()),
    finalReviewedByName: v.optional(v.string()),
    finalReviewStatus: v.optional(reviewStatus),
    headApproverName: v.optional(v.string()),
    headApproverStaffId: v.optional(v.id("staffUsers")),
    headDecisionNote: v.optional(v.string()),
    headReviewedAt: v.optional(v.number()),
    headReviewedBy: v.optional(v.string()),
    headReviewedByName: v.optional(v.string()),
    headReviewerRole: v.optional(staffRoleValidator),
    headReviewStatus: v.optional(reviewStatus),
    hrCopyName: v.optional(v.string()),
    hrCopyStaffId: v.optional(v.id("staffUsers")),
    hrReviewedAt: v.optional(v.number()),
    hrReviewedBy: v.optional(v.string()),
    hrReviewedByName: v.optional(v.string()),
    hrReviewStatus: v.optional(reviewStatus),
    leaveType: v.optional(leaveTypeValidator),
    reason: v.string(),
    staffId: v.id("staffUsers"),
    startDate: v.string(),
    status: reviewStatus,
    updatedAt: v.number(),
  })
    .index("by_staffId", ["staffId"])
    .index("by_status", ["status"])
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_headApproverStaffId_and_status", ["headApproverStaffId", "status"])
    .index("by_finalAuthorityStaffId_and_status", ["finalAuthorityStaffId", "status"])
    .index("by_headReviewStatus", ["headReviewStatus"])
    .index("by_hrReviewStatus", ["hrReviewStatus"])
    .index("by_startDate", ["startDate"])
    .index("by_createdAt", ["createdAt"]),

  staffTravelPlans: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    destination: v.string(),
    endDate: v.string(),
    jobCardId: v.optional(v.id("jobCards")),
    staffId: v.id("staffUsers"),
    startDate: v.string(),
    status: staffTravelStatusValidator,
    updatedAt: v.number(),
    updatedBy: v.string(),
  })
    .index("by_staffId_and_createdAt", ["staffId", "createdAt"])
    .index("by_status_and_endDate", ["status", "endDate"]),

  externalTourManagerProfiles: defineTable({
    active: v.boolean(),
    createdAt: v.number(),
    createdBy: v.string(),
    destinations: v.array(v.string()),
    email: v.string(),
    emailNormalized: v.string(),
    experienceSummary: v.string(),
    experienceYears: v.union(v.number(), v.null()),
    name: v.string(),
    phone: v.string(),
    phoneNormalized: v.string(),
    reportedPastTours: v.union(v.number(), v.null()),
    reportedPastToursNote: v.string(),
    reportedPastToursSource: tourExperienceSourceValidator,
    // The narrowed Tour Manager login granted from this profile (owner decision, 7 Nov 2026).
    staffId: v.optional(v.id("staffUsers")),
    updatedAt: v.number(),
    updatedBy: v.string(),
  })
    .index("by_active_and_name", ["active", "name"])
    .index("by_name", ["name"])
    .index("by_emailNormalized", ["emailNormalized"])
    .index("by_phoneNormalized", ["phoneNormalized"]),

  staffUsers: defineTable({
    active: v.boolean(),
    authUserId: v.optional(v.string()),
    confirmationDate: v.optional(v.string()),
    createdAt: v.number(),
    department: v.optional(v.string()),
    email: v.string(),
    emailAlertRoles: v.optional(v.array(staffRoleValidator)),
    // The office changed the email and the new address has no invitation yet. Whoever clears it sends
    // the one invitation: the setup that is running, or `inviteAtCorrectedEmail`.
    emailInviteDue: v.optional(v.boolean()),
    emailNormalized: v.string(),
    employmentStatus: v.optional(v.union(v.literal("Probationer"), v.literal("Confirmed"))),
    // Set only for an external tour manager's login: access narrows to assigned trips and the
    // record stays out of staff administration and HR flows.
    externalTourManagerProfileId: v.optional(v.id("externalTourManagerProfiles")),
    function: v.optional(v.string()),
    invitedBy: v.optional(v.string()),
    jobCardCreatorEnabled: v.optional(v.boolean()),
    joiningDate: v.optional(v.string()),
    lastSeenAt: v.optional(v.number()),
    leaveEscalationApproverName: v.optional(v.string()),
    leaveEscalationApproverStaffId: v.optional(v.id("staffUsers")),
    leaveFinalAuthorityName: v.optional(v.string()),
    leaveFinalAuthorityStaffId: v.optional(v.id("staffUsers")),
    leaveHeadApproverId: v.optional(v.id("staffUsers")),
    leaveHrCopyName: v.optional(v.string()),
    leaveHrCopyStaffId: v.optional(v.id("staffUsers")),
    leaveLevel1ApproverName: v.optional(v.string()),
    leaveLevel1ApproverStaffId: v.optional(v.id("staffUsers")),
    leavePolicyGroup: v.optional(v.string()),
    location: v.optional(v.string()),
    marriageLeaveUsed: v.optional(v.boolean()),
    maternityEventsUsed: v.optional(v.number()),
    mobile: v.optional(v.string()),
    name: v.string(),
    officeId: v.optional(v.id("offices")),
    // When the staff member last set their password through an emailed setup or reset link.
    // A password without one is not theirs to keep: staffPasswordSetup removes it.
    passwordSetByLinkAt: v.optional(v.number()),
    paternityEventsUsed: v.optional(v.number()),
    pendingPasswordSetup: v.optional(v.boolean()),
    reportingManagerName: v.optional(v.string()),
    reportingManagerStaffId: v.optional(v.id("staffUsers")),
    roles: v.array(staffRoleValidator),
    updatedAt: v.number(),
  })
    .index("by_emailNormalized", ["emailNormalized"])
    .index("by_active", ["active"])
    .index("by_active_and_createdAt", ["active", "createdAt"])
    .index("by_authUserId", ["authUserId"])
    .index("by_name", ["name"]),

  tickets: defineTable({
    cabinClass: v.optional(v.string()),
    cancellationStatus: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    jobCardId: v.id("jobCards"),
    mealPreference: v.optional(foodPreference),
    nameChangeStatus: v.optional(v.string()),
    paymentType,
    pnrId: v.optional(v.id("pnrs")),
    refundStatus: v.optional(v.string()),
    reissueStatus: v.optional(v.string()),
    seatNumber: v.optional(v.string()),
    seatPreference: v.optional(v.string()),
    ticketNumber: v.optional(v.string()),
    ticketStatus,
    ticketType: v.optional(v.union(v.literal("FIT Ticket"), v.literal("Group Ticket"))),
    travellerId: v.optional(v.id("travellers")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_travellerId", ["travellerId"])
    .index("by_pnrId", ["pnrId"])
    .index("by_ticketStatus", ["ticketStatus"])
    .index("by_ticketStatus_and_createdAt", ["ticketStatus", "createdAt"])
    .index("by_ticketType_and_createdAt", ["ticketType", "createdAt"])
    .index("by_createdAt", ["createdAt"]),

  /** The checklist Operations give a trip's travellers; one per Job Card. */
  travellerChecklists: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    draft: v.array(checklistItemValidator),
    jobCardId: v.id("jobCards"),
    /** What travellers read; absent until the first publish. */
    published: v.optional(v.array(checklistItemValidator)),
    publishedAt: v.optional(v.number()),
    revision: v.number(),
    updatedAt: v.number(),
    updatedByName: v.string(),
  }).index("by_jobCardId", ["jobCardId"]),

  /** Where one traveller stands on one checklist item. No row means "todo". */
  travellerChecklistStates: defineTable({
    itemId: v.string(),
    jobCardId: v.id("jobCards"),
    setBy: v.union(v.literal("staff"), v.literal("traveller")),
    state: v.union(v.literal("done"), v.literal("not_needed")),
    travellerId: v.id("travellers"),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_itemId", ["jobCardId", "itemId"])
    .index("by_travellerId", ["travellerId"])
    .index("by_travellerId_and_jobCardId_and_itemId", ["travellerId", "jobCardId", "itemId"]),

  /** People to call on a trip who are not its tour managers: a local agent, an emergency number. */
  tripContacts: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    jobCardId: v.id("jobCards"),
    name: v.string(),
    phone: v.string(),
    role: v.string(),
    shownToTravellers: v.boolean(),
    updatedAt: v.number(),
  }).index("by_jobCardId", ["jobCardId"]),

  /**
   * A photo staff chose for a trip, one of its Travel Batches, or a destination page. Anyone with
   * its address can open it (/trip-photo/<publicId>.webp); a new photo gets a new address.
   */
  tripPhotos: defineTable({
    createdAt: v.number(),
    createdBy: v.string(),
    destinationGuideId: v.optional(v.id("destinationGuides")),
    /** The point that stays in view when a phone crops the photo, 0 to 1 from the top left. */
    focus: v.object({ x: v.number(), y: v.number() }),
    height: v.number(),
    jobCardId: v.optional(v.id("jobCards")),
    placeholder: v.string(),
    publicId: v.string(),
    storageId: v.id("_storage"),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
    width: v.number(),
  })
    .index("by_publicId", ["publicId"])
    .index("by_storageId", ["storageId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_travelBatchId", ["jobCardId", "travelBatchId"])
    .index("by_destinationGuideId", ["destinationGuideId"]),

  tourManagerAssignments: defineTable({
    availabilityDate: v.optional(v.string()),
    callingStatus,
    createdAt: v.number(),
    createdBy: v.string(),
    email: v.optional(v.string()),
    externalProfileId: v.optional(v.id("externalTourManagerProfiles")),
    jobCardId: v.optional(v.id("jobCards")),
    languages: v.optional(v.array(v.string())),
    name: v.string(),
    notes: v.optional(v.string()),
    phone: v.optional(v.string()),
    reportingInstructions: v.optional(v.string()),
    staffId: v.optional(v.id("staffUsers")),
    status: v.union(v.literal("Available"), v.literal("Assigned"), v.literal("Inactive")),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_travelBatchId", ["travelBatchId"])
    .index("by_jobCardId_and_travelBatchId", ["jobCardId", "travelBatchId"])
    .index("by_externalProfileId", ["externalProfileId"])
    .index("by_externalProfileId_and_jobCardId_and_travelBatchId", [
      "externalProfileId",
      "jobCardId",
      "travelBatchId",
    ])
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"])
    .index("by_staffId_and_status_and_jobCardId", ["staffId", "status", "jobCardId"])
    .index("by_staffId_and_status_and_name", ["staffId", "status", "name"]),

  travelBatches: defineTable({
    batchCode: v.string(),
    batchReference: v.string(),
    confirmedPax: v.number(),
    contractingOwnerId: v.optional(v.string()),
    contractingOwnerName: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    destination: v.optional(v.string()),
    jobCardId: v.id("jobCards"),
    lastEditedAt: v.optional(v.number()),
    lastEditedBy: v.optional(v.string()),
    lastEditedByName: v.optional(v.string()),
    operationsOwnerId: v.optional(v.string()),
    operationsOwnerName: v.optional(v.string()),
    paymentTerms: v.optional(v.any()),
    preDepartureChecklist: v.optional(v.any()),
    queryType: v.optional(queryTypeValidator),
    roomCount: v.optional(v.number()),
    status: v.union(
      v.literal("Open"),
      v.literal("In Operations"),
      v.literal("Ready for Departure"),
      v.literal("On Tour"),
      v.literal("Closed")
    ),
    ticketingOwnerId: v.optional(v.string()),
    ticketingOwnerName: v.optional(v.string()),
    tourManagerId: v.optional(v.id("tourManagerAssignments")),
    tourManagerName: v.optional(v.string()),
    travelEndDate: v.optional(v.string()),
    travelStartDate: v.optional(v.string()),
    /** When its end last came earlier, or was set (`tripEndMark`). Absent on rows from before. */
    tripEndMovedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_batchCode", ["jobCardId", "batchCode"])
    .index("by_travelEndDate", ["travelEndDate"])
    .index("by_jobCardId_and_createdAt", ["jobCardId", "createdAt"])
    .index("by_batchReference", ["batchReference"])
    .index("by_contractingOwnerId_and_status_and_name", [
      "contractingOwnerId",
      "status",
      "contractingOwnerName",
    ])
    .index("by_operationsOwnerId_and_status_and_name", [
      "operationsOwnerId",
      "status",
      "operationsOwnerName",
    ])
    .index("by_ticketingOwnerId_and_status_and_name", [
      "ticketingOwnerId",
      "status",
      "ticketingOwnerName",
    ])
    .index("by_status", ["status"])
    .index("by_createdAt", ["createdAt"])
    .index("by_travelStartDate", ["travelStartDate"]),

  travelHubs: defineTable({
    active: v.boolean(),
    code: v.optional(v.string()),
    createdAt: v.number(),
    name: v.string(),
    updatedAt: v.number(),
  }).index("by_name", ["name"]),

  travellers: defineTable({
    arrivingEarly: v.optional(v.boolean()),
    biometricAppointmentDate: v.optional(v.string()),
    callingStatus,
    cancellation: v.optional(v.boolean()),
    contactNo: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    domesticTravelRequired: v.optional(v.boolean()),
    email: v.optional(v.string()),
    extensionOfTour: v.optional(v.boolean()),
    // Minor guardianship (ADR 0018): up to two adult Travellers on the same Job Card, held in two
    // indexed slots because Convex cannot index array membership.
    firstGuardianTravellerId: v.optional(v.id("travellers")),
    foodPreference,
    fullName: v.string(),
    gender: v.optional(v.string()),
    givenName: v.optional(v.string()),
    // Spreadsheet Parent/Guardian names not yet resolved to exactly one adult (ADR 0018).
    guardianImportReferences: v.optional(
      v.array(v.object({ contact: v.optional(v.string()), name: v.string() }))
    ),
    guestCompanions: v.optional(v.string()),
    guestType,
    hasPassportScan: v.optional(v.boolean()),
    hotelAllocation: v.optional(v.string()),
    // A fingerprint of each value the last upload wrote (importSavedValues.ts). A value that still
    // has it follows the next sheet; any other stays. Guests from before December 2026 have none.
    importedValues: v.optional(v.record(v.string(), v.string())),
    importKey: v.optional(v.string()),
    importSource: v.optional(v.string()),
    // Under 18 on the trip's start date; undefined means the age is not recorded.
    isMinor: v.optional(v.boolean()),
    jobCardId: v.id("jobCards"),
    /**
     * Which press changed a value last and what was there before, newest first, for the way back
     * (`crm/lib/changeMarks`). Never leaves the server. Absent on rows nobody changed since it exists.
     */
    lastChanges: v.optional(v.record(v.string(), v.array(changeMarkValidator))),
    lastMinuteDrop: v.optional(v.boolean()),
    listSearchText: v.optional(v.string()),
    marketingConsent: v.optional(
      v.union(v.literal("not_recorded"), v.literal("granted"), v.literal("withdrawn"))
    ),
    marketingConsentNote: v.optional(v.string()),
    marketingConsentRecordedAt: v.optional(v.number()),
    marketingConsentRecordedBy: v.optional(v.string()),
    // Required fields nobody has told us yet: a traveller made from a passport holds a stand-in there
    // (ADR 0023). A field leaves the list as soon as somebody sets it.
    notRecordedFields: v.optional(v.array(travellerNotRecordedFieldValidator)),
    // Operations' "Parental consent received" mark on a minor (ADR 0018). Present only while
    // isMinor is true; receivedAt is server time. recordedByStaffId is absent only for a
    // break-glass Admin session that has no staff record.
    parentalConsent: v.optional(
      v.object({
        note: v.optional(v.string()),
        receivedAt: v.number(),
        recordedByName: v.string(),
        recordedByStaffId: v.optional(v.id("staffUsers")),
      })
    ),
    // A copy of the passport check for lists: "pending" once a scan or details are stored. It goes
    // with the passport. Older rows may have none; `travellerPassportCheck` reads those.
    passportCheckStatus: v.optional(passportCheckStatusValidator),
    /**
     * Details are saved, such as a birth date from a sheet, but no passport number, picture or scan:
     * no passport counts as added (`holdsPassport`). Absent in every other case.
     */
    passportDetailsOnly: v.optional(v.boolean()),
    passportExpiryDate: v.optional(v.string()),
    /** The number is there without a picture, so To do asks for the picture. Absent in every other case. */
    passportPictureMissing: v.optional(v.boolean()),
    /**
     * The CRM read this passport by itself. As long as `at` is the traveller's `updatedAt`, no staff
     * member changed them since, and no reminder goes out about it (`lib/untouchedByStaff`).
     */
    passportReadByItself: v.optional(v.object({ added: v.boolean(), at: v.number() })),
    passportStatus: v.optional(v.string()),
    paymentType,
    // Set when crm/retention/travellers has anonymised the record (3 years after the trip).
    retentionAnonymisedAt: v.optional(v.number()),
    /** A mark of the people staff confirmed in one room with this person (`crm/rooms:confirmRoom`). */
    roomLookedAt: v.optional(v.string()),
    /** Staff put people in one room whom nothing recorded joins: To do asks them to look. */
    roomToLookAt: v.optional(v.boolean()),
    roomType,
    secondGuardianTravellerId: v.optional(v.id("travellers")),
    sourceDealerCode: v.optional(v.string()),
    sourceDealerName: v.optional(v.string()),
    sourceDescription: v.optional(v.string()),
    sourceGroup: v.optional(v.string()),
    sourceRowNumber: v.optional(v.number()),
    sourceRsoName: v.optional(v.string()),
    sourceSheet: v.optional(v.string()),
    sourceSoName: v.optional(v.string()),
    specialRequests: v.optional(v.string()),
    surname: v.optional(v.string()),
    ticketStatus,
    travelBatchCode: v.optional(v.string()),
    travelBatchId: v.optional(v.id("travelBatches")),
    travelBatchReference: v.optional(v.string()),
    travelDate: v.optional(v.string()),
    travelHub: v.optional(v.string()),
    updatedAt: v.number(),
    /** The end of the passport the visa desk checked. It counts while `passportExpiryDate` is that day. */
    visaDeskExpiryDate: v.optional(v.string()),
    visaRequired: v.boolean(),
    visaStatus,
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_createdAt", ["jobCardId", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    .index("by_hotelAllocation_and_createdAt", ["hotelAllocation", "createdAt"])
    .index("by_travelBatchId", ["travelBatchId"])
    .index("by_jobCardId_and_travelBatchId", ["jobCardId", "travelBatchId"])
    .index("by_jobCardId_and_passportExpiryDate", ["jobCardId", "passportExpiryDate"])
    .index("by_jobCardId_and_hotelAllocation", ["jobCardId", "hotelAllocation"])
    .index("by_jobCardId_importKey", ["jobCardId", "importKey"])
    .index("by_firstGuardianTravellerId", ["firstGuardianTravellerId"])
    .index("by_secondGuardianTravellerId", ["secondGuardianTravellerId"])
    .index("by_visaStatus", ["visaStatus"])
    .index("by_ticketStatus", ["ticketStatus"])
    .searchIndex("search_list", { searchField: "listSearchText" }),

  trips: defineTable({
    availableSeats: v.number(),
    coverImage: v.optional(v.string()),
    createdAt: v.number(),
    description: v.optional(v.string()),
    difficulty: v.optional(v.string()),
    endDate: v.string(),
    exclusions: v.optional(v.any()),
    gallery: v.optional(v.any()),
    inclusions: v.optional(v.any()),
    isActive: v.boolean(),
    itinerary: v.optional(v.any()),
    legacyTripId: v.optional(v.string()),
    name: v.string(),
    priceInr: v.number(),
    priceUsd: v.number(),
    // Sacred India passport places this trip visits (src/data/sacredBharat/sites.ts).
    sacredSiteIds: v.optional(v.array(v.string())),
    slug: v.string(),
    startDate: v.string(),
    totalSeats: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_legacyTripId", ["legacyTripId"])
    .index("by_isActive_startDate", ["isActive", "startDate"]),
  userProfiles: defineTable({
    archivedAt: v.optional(v.number()),
    archivedAuthUserId: v.optional(v.string()),
    authUserId: v.optional(v.string()),
    createdAt: v.number(),
    email: v.string(),
    emailNormalized: v.optional(v.string()),
    image: v.optional(v.string()),
    legacyUserId: v.optional(v.string()),
    mergeConflictFields: v.optional(v.array(v.string())),
    mergedIntoProfileId: v.optional(v.id("userProfiles")),
    name: v.string(),
    /** When the person typed `name` in their Account. Without it the name came from their login. */
    nameTypedAt: v.optional(v.number()),
    passportDetailsEncrypted: v.optional(v.string()),
    phoneNumber: v.optional(v.string()),
    sacredBharatLeaderboardOptOut: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_authUserId", ["authUserId"])
    .index("by_email", ["email"])
    .index("by_emailNormalized", ["emailNormalized"]),

  vendors: defineTable({
    contact: v.optional(v.string()),
    contractStatus: v.optional(v.string()),
    createdAt: v.number(),
    createdBy: v.string(),
    escalationMatrix: v.optional(v.string()),
    jobCardId: v.optional(v.id("jobCards")),
    name: v.string(),
    notes: v.optional(v.string()),
    paymentStatus: v.optional(v.string()),
    type: v.string(),
    updatedAt: v.number(),
  }).index("by_jobCardId", ["jobCardId"]),

  visaRecords: defineTable({
    appointmentDate: v.optional(v.string()),
    approvedAt: v.optional(v.number()),
    checklistSharedAt: v.optional(v.number()),
    createdAt: v.number(),
    jobCardId: v.id("jobCards"),
    notes: v.optional(v.string()),
    rejectedAt: v.optional(v.number()),
    status: visaStatus,
    submittedAt: v.optional(v.number()),
    travellerId: v.id("travellers"),
    updatedAt: v.number(),
    updatedBy: v.string(),
  })
    .index("by_travellerId", ["travellerId"])
    .index("by_jobCardId", ["jobCardId"])
    .index("by_status", ["status"])
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_createdAt", ["createdAt"]),

  // --- Operations: deadlines, to-do list and automatic rooms (crm/tripSteps, crm/tripCounts) ---
  /** Saved numbers per departing group: a travel batch, or the people of a trip without one. */
  tripCounts: defineTable({
    ...tripCountFields,
    /**
     * Everybody of the trip is in the numbers. Absent on a trip from before the numbers existed,
     * until its first recount: they then hold only who changed since, and are never shown. False while
     * a large trip is counted in pages.
     */
    isComplete: v.optional(v.boolean()),
    jobCardId: v.id("jobCards"),
    /** Passport expiry dates near enough to matter to a trip, of everybody who travels, sorted. */
    nearExpiries: v.optional(v.array(v.string())),
    travelBatchId: v.optional(v.id("travelBatches")),
    updatedAt: v.number(),
    /** Those of `nearExpiries` that the visa desk checked. */
    visaDeskExpiries: v.optional(v.array(v.string())),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_travelBatchId", ["jobCardId", "travelBatchId"]),

  /** What each traveller was last counted as, so a change moves only the difference. */
  travellerCountMarks: defineTable({
    counted: v.array(tripCountKeyValidator),
    jobCardId: v.id("jobCards"),
    nearExpiry: v.optional(v.string()),
    roomFacts: v.string(),
    /** Their text for a room, where it could be the name of a hotel (`lib/hotelText`). */
    roomText: v.optional(v.string()),
    /** The name of the hotel that stood in the place of the room the CRM wrote. It comes back with an undo. */
    textBeforeRoom: v.optional(v.string()),
    travelBatchId: v.optional(v.id("travelBatches")),
    travellerId: v.id("travellers"),
    /** Their `nearExpiry`, when the visa desk checked that passport. */
    visaDeskExpiry: v.optional(v.string()),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_travellerId", ["travellerId"]),

  /** People of a group who share one text for a room that could be a hotel's name (`crm/hotelTexts`). */
  tripRoomTexts: defineTable({
    jobCardId: v.id("jobCards"),
    key: v.string(),
    people: v.number(),
    travelBatchId: v.optional(v.id("travelBatches")),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_key_and_travelBatchId", ["jobCardId", "key", "travelBatchId"])
    .index("by_jobCardId_and_people", ["jobCardId", "people"]),

  /** A trip whose rooms have to be looked at again soon. One row, however many changes. */
  roomFillRequests: defineTable({
    askedAt: v.number(),
    dueAt: v.number(),
    jobCardId: v.id("jobCards"),
  }).index("by_jobCardId", ["jobCardId"]),

  /** Whether the rooms of a trip fill by themselves, or wait for a button (`crm/roomFillStart`). */
  roomFillStarts: defineTable({
    decidedAt: v.number(),
    jobCardId: v.id("jobCards"),
    state: v.union(v.literal("asked"), v.literal("new"), v.literal("waits")),
  }).index("by_jobCardId", ["jobCardId"]),

  /** One automatic change of a trip's rooms: who moved, so it can be undone. */
  roomFillRuns: defineTable({
    /**
     * Not the CRM but somebody of the staff, who gave everybody without a room one of their own. Such a
     * change belongs to one group (absent: the people without a batch) and is no filling.
     */
    byStaff: v.optional(
      v.object({ name: v.string(), travelBatchId: v.optional(v.id("travelBatches")) })
    ),
    changes: v.array(roomChangeValidator),
    createdAt: v.number(),
    /** More parts of this change are to come: until when nothing else fills the trip. */
    fillingUntil: v.optional(v.number()),
    /** Somebody pressed the button of a trip that waited: undone, it is all as before the press. */
    isFirst: v.optional(v.boolean()),
    /** Saved in parts, so it has no undo unless it is the first filling. */
    isLarge: v.optional(v.boolean()),
    jobCardId: v.id("jobCards"),
    /** The first filling is undone in parts: until when the button waits for them. */
    undoingUntil: v.optional(v.number()),
    undoneAt: v.optional(v.number()),
    undoneByName: v.optional(v.string()),
    /** People its way back has taken out so far: it goes in parts, and `undoneAt` comes with the last. */
    undonePeople: v.optional(v.number()),
  })
    .index("by_jobCardId", ["jobCardId"])
    .index("by_jobCardId_and_createdAt", ["jobCardId", "createdAt"]),
  // --- end of Operations ---
});
