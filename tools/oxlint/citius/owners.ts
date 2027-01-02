/**
 * The writes that carry a rule with them. Each guard names the one module that may make them, so an
 * import, a second form or a delete path cannot forget the rule. Add a guard here, not in the rule.
 */
export interface WriteGuard {
  /** The name in allowances.json and in docs/agents/guards.md. */
  id: string;
  /** What to do instead, said to the worker. */
  instead: string;
  owner: string;
  tables: Record<string, readonly string[]>;
  what: string;
}

export const WRITE_GUARDS: readonly WriteGuard[] = [
  {
    id: "pnr-issued-seats",
    instead: "applyTicketStatusTransitionEffects or releaseIssuedSeats",
    owner: "convex/crm/ticketStatusPolicy.ts",
    tables: { pnrs: ["issuedSeats"] },
    what: "how many seats of a PNR are issued",
  },
  {
    id: "pnr-total-seats",
    instead: "handleCreatePnr or handleUpdatePnr, which refuse fewer seats than are issued",
    owner: "convex/crm/pnrCommands.ts",
    tables: { pnrs: ["totalSeats"] },
    what: "how many seats a PNR holds",
  },
  {
    id: "ticket-seats",
    instead: "handleSaveSeatAllocation or updateTravellerTicketSeats, which keep seats apart",
    owner: "convex/crm/seatCommands.ts",
    tables: { seatAllocations: ["seatNumber", "status", "travellerId"], tickets: ["seatNumber"] },
    what: "which seat a traveller has",
  },
  {
    id: "traveller-contact",
    instead: "the traveller edit in travellers.ts, which ends the old invite and resets consent",
    owner: "convex/crm/travellers.ts",
    tables: { travellers: ["contactNo", "email"] },
    what: "a traveller's phone or email",
  },
  {
    id: "order-status",
    instead: "the handlers in queryCommands.ts, which stamp the change and hold decided orders",
    owner: "convex/crm/queryCommands.ts",
    tables: { queries: ["contractingStatus", "leadStage", "salesStatus"] },
    what: "the Sales or Contracting status of an order",
  },
  {
    id: "job-card-dates",
    instead: "handleJobCardUpdate, or creation in jobCardCreation.ts",
    owner: "convex/crm/jobCardCommands.ts",
    tables: { jobCards: ["travelEndDate", "travelStartDate"] },
    what: "a Job Card's trip dates, which decide when passports are deleted",
  },
  {
    id: "batch-dates",
    instead: "the handlers in jobCardTravelBatchCommands.ts",
    owner: "convex/crm/jobCardTravelBatchCommands.ts",
    tables: { travelBatches: ["travelEndDate", "travelStartDate"] },
    what: "a Travel Batch's trip dates, which decide when passports are deleted",
  },
  {
    id: "invoice-money",
    instead: "applyPaymentLinkMoney or the invoice handlers, which work out the balance",
    owner: "convex/crm/invoiceCommands.ts",
    tables: {
      invoices: ["balanceAmount", "expectedAmount", "hasOutstandingBalance", "receivedAmount"],
    },
    what: "an invoice's amounts",
  },
  {
    id: "booking-money",
    instead: "the payment transitions in bookings.ts",
    owner: "convex/bookings.ts",
    tables: {
      bookingPaymentEvents: ["paidAmount", "refundAmount"],
      bookings: ["refundAmount", "status", "totalAmount"],
    },
    what: "what a booking costs, has paid or was refunded",
  },
  {
    id: "payment-link-money",
    instead: "the ledger in paymentLinkLedger.ts",
    owner: "convex/crm/paymentLinkLedger.ts",
    tables: {
      paymentLinks: [
        "amountMinor",
        "paidInOtherCurrency",
        "receivedMinor",
        "refundedMinor",
        "status",
        "statusBeforeMoney",
        "unappliedRefundMinor",
      ],
    },
    what: "a payment link's amount or status",
  },
  {
    id: "unbooked-payment",
    instead: "the notice handler in unbookedPayments.ts, which writes each payment once",
    owner: "convex/unbookedPayments.ts",
    tables: { unbookedPayments: ["amountMinor", "currency", "orderId", "paidAt", "paymentId"] },
    what: "a payment that no booking has",
  },
  {
    id: "expense-decision",
    instead:
      "decideForFinance or setExpensePaidBack, which check who decides, close the request and keep the history",
    owner: "convex/crm/expenseDecision.ts",
    tables: {
      expenseEntries: [
        "approvalStatus",
        "financeReviewStatus",
        "financeReviewedAt",
        "financeReviewedBy",
        "financeReviewedByName",
        "reimbursementStatus",
      ],
    },
    what: "what Finance decided on an expense, and whether it was paid back",
  },
  {
    id: "passport-details",
    instead:
      "savePassportDetails or saveImportedPassport, which end the staff check and the visa desk's note when the number or a date changes, and forgetPassportCopies where a passport goes",
    owner: "convex/crm/passportDetailsWrite.ts",
    tables: {
      passportDetails: ["encryptedPayload", "expiryDate"],
      passportVisaDeskChecks: ["at", "by", "byName", "jobCardId", "revision", "travellerId"],
      travellers: ["passportExpiryDate"],
    },
    what: "a passport's number and dates, or the note that the visa desk checked them",
  },
  {
    id: "traveller-phones",
    instead:
      "recordPhoneAgreement, recordPhoneStop or recordStopByPhone, and forgetTravellerPhones where a traveller goes",
    owner: "convex/lib/customerPhoneConsent.ts",
    tables: {
      customerPhoneConsents: ["action", "at", "contactId", "travellerId"],
      customerPhoneContacts: ["agreedAt", "phone", "stoppedAt"],
    },
    what: "who agreed to phone messages, or the STOP of a number",
  },
  {
    id: "kept-stop",
    instead: "recordStopByPhone or forgetTravellerPhones, which keep a STOP without its number",
    owner: "convex/lib/customerPhoneStops.ts",
    tables: { customerPhoneStops: ["phoneHash", "stoppedAt"] },
    what: "the STOP of a number nobody here has any more",
  },
  {
    id: "staff-sign-in",
    instead: "linkAuthUserId or upsertStaff, which check who else holds the sign-in",
    owner: "convex/crm/staff.ts",
    tables: { staffUsers: ["authUserId", "email", "emailNormalized"] },
    what: "which sign-in belongs to a staff member",
  },
];

/** Modules whose job is to write a table named by their caller. Their callers are checked instead. */
export const ANY_TABLE_WRITERS = new Set([
  "convex/authIdentityMigration.ts",
  "convex/crm/listSearch.ts",
]);

/** Deleting one of these also clears what hangs off it, which only the named module does. */
export const DELETE_OWNERS = new Map([
  ["customerPhoneConsents", "convex/lib/customerPhoneConsent.ts"],
  ["customerPhoneContacts", "convex/lib/customerPhoneConsent.ts"],
  ["customerPhoneStops", "convex/lib/customerPhoneStops.ts"],
  ["invoices", "convex/crm/invoiceCommands.ts"],
  ["jobCards", "convex/crm/lib/presentation.ts"],
  ["paymentLinks", "convex/crm/paymentLinks.ts"],
  ["pnrs", "convex/crm/pnrCommands.ts"],
  ["queries", "convex/crm/queryDeletion.ts"],
  ["seatAllocations", "convex/crm/seatCommands.ts"],
  ["staffUsers", "convex/crm/staff.ts"],
  ["tickets", "convex/crm/ticketCommands.ts"],
  ["travellers", "convex/crm/travellers.ts"],
]);
