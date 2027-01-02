/**
 * The writes that carry a rule with them. Each guard names the one module that may make them, so an
 * import, a second form or a delete path cannot forget the rule. Add a guard here, not in the rule.
 */
/** One function to call instead. A test checks that it is there, exported and named as it is called. */
export interface Call {
  /** Where it is, when not in the owner's file. */
  file?: string;
  /** A plain function by its name, a registered one by its reference: `internal.crm.staff.linkAuthUserId`. */
  name: string;
  /** The case it is for, read after "for". */
  when: string;
}

export interface WriteGuard {
  /** What else a caller has to know, as a sentence. */
  also?: string;
  /** What to do instead, said to the worker. */
  calls: readonly Call[];
  /** The name in allowances.json and in docs/agents/guards.md. */
  id: string;
  owner: string;
  tables: Record<string, readonly string[]>;
  what: string;
}

/** A function whose name starts with handle reads who is signed in, so a job by itself cannot call it. */
const SIGNED_IN = "Each needs a signed-in person who may.";

export const WRITE_GUARDS: readonly WriteGuard[] = [
  {
    calls: [
      { name: "applyTicketStatusTransitionEffects", when: "a ticket whose status, PNR or traveller changes" },
      { name: "releaseIssuedSeats", when: "tickets that are deleted" },
      { name: "recountIssuedSeats", when: "a PNR that got several tickets at once" },
    ],
    id: "pnr-issued-seats",
    owner: "convex/crm/ticketStatusPolicy.ts",
    tables: { pnrs: ["issuedSeats"] },
    what: "how many seats of a PNR are issued",
  },
  {
    also: "The two that start with handle need a signed-in person who may.",
    calls: [
      { name: "handleCreatePnr", when: "a PNR that staff add" },
      { name: "handleUpdatePnr", when: "one they change, never to fewer seats than are issued" },
      { name: "insertImportedPnr", when: "a PNR from a sheet" },
      { name: "syncPnrSeatsAfterImport", when: "its seats after the sheet's tickets" },
    ],
    id: "pnr-total-seats",
    owner: "convex/crm/pnrCommands.ts",
    tables: { pnrs: ["totalSeats"] },
    what: "how many seats a PNR holds",
  },
  {
    also: "The two that start with handle need a signed-in person who may.",
    calls: [
      { name: "handleSaveSeatAllocation", when: "a new seat row" },
      { name: "handleUpdateSeatAllocation", when: "a change to one" },
      { name: "updateTravellerTicketSeats", when: "the seat on a traveller's tickets" },
    ],
    id: "ticket-seats",
    owner: "convex/crm/seatCommands.ts",
    tables: { seatAllocations: ["seatNumber", "status", "travellerId"], tickets: ["seatNumber"] },
    what: "which seat a traveller has",
  },
  {
    also: "It needs the access of the signed-in person.",
    calls: [
      { name: "editTraveller", when: "a new phone or email, which ends the old invite and resets consent" },
    ],
    id: "traveller-contact",
    owner: "convex/crm/travellers.ts",
    tables: { travellers: ["contactNo", "email"] },
    what: "a traveller's phone or email",
  },
  {
    also: SIGNED_IN,
    calls: [
      { name: "handleSubmitToContracting", when: "an order that goes to Contracting" },
      { name: "handleUpdateContractingProgress", when: "what Contracting reports" },
      { name: "handleApplySalesDecision", when: "what Sales decides" },
    ],
    id: "order-status",
    owner: "convex/crm/queryCommands.ts",
    tables: { queries: ["contractingStatus", "leadStage", "salesStatus"] },
    what: "the Sales or Contracting status of an order",
  },
  {
    also: SIGNED_IN,
    calls: [
      { name: "handleJobCardUpdate", when: "a change of dates" },
      { file: "convex/crm/jobCardCreation.ts", name: "handleCreateFromQuery", when: "a new Job Card" },
    ],
    id: "job-card-dates",
    owner: "convex/crm/jobCardCommands.ts",
    tables: { jobCards: ["travelEndDate", "travelStartDate"] },
    what: "a Job Card's trip dates, which decide when passports are deleted",
  },
  {
    also: SIGNED_IN,
    calls: [
      { name: "handleCreateTravelBatch", when: "a new Travel Batch" },
      { name: "handleUpdateTravelBatch", when: "a change to one" },
    ],
    id: "batch-dates",
    owner: "convex/crm/jobCardTravelBatchCommands.ts",
    tables: { travelBatches: ["travelEndDate", "travelStartDate"] },
    what: "a Travel Batch's trip dates, which decide when passports are deleted",
  },
  {
    also: "The two that start with handle need a signed-in person who may.",
    calls: [
      { name: "applyPaymentLinkMoney", when: "money that came in or went back on a payment link" },
      { name: "handleCreateInvoice", when: "a new invoice" },
      { name: "handleUpdateInvoice", when: "amounts that staff change" },
    ],
    id: "invoice-money",
    owner: "convex/crm/invoiceCommands.ts",
    tables: {
      invoices: ["balanceAmount", "expectedAmount", "hasOutstandingBalance", "receivedAmount"],
    },
    what: "an invoice's amounts",
  },
  {
    also: "Only a caller that has checked the notice with Cashfree may.",
    calls: [
      { name: "confirmBookingByOrderIdHandler", when: "a payment that Cashfree confirmed" },
      { name: "markPaymentFailedByOrderIdHandler", when: "one that failed" },
      { name: "api.bookings.markRefundedByPaymentId", when: "a refund, with the server's payment secret" },
    ],
    id: "booking-money",
    owner: "convex/bookings.ts",
    tables: {
      bookingPaymentEvents: ["paidAmount", "refundAmount"],
      bookings: ["refundAmount", "status", "totalAmount"],
    },
    what: "what a booking costs, has paid or was refunded",
  },
  {
    calls: [
      { name: "settleLink", when: "money on a link" },
      { file: "convex/crm/paymentLinks.ts", name: "insertLink", when: "a new link, which starts at zero" },
    ],
    id: "payment-link-money",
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
    calls: [
      { name: "scheduleUnbookedPayment", when: "a payment whose order has no booking, and it is written once" },
    ],
    id: "unbooked-payment",
    owner: "convex/unbookedPayments.ts",
    tables: { unbookedPayments: ["amountMinor", "currency", "orderId", "paidAt", "paymentId"] },
    what: "a payment that no booking has",
  },
  {
    also: "Both need a signed-in person who may decide on that expense.",
    calls: [
      { name: "decideForFinance", when: "Finance's yes, no or question" },
      { name: "handleSetExpensePaidBack", when: "an expense that was paid back, or was not" },
    ],
    id: "expense-decision",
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
    also: "Saving ends the staff check and the visa desk's note when the number or a date changes.",
    calls: [
      { name: "savePassportDetails", when: "details that staff or a reading give" },
      { name: "saveImportedPassport", when: "the passport of a row in a sheet" },
      { name: "saveVisaDeskNote", when: "the visa desk's note" },
      { name: "forgetPassportCopies", when: "a passport that goes" },
    ],
    id: "passport-details",
    owner: "convex/crm/passportDetailsWrite.ts",
    tables: {
      passportDetails: ["encryptedPayload", "expiryDate"],
      passportVisaDeskChecks: ["at", "by", "byName", "jobCardId", "revision", "travellerId"],
      travellers: ["passportExpiryDate"],
    },
    what: "a passport's number and dates, or the note that the visa desk checked them",
  },
  {
    calls: [
      { name: "recordPhoneAgreement", when: "a traveller's yes" },
      { name: "recordAccountAgreement", when: "a yes in the Travel Account" },
      { name: "recordPhoneStop", when: "a STOP that staff or the Account record" },
      { name: "recordStopByPhone", when: "a STOP that came as a reply" },
      { name: "forgetTravellerPhones", when: "a traveller who goes" },
    ],
    id: "traveller-phones",
    owner: "convex/lib/customerPhoneConsent.ts",
    tables: {
      customerPhoneConsents: ["action", "at", "contactId", "travellerId"],
      customerPhoneContacts: ["agreedAt", "phone", "stoppedAt"],
    },
    what: "who agreed to phone messages, or the STOP of a number",
  },
  {
    calls: [
      { file: "convex/lib/customerPhoneConsent.ts", name: "recordStopByPhone", when: "a STOP from a number we hold nothing for" },
      { file: "convex/lib/customerPhoneConsent.ts", name: "forgetTravellerPhones", when: "a traveller who goes" },
    ],
    id: "kept-stop",
    owner: "convex/lib/customerPhoneStops.ts",
    tables: { customerPhoneStops: ["phoneHash", "stoppedAt"] },
    what: "the STOP of a number nobody here has any more",
  },
  {
    calls: [
      { name: "internal.crm.staff.linkAuthUserId", when: "the sign-in of a staff member" },
      { name: "api.crm.staff.upsertStaff", when: "their email, as somebody who manages staff" },
    ],
    id: "staff-sign-in",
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

export interface DeleteOwner {
  also?: string;
  /** None where nothing may delete it, and then `also` says so. */
  calls: readonly Call[];
  owner: string;
}

const PHONE_DELETES: DeleteOwner = {
  also: "Never the last one for a person: it takes everybody's agreements, and the STOP with them.",
  calls: [
    { name: "forgetTravellerPhones", when: "a traveller who goes, which keeps their STOP and what others agreed to" },
    { name: "leavePhoneContact", when: "an account that is deleted, which keeps what others agreed to" },
    { name: "forgetUnusedPhone", when: "a traveller past the keeping time" },
    { name: "forgetPhoneContact", when: "a number that nobody agreed on, proved or stopped" },
  ],
  owner: "convex/lib/customerPhoneConsent.ts",
};

/** Deleting one of these also clears what hangs off it, which only the named module does. */
export const DELETE_OWNERS = new Map<string, DeleteOwner>([
  ["customerPhoneConsents", PHONE_DELETES],
  ["customerPhoneContacts", PHONE_DELETES],
  [
    "customerPhoneStops",
    {
      also: "Nothing else ends a kept STOP.",
      calls: [
        { file: "convex/lib/customerPhoneConsent.ts", name: "openContact", when: "a number that is used again, which takes its STOP along" },
      ],
      owner: "convex/lib/customerPhoneStops.ts",
    },
  ],
  [
    "invoices",
    {
      also: "It needs a signed-in person who may.",
      calls: [
        { name: "handleRemoveInvoice", when: "an invoice, which is refused while it has money from a link" },
      ],
      owner: "convex/crm/invoiceCommands.ts",
    },
  ],
  [
    "jobCards",
    {
      also: "The caller checks who may.",
      calls: [
        { name: "deleteJobCardCascade", when: "a Job Card with all that hangs off it" },
      ],
      owner: "convex/crm/lib/presentation.ts",
    },
  ],
  [
    "paymentLinks",
    {
      also: "A payment link is closed and never deleted, until the clean-up of old financial records takes it with its invoice.",
      calls: [],
      owner: "convex/crm/paymentLinks.ts",
    },
  ],
  [
    "pnrs",
    {
      also: "It needs the access of the signed-in person.",
      calls: [
        { name: "deletePnrRecord", when: "a PNR" },
      ],
      owner: "convex/crm/pnrCommands.ts",
    },
  ],
  [
    "queries",
    {
      also: "It needs a signed-in person who may.",
      calls: [
        { name: "handleQueryRemove", when: "a query" },
      ],
      owner: "convex/crm/queryDeletion.ts",
    },
  ],
  [
    "seatAllocations",
    {
      also: "It needs the access of the signed-in person.",
      calls: [
        { name: "deleteSeatAllocationRecord", when: "a seat row, which also takes the seat off the tickets" },
      ],
      owner: "convex/crm/seatCommands.ts",
    },
  ],
  [
    "staffUsers",
    {
      calls: [
        { name: "api.crm.staff.removeStaff", when: "a staff member, as somebody who manages staff" },
      ],
      owner: "convex/crm/staff.ts",
    },
  ],
  [
    "tickets",
    {
      also: "It needs the access of the signed-in person.",
      calls: [
        { name: "deleteTicketRecord", when: "a ticket, which also frees its seat on the PNR" },
      ],
      owner: "convex/crm/ticketCommands.ts",
    },
  ],
  [
    "travellers",
    {
      also: "It needs the access of the signed-in person.",
      calls: [
        { name: "deleteTravellerRecord", when: "a traveller with all that hangs off them" },
      ],
      owner: "convex/crm/travellers.ts",
    },
  ],
]);

const inWords = ({ name, when }: Call) => {
  const call = /^(?:api|internal)\./.test(name) ? `ctx.runMutation(${name}, …)` : name;
  return `\`${call}\` for ${when}`;
};

/** The functions to call, each with its file and its case, and what else the caller has to know. */
export function sayInstead({ also, calls, owner }: DeleteOwner | WriteGuard) {
  const files = [...new Set(calls.map(({ file = owner }) => file))];
  const said = files.map((from) => {
    const there = calls.filter(({ file = owner }) => file === from);
    return `From ${from} call ${there.map(inWords).join("; ")}.`;
  });
  return [...said, ...(also ? [also] : [])].join(" ");
}
