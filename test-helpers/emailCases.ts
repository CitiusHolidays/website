import { render } from "@react-email/render";
import { createElement } from "react";
import {
  notificationEmailSummaryDetails,
  renderNotificationEmail,
} from "../convex/crm/notificationEmailContent";
import { buildRevisionNotificationBody } from "../convex/crm/queryStatusPolicy";
import {
  prepareAccountDeletedEmailMessage,
  prepareAppSignInEmailMessage,
  prepareAuthEmailMessage,
} from "../convex/lib/authEmailHtml";
import { type BookingEmailContent, renderBookingEmail } from "../convex/lib/bookingEmailContent";
import { renderTripInviteEmail, type TripInviteEmailContent } from "../convex/lib/tripInviteEmail";
import ContactFormEmail from "../src/emails/ContactFormEmail";
import { contactEmailText } from "../src/lib/contact/contactEmailContent";

/**
 * Every email that uses the shared frame, filled by the product's own builders with made-up people.
 * The staff notices are one per title and, where a title has more than one sentence, one per
 * sentence.
 */

export interface SampleEmail {
  html: string;
  subject: string;
  text: string;
}
type EmailCase = () => Promise<SampleEmail>;
type Row = [label: string, value: string];

const SITE = "https://www.citiusholidays.com";
const LONG = "Averylongunbrokenreference".repeat(5);

const invite =
  (change: Partial<TripInviteEmailContent> = {}): EmailCase =>
  () =>
    renderTripInviteEmail(
      {
        destination: "Kyoto",
        endDate: "2027-04-04",
        expiresAt: Date.UTC(2027, 0, 14),
        firstName: "Meera",
        startDate: "2027-03-28",
        ...change,
      },
      SITE
    );

const BOOKING: BookingEmailContent["booking"] = {
  amountMinor: 48_600_000,
  currency: "INR",
  endDate: "2027-04-04",
  paymentReference: "pay_SAMPLE4821",
  reference: "CIT-2027-0148",
  startDate: "2027-03-28",
  travellers: 2,
  tripName: "Kyoto in Blossom",
};
const ISSUED = { invoiceNumber: "WEB/2627/00041", status: "issued" } as const;

const booking =
  (
    change: Partial<Omit<BookingEmailContent, "booking">> = {},
    bookingChange: Partial<BookingEmailContent["booking"]> = {}
  ): EmailCase =>
  () =>
    renderBookingEmail(
      {
        booking: { ...BOOKING, ...bookingChange },
        invoice: ISSUED,
        kind: "booking_confirmation",
        recipientName: "Meera Kapadia",
        refund: null,
        ...change,
      },
      { accountUrl: `${SITE}/account` }
    );

const signIn =
  (purpose: "password_reset" | "verification", greetingName: string): EmailCase =>
  () =>
    prepareAuthEmailMessage({
      ctaHref: `${SITE}/auth/${purpose}?token=sample&callbackURL=%2Faccount`,
      greetingName,
      purpose,
    });

const enquiry =
  (phone?: string): EmailCase =>
  async () => {
    const fields = {
      email: "ishaan@example.com",
      message:
        "We are 40 people and would like three nights in Jaipur.\n\nCould you send two options?",
      name: "Ishaan Mehta",
      subject: "Dealer meet in Jaipur",
    };
    return {
      html: await render(
        createElement(ContactFormEmail, { ...fields, phone, receivedAt: "31/12/2026, 14:30" })
      ),
      subject: `Contact Form Submission: ${fields.subject}`,
      text: contactEmailText({ ...fields, phone }),
    };
  };

const notice =
  (title: string, body: string, details: Row[] | null, entityType = "query"): EmailCase =>
  async () => ({
    ...(await renderNotificationEmail({
      body,
      details: notificationEmailSummaryDetails(
        details && {
          rows: details.map(([label, value]) => ({ label, value })),
          title: "Record details",
        },
        entityType
      ),
      href: `${SITE}/portal/queries?open=${entityType}&id=sample&from=email`,
      title,
    })),
    subject: `Citius Connect: ${title}`,
  });

const QUERY: Row[] = [
  ["Query", "Q-0264"],
  ["Client", "Larkfield Instruments"],
  ["Destination", "Phuket"],
  ["Pax", "120"],
  ["Travel dates", "18/02/2027 to 22/02/2027"],
  ["Query type", "MICE"],
  ["Travel type", "International"],
  ["Sales decision", "Date/Destination Change Required"],
  ["Contracting status", "Proposal in Progress"],
  ["Sales SPOC", "Anaya Rao"],
  ["Contracting SPOC", "Kabir Sethi"],
  ["Ticketing Scope", "Group flights"],
  ["Budget per Person", "INR 90,000"],
  ["Notes", "Private staff note"],
];
const JOB_CARD: Row[] = [
  ["Job Card", "JC-0091"],
  ["Query", "Q-0264"],
  ["Client", "Larkfield Instruments"],
  ["Destination", "Phuket"],
  ["Confirmed pax", "120"],
  ["Rooms", "60"],
  ["Travel dates", "18/02/2027 to 22/02/2027"],
  ["Status", "Open"],
];
const LEAVE: Row[] = [
  ["Staff member", "Anaya Rao"],
  ["Department", "Sales"],
  ["Leave type", "CL"],
  ["Dates", "04/01/2027 to 05/01/2027"],
  ["Status", "Pending"],
  ["Reason", "Private reason"],
];
const EXPENSE: Row[] = [
  ["Category", "Transport"],
  ["Job Card", "JC-0091"],
  ["Tour manager", "Kabir Sethi"],
  ["Expense date", "19/02/2027"],
  ["Amount", "THB 4,200"],
  ["Approval status", "Pending"],
];
const TICKET: Row[] = [
  ["Ticket", "Pending ticket number"],
  ["Traveller", "Meera Kapadia"],
  ["Job Card", "JC-0091"],
  ["PNR", "SMPL42"],
  ["Status", "Name Change Required"],
];
const INVOICE: Row[] = [
  ["Invoice", "INV-0311"],
  ["Client", "Larkfield Instruments"],
  ["Due date", "15/12/2026"],
  ["Expected amount", "INR 12,00,000"],
  ["Received amount", "INR 8,00,000"],
  ["Balance amount", "INR 4,00,000"],
];
const ENQUIRY: Row[] = [
  ["Name", "Ishaan Mehta"],
  ["Email", "ishaan@example.com"],
  ["Phone", "+91 90000 00000"],
  ["Destination", "Jaipur"],
  ["Notes", "Please call after 4 pm.\nWe are 40 people <roughly>."],
];
const TOUR_MANAGER: Row[] = [
  ["Tour manager", "Kabir Sethi"],
  ["Job Card", "JC-0091"],
  ["Reporting instructions", `Meet the group at arrivals.\nCarry the rooming list. ${LONG}`],
  ["Email", "kabir.sethi.with.a.long.name@example.com"],
  ["Pax", "0"],
];
const PROPOSAL: Row[] = [
  ["Proposal", "PR-0117"],
  ["Client", "Larkfield Instruments"],
  ["Status", "Sent to Sales"],
  ["Selling Price per Person", "INR 1,05,000"],
  ["Cost price / pax", "INR 90,000"],
];
const APPROVAL: Row[] = [
  ["Approval", "APR-0031"],
  ["Type", "Expense"],
  ["Amount", "THB 4,200"],
  ["Requested by", "Kabir Sethi"],
];

const REVISION = buildRevisionNotificationBody(
  {
    contractingStatus: "Proposal in progress",
    destination: "Bali",
    queryCode: "Q-0264",
    salesStatus: "Proposal in discussion",
    travelEndDate: "2027-02-15",
    travelStartDate: "2027-02-11",
  },
  {
    destination: "Phuket",
    queryId: "sample",
    salesStatus: "Date/Destination Change Required",
    travelEndDate: "2027-02-22",
    travelStartDate: "2027-02-18",
  }
);

const NOTICES: [title: string, body: string, details: Row[] | null, entityType?: string][] = [
  [
    "New website enquiry",
    "New inbound lead from Website: Ishaan Mehta",
    ENQUIRY,
    "inboundQueryIntent",
  ],
  [
    "Qualified inbound query",
    "New inbound lead from AI Concierge: Ishaan Mehta",
    ENQUIRY,
    "inboundQueryIntent",
  ],
  [
    "Query ready for assignment",
    "Q-0264 was raised by Sales. Review and assign contracting and ticketing teams.",
    QUERY,
  ],
  [
    "Query submitted to Contracting",
    "Q-0264 was submitted by Sales and is ready for assigned proposal work.",
    QUERY,
  ],
  [
    "Query team assigned by Sales",
    "Q-0264 was assigned to Kabir Sethi with Ticketing Scope: Group flights.",
    QUERY,
  ],
  ["Query team assignment updated", "Q-0264 was assigned to Kabir Sethi.", QUERY],
  [
    "Assign Ticketing SPOC",
    "Q-0264 was raised by Sales with Ticketing Scope Group flights. Assign a Ticketing SPOC before proposal work completes.",
    QUERY,
  ],
  ["Contracting assignment", "You were assigned as contracting SPOC for Q-0264.", QUERY],
  ["Ticketing assignment", "You were assigned as ticketing SPOC for Q-0264.", QUERY],
  [
    "Operations assignment",
    "You were assigned as operations owner for JC-0091.",
    JOB_CARD,
    "jobCard",
  ],
  ["Job Card assigned", "Q-0264 is assigned to you for Job Card creation.", QUERY],
  [
    "Query submitted for proposal work",
    "Q-0264 was submitted by Sales and is ready for contracting proposal work.",
    QUERY,
  ],
  [
    "Query submitted for ticketing inputs",
    "Q-0264 was submitted by Sales and is ready for ticketing inputs.",
    QUERY,
  ],
  ["Revise proposal", REVISION, QUERY],
  ["Revise proposal costing", REVISION, QUERY],
  ["Sales revision — ticketing oversight", REVISION, QUERY],
  ["Sales revision — contracting oversight", REVISION, QUERY],
  ["Sales revision — operations oversight", REVISION, QUERY],
  [
    "Proposal ready for review",
    "PR-0117 for Q-0264 is ready. Review costing and use Sales Decision on the query.",
    QUERY,
  ],
  ["Proposal document uploaded", "PR-0117 proposal document is available for Q-0264.", QUERY],
  ["Proposal document revised", "PR-0117 proposal document was revised for Q-0264.", QUERY],
  [
    "Proposal access shared",
    "PR-0117 was shared with you for collaboration.",
    PROPOSAL,
    "proposal",
  ],
  ["Job Card access shared", "JC-0091 was shared with you for collaboration.", JOB_CARD, "jobCard"],
  ["Order confirmed", "Q-0264 has been confirmed by Sales.", QUERY],
  [
    "Order confirmed — prepare operations",
    "Q-0264 was confirmed by Sales. Accounts will open a Job Card; contracting, operations, and ticketing can begin traveller master, tickets, passport, visa, and tour manager work.",
    QUERY,
  ],
  [
    "Order confirmed on your query",
    "Q-0264 was confirmed. Prepare ticketing once the Job Card opens.",
    QUERY,
  ],
  [
    "Order confirmed — open Job Card",
    "Q-0264 is confirmed. Create the Job Card in Accounts.",
    QUERY,
  ],
  ["Order lost", "Q-0264 was marked lost by Sales.", QUERY],
  ["Order lost on your query", "Q-0264 was marked lost by Sales.", QUERY],
  [
    "Job Card opened — start operations",
    "JC-0091 is live for Q-0264 (Larkfield Instruments, Phuket, 120 pax, 2027-02-18, Contracting Kabir Sethi, Ticketing unassigned). Begin traveller master, tickets, passport, visa, and tour manager work.",
    JOB_CARD,
    "jobCard",
  ],
  [
    "Job Card opened on your query",
    "JC-0091 is ready. Begin ticketing for this departure.",
    JOB_CARD,
    "jobCard",
  ],
  ["Job Card opened", "JC-0091 has been created and is ready for operations.", JOB_CARD, "jobCard"],
  [
    "Tour Manager allocated",
    `You were allocated as Tour Manager for JC-0091: Larkfield Instruments - Phuket - ${LONG}`,
    TOUR_MANAGER,
    "tourManager",
  ],
  [
    "Tour Manager allocation updated",
    "You were allocated as Tour Manager for JC-0091.",
    TOUR_MANAGER,
    "tourManager",
  ],
  ["Ticketing action needed", "A ticket in JC-0091 requires a name change.", TICKET, "ticket"],
  [
    "Expense manager approval requested",
    "Transport expense for THB 4,200 needs your approval.",
    EXPENSE,
    "expense",
  ],
  [
    "Expense finance approval requested",
    "APR-0031: Transport expense is manager-approved and needs Finance approval.",
    APPROVAL,
    "approval",
  ],
  ["Expense approved", "Transport expense was approved by Finance.", EXPENSE, "expense"],
  [
    "Expense rejected",
    "Transport expense was rejected by Finance. Reason: The receipt is missing.",
    EXPENSE,
    "expense",
  ],
  [
    "Approval Approved",
    "APR-0031: Transport expense for THB 4,200. Note: Paid with the June claims.",
    APPROVAL,
    "approval",
  ],
  [
    "Approval Needs Info",
    "APR-0031: Transport expense for THB 4,200. Note: Which trip was this for?",
    APPROVAL,
    "approval",
  ],
  [
    "Approval Rejected",
    "APR-0031: Transport expense for THB 4,200. Reason: The receipt is missing.",
    APPROVAL,
    "approval",
  ],
  [
    "Leave awaiting your approval",
    "Anaya Rao requested CL leave from 2027-01-04 to 2027-01-05. You are the department head approver.",
    LEAVE,
    "leave",
  ],
  [
    "Leave submitted for HR review",
    "Anaya Rao requested CL leave from 2027-01-04 to 2027-01-05. HR final approval is required after the head approver decides.",
    LEAVE,
    "leave",
  ],
  [
    "Leave awaiting final authority approval",
    "Anaya Rao's leave request has Level 1 approval and needs your final authority review.",
    LEAVE,
    "leave",
  ],
  [
    "Leave ready for HR approval",
    "Anaya Rao's leave request has prior approval and needs HR final review.",
    LEAVE,
    "leave",
  ],
  [
    "Post-tour report submitted",
    "The internal report for JC-0091 is ready to read in Citius Connect.",
    null,
    "postTourReport",
  ],
  ["Confirmed query needs Job Card", "Q-0264 is confirmed but no Job Card has been opened.", QUERY],
  ["Query needs Contracting SPOC", "Q-0264 has no Contracting SPOC after 24 hours.", QUERY],
  [
    "Job Card needs operations owner",
    "JC-0091 has no operations owner after 24 hours.",
    JOB_CARD,
    "jobCard",
  ],
  [
    "Visa blockers before departure",
    "JC-0091 departs within 14 days and visa readiness is incomplete.",
    JOB_CARD,
    "jobCard",
  ],
  [
    "Ticket blockers before departure",
    "JC-0091 departs within 14 days and tickets are not fully issued.",
    JOB_CARD,
    "jobCard",
  ],
  [
    "Passport validity blocks departure",
    "JC-0091 has passport validity that blocks departure readiness.",
    JOB_CARD,
    "jobCard",
  ],
  ["Ticket needs attention", "Ticket SMPL42 is marked Name Change Required.", TICKET, "ticket"],
  ["Invoice has overdue balance", "INV-0311 has an overdue balance.", INVOICE, "invoice"],
];

/** A title that says something else in another case. The key says which case it is. */
const OTHER_WORDING = {
  "Approval Rejected, no reason": [
    "Approval Rejected",
    "APR-0031: Transport expense for THB 4,200",
    APPROVAL,
    "approval",
  ],
  "Assign Ticketing SPOC, sent when Sales assigns a team": [
    "Assign Ticketing SPOC",
    "Q-0264 was assigned to Kabir Sethi with Ticketing Scope: Group flights.",
    QUERY,
  ],
  "Contracting assignment, on a Job Card": [
    "Contracting assignment",
    "You were assigned as contracting SPOC for JC-0091.",
    JOB_CARD,
    "jobCard",
  ],
  "Expense rejected, by the manager": [
    "Expense rejected",
    "Transport expense was rejected by your reporting manager. Reason: The receipt is missing.",
    EXPENSE,
    "expense",
  ],
  "Job Card opened on your query, to contracting": [
    "Job Card opened on your query",
    "JC-0091 is ready. Continue contracting and coordinate operations deliverables.",
    JOB_CARD,
    "jobCard",
  ],
  "Job Card opened, to finance": [
    "Job Card opened",
    "JC-0091 has been created and is ready for finance tracking.",
    JOB_CARD,
    "jobCard",
  ],
  "Leave awaiting your approval, no head approver": [
    "Leave awaiting your approval",
    "Anaya Rao requested CL leave from 2027-01-04 to 2027-01-05. Anaya Rao has no head approver, so a Director or Admin approves first.",
    LEAVE,
    "leave",
  ],
  "Order confirmed on your query, to contracting": [
    "Order confirmed on your query",
    "Q-0264 was confirmed. Prepare revised costing if needed and coordinate operations once the Job Card opens.",
    QUERY,
  ],
  "Proposal document revised, no sales owner": [
    "Proposal document revised",
    "PR-0117 proposal document was revised.",
    PROPOSAL,
    "proposal",
  ],
  "Proposal document uploaded, no sales owner": [
    "Proposal document uploaded",
    "PR-0117 proposal document is available for review.",
    PROPOSAL,
    "proposal",
  ],
  "Proposal ready for review, no sales owner": [
    "Proposal ready for review",
    "PR-0117 has been submitted by Contracting. Open the linked query to review and decide.",
    QUERY,
  ],
  "Query ready for assignment, sent when Sales submits": [
    "Query ready for assignment",
    "Q-0264 was submitted by Sales. Review and assign contracting and ticketing teams.",
    QUERY,
  ],
  "Ticketing action needed, reissue": [
    "Ticketing action needed",
    "A ticket in JC-0091 requires a reissue.",
    TICKET,
    "ticket",
  ],
  "Ticketing assignment, on a Job Card": [
    "Ticketing assignment",
    "You were assigned as ticketing owner for JC-0091.",
    JOB_CARD,
    "jobCard",
  ],
} satisfies Record<string, (typeof NOTICES)[number]>;

/** The four to look at first, and the ones a real inbox test sends. */
export const FOUR_SAMPLES = [
  "Trip invite",
  "Booking confirmed",
  "Staff notice: Revise proposal",
  "Reset password",
] as const;

const CASES = {
  "Account deleted": () => prepareAccountDeletedEmailMessage({ contactHref: `${SITE}/contact` }),
  "App sign-in link": () =>
    prepareAppSignInEmailMessage({ ctaHref: `${SITE}/app/sign-in#token=sample` }),
  "Booking confirmed": booking(),
  "Booking confirmed, another currency": booking({}, { amountMinor: 512_050, currency: "USD" }),
  "Booking confirmed, invoice being prepared": booking({ invoice: { status: "preparing" } }),
  "Booking confirmed, no invoice": booking({ invoice: null }, { paymentReference: "" }),
  "Refund started": booking({
    kind: "booking_refund",
    refund: { amountMinor: 48_600_000, reference: "rfnd_SAMPLE77" },
  }),
  "Refund started, amount not known": booking({ kind: "booking_refund" }),
  "Reset password": signIn("password_reset", "Meera Kapadia"),
  "Tax invoice ready": booking({ kind: "booking_invoice_ready" }),
  "Trip invite": invite(),
  "Trip invite, one day": invite({ endDate: "2027-03-28" }),
  "Trip invite, place and dates not set": invite({ destination: "", endDate: "", startDate: "" }),
  "Verify email": signIn("verification", "there"),
  "Website enquiry": enquiry("+91 90000 00000"),
  "Website enquiry, no phone": enquiry(),
  ...Object.fromEntries(
    [...NOTICES.map((mail) => [mail[0], mail] as const), ...Object.entries(OTHER_WORDING)].map(
      ([name, mail]) => [`Staff notice: ${name}`, notice(...mail)]
    )
  ),
} satisfies Record<string, EmailCase>;

/** Every case by name. */
export const EMAIL_CASES = new Map<string, EmailCase>(Object.entries(CASES));
