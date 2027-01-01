import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";

export const operationalControlKeyValidator = v.union(
  v.literal("ai.concierge"),
  v.literal("ai.journey_planner"),
  v.literal("customer.arrival_pack"),
  v.literal("crm.customer_trip_access"),
  v.literal("email.auth.account_deleted"),
  v.literal("email.auth.password_reset"),
  v.literal("email.auth.staff_setup"),
  v.literal("email.auth.verification"),
  v.literal("email.crm_retry"),
  v.literal("email.crm_workflow"),
  v.literal("email.customer_booking"),
  v.literal("email.customer_trip_invite"),
  v.literal("files.document_preview_preparation"),
  v.literal("files.trip_passports"),
  v.literal("inbound.crm_intake"),
  v.literal("inbound.info_mailbox_email"),
  v.literal("inbound.sales_bell"),
  v.literal("inbound.sales_email"),
  v.literal("jobs.anonymise_past_travellers"),
  v.literal("jobs.check_cl_sl_leave_lapse"),
  v.literal("jobs.cleanup_ai_runtime"),
  v.literal("jobs.cleanup_passenger_exports"),
  v.literal("jobs.cleanup_portal_rate_limits"),
  v.literal("jobs.cleanup_sacred_bharat_rate_limits"),
  v.literal("jobs.issue_pending_booking_invoices"),
  v.literal("jobs.maintain_google_drive"),
  v.literal("jobs.purge_activity_logs"),
  v.literal("jobs.purge_commercial_files"),
  v.literal("jobs.purge_customer_app_sign_in_links"),
  v.literal("jobs.purge_field_passport_audit"),
  v.literal("jobs.purge_inactive_customer_accounts"),
  v.literal("jobs.purge_office_check_ins"),
  v.literal("jobs.purge_old_feedback"),
  v.literal("jobs.purge_passport_name_scans"),
  v.literal("jobs.purge_passport_scans"),
  v.literal("jobs.purge_unconverted_enquiries"),
  v.literal("jobs.reconcile_crm_metrics"),
  v.literal("jobs.reconcile_list_search"),
  v.literal("jobs.reconcile_proposal_links"),
  v.literal("jobs.reconcile_proposal_relations"),
  v.literal("jobs.reconcile_query_commercial"),
  v.literal("jobs.retire_financial_records"),
  v.literal("jobs.run_workflow_nudges"),
  v.literal("jobs.stamp_finished_trips"),
  v.literal("messages.customer_phone"),
  v.literal("messages.trip_reminders"),
  v.literal("notifications.crm_bell"),
  v.literal("operations.automatic_rooms"),
  v.literal("payments.cashfree_new_order"),
  v.literal("payments.cashfree_payment_links"),
  v.literal("payments.customer_invoice_payments"),
  v.literal("payments.payment_review"),
  v.literal("public.sacred_bharat_001")
);

export type OperationalControlKey =
  | "ai.concierge"
  | "ai.journey_planner"
  | "customer.arrival_pack"
  | "crm.customer_trip_access"
  | "email.auth.account_deleted"
  | "email.auth.password_reset"
  | "email.auth.staff_setup"
  | "email.auth.verification"
  | "email.crm_retry"
  | "email.crm_workflow"
  | "email.customer_booking"
  | "email.customer_trip_invite"
  | "files.document_preview_preparation"
  | "files.trip_passports"
  | "inbound.crm_intake"
  | "inbound.info_mailbox_email"
  | "inbound.sales_bell"
  | "inbound.sales_email"
  | "jobs.anonymise_past_travellers"
  | "jobs.check_cl_sl_leave_lapse"
  | "jobs.cleanup_ai_runtime"
  | "jobs.cleanup_passenger_exports"
  | "jobs.cleanup_portal_rate_limits"
  | "jobs.cleanup_sacred_bharat_rate_limits"
  | "jobs.issue_pending_booking_invoices"
  | "jobs.maintain_google_drive"
  | "jobs.purge_activity_logs"
  | "jobs.purge_commercial_files"
  | "jobs.purge_customer_app_sign_in_links"
  | "jobs.purge_field_passport_audit"
  | "jobs.purge_inactive_customer_accounts"
  | "jobs.purge_office_check_ins"
  | "jobs.purge_old_feedback"
  | "jobs.purge_passport_name_scans"
  | "jobs.purge_passport_scans"
  | "jobs.purge_unconverted_enquiries"
  | "jobs.reconcile_crm_metrics"
  | "jobs.reconcile_list_search"
  | "jobs.reconcile_proposal_links"
  | "jobs.reconcile_proposal_relations"
  | "jobs.reconcile_query_commercial"
  | "jobs.retire_financial_records"
  | "jobs.run_workflow_nudges"
  | "jobs.stamp_finished_trips"
  | "messages.customer_phone"
  | "messages.trip_reminders"
  | "notifications.crm_bell"
  | "operations.automatic_rooms"
  | "payments.cashfree_new_order"
  | "payments.cashfree_payment_links"
  | "payments.customer_invoice_payments"
  | "payments.payment_review"
  | "public.sacred_bharat_001";

export const LEGACY_OPERATIONAL_CONTROL_KEYS = [
  "email.auth",
  "files.document_preview_worker",
  "jobs.scheduled",
] as const;
export type LegacyOperationalControlKey = (typeof LEGACY_OPERATIONAL_CONTROL_KEYS)[number];

export const LEGACY_OPERATIONAL_CONTROL_REPLACEMENTS = {
  "email.auth": ["email.auth.verification", "email.auth.password_reset", "email.auth.staff_setup"],
  "files.document_preview_worker": ["files.document_preview_preparation"],
  "jobs.scheduled": [
    "jobs.check_cl_sl_leave_lapse",
    "jobs.cleanup_ai_runtime",
    "jobs.cleanup_passenger_exports",
    "jobs.cleanup_portal_rate_limits",
    "jobs.cleanup_sacred_bharat_rate_limits",
    "jobs.issue_pending_booking_invoices",
    "jobs.maintain_google_drive",
    "jobs.purge_commercial_files",
    "jobs.purge_customer_app_sign_in_links",
    "jobs.purge_field_passport_audit",
    "jobs.purge_office_check_ins",
    "jobs.purge_passport_name_scans",
    "jobs.reconcile_crm_metrics",
    "jobs.reconcile_list_search",
    "jobs.reconcile_proposal_links",
    "jobs.reconcile_proposal_relations",
    "jobs.reconcile_query_commercial",
    "jobs.run_workflow_nudges",
    "jobs.stamp_finished_trips",
  ],
} as const satisfies Record<LegacyOperationalControlKey, readonly OperationalControlKey[]>;

const LEGACY_CONTROL_KEY_BY_REPLACEMENT = new Map<
  OperationalControlKey,
  LegacyOperationalControlKey
>(
  LEGACY_OPERATIONAL_CONTROL_KEYS.flatMap((legacyKey) =>
    LEGACY_OPERATIONAL_CONTROL_REPLACEMENTS[legacyKey].map((replacementKey) => [
      replacementKey,
      legacyKey,
    ])
  )
);
const LEGACY_CONTROL_KEYS = new Set<string>(LEGACY_OPERATIONAL_CONTROL_KEYS);

export function isLegacyOperationalControlKey(value: string): value is LegacyOperationalControlKey {
  return LEGACY_CONTROL_KEYS.has(value);
}

/**
 * Switches of the payment provider used before Cashfree. Stored states, change
 * sets and audit events can still hold these keys, so they keep loading, but
 * they switch nothing and never lend their state to a Cashfree control.
 */
export const RETIRED_PAYMENT_CONTROL_KEYS = [
  "payments.razorpay",
  "payments.razorpay_new_order",
] as const;
export type RetiredPaymentControlKey = (typeof RETIRED_PAYMENT_CONTROL_KEYS)[number];
export type RecordedOperationalControlKey = OperationalControlKey | RetiredPaymentControlKey;

export const retiredPaymentControlKeyValidator = v.union(
  v.literal("payments.razorpay"),
  v.literal("payments.razorpay_new_order")
);
export const recordedOperationalControlKeyValidator = v.union(
  operationalControlKeyValidator,
  retiredPaymentControlKeyValidator
);
const RETIRED_PAYMENT_KEYS = new Set<string>(RETIRED_PAYMENT_CONTROL_KEYS);

export function isRetiredPaymentControlKey(value: string): value is RetiredPaymentControlKey {
  return RETIRED_PAYMENT_KEYS.has(value);
}

export const operationalControlStateValidator = v.union(
  v.literal("default"),
  v.literal("enabled"),
  v.literal("disabled")
);

export interface OperationalControlCatalogEntry {
  availability: "available" | "unavailable";
  category: "AI" | "Authentication" | "Contact" | "CRM" | "Infrastructure" | "Payments" | "Public";
  dependencies: OperationalControlKey[];
  description: string;
  enforcement: string;
  key: OperationalControlKey;
  label: string;
  standardEnabled: boolean;
  unavailableReason?: string;
}

export const OPERATIONAL_CONTROL_CATALOG = [
  {
    availability: "available",
    category: "Public",
    dependencies: [],
    description:
      "Show Sacred Bharat / 001 on the website. While it is off, visitors see a notice instead.",
    enforcement: "Sacred Bharat / 001 request-time page gate",
    key: "public.sacred_bharat_001",
    label: "Sacred Bharat / 001",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Contact",
    dependencies: [],
    description: "Take in enquiries from the website and keep them under Inbound leads.",
    enforcement: "Inbound Query Intent transaction",
    key: "inbound.crm_intake",
    label: "CRM intake",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: [],
    description: "Show CRM updates under the bell.",
    enforcement: "Workflow Notification publisher",
    key: "notifications.crm_bell",
    label: "CRM bell notifications",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: [],
    description:
      "Give travellers rooms automatically once a trip has a hotel: families first, then men with men and women with women. Rooms staff set stay as they are. Off until an Admin switches it on. While it is off, rooms already set stay and staff can still change them.",
    enforcement: "Room fill request and its run",
    key: "operations.automatic_rooms",
    label: "Automatic rooms",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: [],
    description:
      "Email staff about CRM updates. An email still waiting when you pause this is not sent later.",
    enforcement: "Workflow Notification publisher",
    key: "email.crm_workflow",
    label: "CRM workflow email",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: [],
    description:
      "Let staff who invite travellers take a customer's trip away and give it back, each with a reason. Off until an Admin switches it on. A trip that was taken away stays away when it is switched off.",
    enforcement: "Take away and give back commands",
    key: "crm.customer_trip_access",
    label: "Take a customer's trip away",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: ["email.crm_workflow"],
    description:
      "Let heads send a failed CRM email once more from Recovery. Off until an Admin switches it on. An email goes out again only when somebody presses Send again.",
    enforcement: "Email retry command and outbox claim",
    key: "email.crm_retry",
    label: "Send failed CRM email again",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Contact",
    dependencies: ["notifications.crm_bell"],
    description: "Tell Sales and the Sales Head about a new enquiry under the bell.",
    enforcement: "Inbound Query Intent notification plan",
    key: "inbound.sales_bell",
    label: "Inbound Sales bell",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Contact",
    dependencies: ["email.crm_workflow"],
    description: "Email Sales about a new enquiry.",
    enforcement: "Inbound Query Intent notification plan",
    key: "inbound.sales_email",
    label: "Inbound Sales email",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Contact",
    dependencies: ["email.crm_workflow"],
    description: "Send a copy of each website enquiry to info@citius.in.",
    enforcement: "Inbound Query Intent notification plan",
    key: "inbound.info_mailbox_email",
    label: "Inbound mailbox copy",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Authentication",
    dependencies: [],
    description: "Send email-address verification messages through Resend.",
    enforcement: "Transactional authentication email delivery",
    key: "email.auth.verification",
    label: "Email verification",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Authentication",
    dependencies: [],
    description: "Send password-reset messages through Resend.",
    enforcement: "Transactional authentication email delivery",
    key: "email.auth.password_reset",
    label: "Password reset email",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Authentication",
    dependencies: [],
    description: "Send account-setup messages created by the Admin staff workflow.",
    enforcement: "Admin staff account setup",
    key: "email.auth.staff_setup",
    label: "Staff setup email",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Authentication",
    dependencies: [],
    description:
      "Send the confirmation that a customer deleted their own account. The deletion itself never waits for it.",
    enforcement: "Transactional authentication email delivery",
    key: "email.auth.account_deleted",
    label: "Account deleted email",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "AI",
    dependencies: [],
    description: "Let visitors ask the Citius Concierge.",
    enforcement: "Operational Control server gateway",
    key: "ai.concierge",
    label: "Citius Concierge",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "AI",
    dependencies: [],
    description: "Let visitors use the Sacred Bharat Journey Planner.",
    enforcement: "Operational Control server gateway",
    key: "ai.journey_planner",
    label: "Journey Planner",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Payments",
    dependencies: [],
    description:
      "Allow creation of new Cashfree checkout orders. Off until an Admin switches it on. Payments already started are still checked and recorded.",
    enforcement: "New checkout order route through the Operational Control server gateway",
    key: "payments.cashfree_new_order",
    label: "New Cashfree orders",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Payments",
    dependencies: [],
    description:
      "Allow staff to create Cashfree payment links for an invoice. Off until an Admin switches it on. Links already sent stay payable, and payments on them are still recorded.",
    enforcement: "Payment-link create route and transaction",
    key: "payments.cashfree_payment_links",
    label: "Cashfree payment links",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Payments",
    dependencies: [],
    description:
      "Let a trip's organizer see its invoices in their account and pay what is due through Cashfree. Off until an Admin switches it on. Links staff send do not need it. Payments already started stay payable and are still recorded.",
    enforcement: "Customer invoice reads and payment transaction",
    key: "payments.customer_invoice_payments",
    label: "Customers paying invoices",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Payments",
    dependencies: [],
    description:
      "Show Finance the Cashfree payments that do not match, on a page of their own and as one line on the Finance home. It moves no money and sends nothing. Off until an Admin switches it on.",
    enforcement: "Payment review page and its commands",
    key: "payments.payment_review",
    label: "Payment review",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Payments",
    dependencies: [],
    description:
      "Send customers their booking confirmation, tax-invoice-ready and refund emails through Resend. Invoices are still issued and downloadable from the Customer Account while paused. An email whose turn comes while this is paused is never sent.",
    enforcement: "Booking email outbox claim",
    key: "email.customer_booking",
    label: "Customer booking emails",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: [],
    description:
      "Email travellers their invite to the Citius Holidays app from the Job Card through Resend. Invite links staff copy by hand still work while paused. An email whose turn comes while this is paused is never sent.",
    enforcement: "Send command and trip invite email outbox claim",
    key: "email.customer_trip_invite",
    label: "Customer app invite emails",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Public",
    dependencies: [],
    description:
      "Let customers download an Arrival Pack from their Account: one file with the dates and day plan their trip already shows, for reading without internet. Off until an Admin switches it on. Files already downloaded keep working.",
    enforcement: "Customer Account page and Arrival Pack download route",
    key: "customer.arrival_pack",
    label: "Arrival Pack download",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: [],
    description:
      "Send app invites to travellers' phones through Sent.dm: WhatsApp or RCS by country, only to people who agreed. Off until an Admin switches it on; while off, or without the Sent settings, invites go by email. A message whose turn comes while this is off is never sent.",
    enforcement: "Invite send command and phone outbox claim",
    key: "messages.customer_phone",
    label: "Customer phone messages",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: ["messages.customer_phone"],
    description:
      "Let customers ask, trip by trip in their Account, for a phone message when a day plan is published or changed, and send the code that proves their number. Off until an Admin switches it on. While off, nobody can switch a reminder on, and everyone can still switch theirs off. A message whose turn comes while this is off is never sent.",
    enforcement: "Travel Account reminder commands and phone outbox claim",
    key: "messages.trip_reminders",
    label: "Trip reminders by phone",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Run the daily CL and SL leave-lapse check.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.check_cl_sl_leave_lapse",
    label: "Leave lapse check",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Delete old technical records of the Concierge and the Journey Planner.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.cleanup_ai_runtime",
    label: "AI runtime cleanup",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Remove expired passenger export files.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.cleanup_passenger_exports",
    label: "Passenger export cleanup",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Remove expired Portal rate-limit records.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.cleanup_portal_rate_limits",
    label: "Portal rate-limit cleanup",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Remove expired Sacred Bharat rate-limit records.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.cleanup_sacred_bharat_rate_limits",
    label: "Sacred Bharat rate-limit cleanup",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Every hour, issue booking GST invoices that were waiting for the company's invoice details and queue each one's \"invoice ready\" email. Does nothing until all CITIUS_INVOICE_* values are configured. Stays on when its stored state is missing.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.issue_pending_booking_invoices",
    label: "Pending booking invoices",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Purge commercial files whose retention window has ended.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_commercial_files",
    label: "Commercial file purge",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete customer app sign-in link requests (address, device and link digests) after one day.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_customer_app_sign_in_links",
    label: "Customer app sign-in request retention",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete records of tour managers opening passports in the field one year after the trip is over.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_field_passport_audit",
    label: "Field passport audit retention",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete Passport Name Scans (names read from a Google Drive folder, held for review) 90 days after the trip ends. Scans of a trip without dates are kept.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_passport_name_scans",
    label: "Passport Name Scan retention",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Every 15 minutes, retry revoking Google grants the CRM no longer uses and delete temporary OCR Docs a Passport Name Scan could not delete.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.maintain_google_drive",
    label: "Google Drive cleanup",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete office check-ins and attendance audit events older than the 92-day retention window.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_office_check_ins",
    label: "Office check-in retention",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete office access logs (activity logs) older than one year. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_activity_logs",
    label: "Activity log retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete website enquiries that never became a Query, two years after they arrived. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_unconverted_enquiries",
    label: "Unconverted enquiry retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete customer accounts with no sign-in or activity for three years; bookings stay for the tax period. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_inactive_customer_accounts",
    label: "Inactive customer account retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Anonymise website bookings and delete CRM invoices eight years after the booking and the trip. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.retire_financial_records",
    label: "Booking and invoice retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Anonymise traveller records three years after the trip; rows, counts and financial links stay. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.anonymise_past_travellers",
    label: "Traveller record retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete passport scans and encrypted passport details 90 days after the trip. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_passport_scans",
    label: "Passport scan retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Delete traveller feedback and its photos three years after it was submitted. Off until the owner reviews the dry-run report and switches it on.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.purge_old_feedback",
    label: "Traveller feedback retention",
    standardEnabled: false,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "The CRM checks the totals on Home and Reports against the records and corrects them.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.reconcile_crm_metrics",
    label: "CRM metrics reconciliation",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "The CRM checks that searching a list finds every record, and corrects it.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.reconcile_list_search",
    label: "List-search reconciliation",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "The CRM checks the links between proposals and their documents and corrects them.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.reconcile_proposal_links",
    label: "Proposal link reconciliation",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "The CRM checks the links between proposals and their queries and corrects them.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.reconcile_proposal_relations",
    label: "Proposal relationship reconciliation",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "The CRM checks the proposal, its cost and its file shown on each query, and corrects what is shown. The proposals themselves do not change.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.reconcile_query_commercial",
    label: "Query commercial reconciliation",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Send staff the daily reminders that are due.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.run_workflow_nudges",
    label: "Workflow nudges",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description:
      "Every night, light the sacred places of trips that ended in the last seven days, and take out those of trips that no longer count. Turning this off stops only the nightly run: choosing places, changing dates and joining a trip still light them.",
    enforcement: "Scheduled-job action gateway",
    key: "jobs.stamp_finished_trips",
    label: "Nightly run for sacred places of trips",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "Infrastructure",
    dependencies: [],
    description: "Prepare files so that they can be read inside the CRM.",
    enforcement: "Document Preview preparation transaction plus existing rollout setting",
    key: "files.document_preview_preparation",
    label: "Document preview preparation",
    standardEnabled: true,
  },
  {
    availability: "available",
    category: "CRM",
    dependencies: ["jobs.purge_passport_scans", "jobs.maintain_google_drive"],
    description:
      "Give each Job Card its own Google Drive folder, take in passports dropped on the trip or put into that folder, read them, and add clear ones to the traveller list. Off until an Admin switches it on. Switched off, nothing new is taken in or read; work under way goes on when it is on again. Deleting passports never waits for it.",
    enforcement: "Trip passport upload, every step of the reading and the folder sweep",
    key: "files.trip_passports",
    label: "Trip passports",
    standardEnabled: false,
  },
] as const satisfies readonly OperationalControlCatalogEntry[];

const CATALOG_BY_KEY = new Map(
  OPERATIONAL_CONTROL_CATALOG.map((entry) => [entry.key, entry] as const)
);

// Missing, expired, or corrupt state resolves to these keys' standard behavior.
// The pending-invoice job only issues invoices the Billing policy already
// promises, and only once the company's invoice details exist.
const SAFE_ENABLED_KEYS = new Set<OperationalControlKey>([
  "inbound.crm_intake",
  "jobs.issue_pending_booking_invoices",
]);
type ControlDbCtx = Pick<QueryCtx | MutationCtx, "db">;
type StoredState = Doc<"operationalControlStates">["state"];
type OperationalEffectReceipt = Doc<"operationalEffectReceipts">;
type ResolutionReason =
  | "configured_default"
  | "corrupt_safe_default"
  | "explicit_disabled"
  | "explicit_enabled"
  | "expired_safe_default"
  | "missing_safe_default"
  | "pre_activation_standard"
  | "prerequisite_disabled";

export interface ResolvedOperationalControl {
  blockedBy: OperationalControlKey[];
  enabled: boolean;
  key: OperationalControlKey;
  reason: ResolutionReason;
}

interface OperationalEffectReceiptResult {
  id: Id<"operationalEffectReceipts">;
  receipt: Omit<OperationalEffectReceipt, "_creationTime" | "_id">;
  replayed: boolean;
}

const effectReceiptRuns = new WeakMap<
  object,
  Map<string, Promise<OperationalEffectReceiptResult>>
>();

function safeDefault(key: OperationalControlKey) {
  return SAFE_ENABLED_KEYS.has(key);
}

export function catalogEntry(key: OperationalControlKey) {
  const entry = CATALOG_BY_KEY.get(key);
  if (!entry) {
    throw new ConvexError("UNKNOWN_OPERATIONAL_CONTROL");
  }
  return entry;
}

export function assertAvailableControl(key: OperationalControlKey) {
  const entry = catalogEntry(key);
  if (entry.availability !== "available") {
    throw new ConvexError("OPERATIONAL_CONTROL_UNAVAILABLE");
  }
  return entry;
}

async function stateRows(ctx: ControlDbCtx, key: string) {
  return await ctx.db
    .query("operationalControlStates")
    .withIndex("by_key", (query) => query.eq("key", key))
    .take(2);
}

async function stateRowsForResolution(ctx: ControlDbCtx, key: OperationalControlKey) {
  const directRows = await stateRows(ctx, key);
  if (directRows.length > 0) {
    return directRows;
  }
  const legacyKey = LEGACY_CONTROL_KEY_BY_REPLACEMENT.get(key);
  return legacyKey ? await stateRows(ctx, legacyKey) : directRows;
}

export async function inspectOperationalControlState(
  ctx: ControlDbCtx,
  key: OperationalControlKey,
  at: number
) {
  const rows = await stateRows(ctx, key);
  const current = rows.length === 1 ? rows[0] : null;
  return {
    current,
    duplicate: rows.length > 1,
    resolution: resolveStoredState(key, rows, at),
  };
}

export function inspectOperationalControlStateFromRows(
  rows: Doc<"operationalControlStates">[],
  key: OperationalControlKey,
  at: number
) {
  const matching = rows.filter((row) => row.key === key);
  return {
    current: matching.length === 1 ? matching[0] : null,
    duplicate: matching.length > 1,
    resolution: resolveStoredState(key, matching, at),
  };
}

function resolveStoredState(
  key: OperationalControlKey,
  rows: Doc<"operationalControlStates">[],
  at: number
) {
  if (rows.length > 1) {
    return { enabled: safeDefault(key), reason: "corrupt_safe_default" as const };
  }
  const [row] = rows;
  if (!row) {
    return {
      enabled: safeDefault(key),
      reason: "missing_safe_default" as const,
    };
  }
  if (row.state === "safe_default") {
    return { enabled: safeDefault(key), reason: "missing_safe_default" as const };
  }
  if (row.expiresAt !== undefined && row.expiresAt <= at) {
    return { enabled: safeDefault(key), reason: "expired_safe_default" as const };
  }
  if (row.state === "default") {
    return {
      enabled: catalogEntry(key).standardEnabled,
      reason: "configured_default" as const,
    };
  }
  return {
    enabled: row.state === "enabled",
    reason:
      row.state === "enabled" ? ("explicit_enabled" as const) : ("explicit_disabled" as const),
  };
}

export async function isOperationalControlPlaneActive(ctx: ControlDbCtx) {
  const rows = await ctx.db
    .query("operationalControlPlaneState")
    .withIndex("by_key", (query) => query.eq("key", "global"))
    .take(2);
  // Any activation marker is authoritative. A duplicate marker is corrupt,
  // but must never reopen pre-activation compatibility behavior.
  return rows.length > 0;
}

function resolveBaseControl(
  key: OperationalControlKey,
  rows: Doc<"operationalControlStates">[],
  at: number,
  controlPlaneActive: boolean
) {
  if (!controlPlaneActive) {
    return {
      enabled: catalogEntry(key).standardEnabled,
      reason: "pre_activation_standard" as const,
    };
  }
  return resolveStoredState(key, rows, at);
}

export async function resolveOperationalControls(
  ctx: ControlDbCtx,
  keys: OperationalControlKey[],
  options: {
    at: number;
    controlPlaneActive?: boolean;
    stateRows?: Doc<"operationalControlStates">[];
  }
) {
  const requested = Array.from(new Set(keys));
  for (const key of requested) {
    assertAvailableControl(key);
  }
  const controlPlaneActive =
    options.controlPlaneActive ?? (await isOperationalControlPlaneActive(ctx));
  const allKeys = new Set<OperationalControlKey>(requested);
  for (const key of requested) {
    for (const dependency of catalogEntry(key).dependencies) {
      allKeys.add(dependency);
    }
  }
  const base = new Map<OperationalControlKey, { enabled: boolean; reason: ResolutionReason }>(
    await Promise.all(
      Array.from(allKeys).map(async (key) => {
        let rows: Doc<"operationalControlStates">[];
        if (options.stateRows) {
          const directRows = options.stateRows.filter((row) => row.key === key);
          const legacyKey = LEGACY_CONTROL_KEY_BY_REPLACEMENT.get(key);
          const legacyRows = legacyKey
            ? options.stateRows.filter((row) => row.key === legacyKey)
            : [];
          rows = directRows.length > 0 ? directRows : legacyRows;
        } else {
          rows = await stateRowsForResolution(ctx, key);
        }
        const resolution = resolveBaseControl(key, rows, options.at, controlPlaneActive);
        return [key, resolution] as const;
      })
    )
  );
  return requested.map((key): ResolvedOperationalControl => {
    const resolved = base.get(key) ?? {
      enabled: safeDefault(key),
      reason: "missing_safe_default" as const,
    };
    const blockedBy = catalogEntry(key).dependencies.filter(
      (dependency) => !base.get(dependency)?.enabled
    );
    const result: ResolvedOperationalControl = {
      blockedBy,
      enabled: resolved.enabled && blockedBy.length === 0,
      key,
      reason: blockedBy.length > 0 ? "prerequisite_disabled" : resolved.reason,
    };
    return result;
  });
}

export async function resolveOperationalControl(
  ctx: ControlDbCtx,
  key: OperationalControlKey,
  options: { at: number }
) {
  const [resolution] = await resolveOperationalControls(ctx, [key], options);
  if (!resolution) {
    throw new ConvexError("UNKNOWN_OPERATIONAL_CONTROL");
  }
  return resolution;
}

export async function operationalEffectReceiptForId(ctx: ControlDbCtx, effectId: string) {
  const rows = await ctx.db
    .query("operationalEffectReceipts")
    .withIndex("by_effectId", (query) => query.eq("effectId", effectId))
    .take(2);
  if (rows.length > 1) {
    throw new ConvexError("OPERATIONAL_EFFECT_RECEIPT_CONFLICT");
  }
  return rows[0] ?? null;
}

async function recordOperationalEffectOnce(
  ctx: MutationCtx,
  input: {
    control: ResolvedOperationalControl;
    disposition: Doc<"operationalEffectReceipts">["disposition"];
    effectId: string;
    entityId?: string;
    entityType?: string;
    payloadFingerprint?: string;
    recipientCount?: number;
    reasonOverride?: Doc<"operationalEffectReceipts">["reason"];
  }
): Promise<OperationalEffectReceiptResult> {
  const reason = input.reasonOverride ?? input.control.reason;
  const existing = await operationalEffectReceiptForId(ctx, input.effectId);
  if (existing) {
    const compatible =
      existing.controlKey === input.control.key &&
      existing.entityId === input.entityId &&
      existing.entityType === input.entityType &&
      (existing.payloadFingerprint === undefined ||
        existing.payloadFingerprint === input.payloadFingerprint);
    if (!compatible) {
      throw new ConvexError("OPERATIONAL_EFFECT_RECEIPT_CONFLICT");
    }
    const { _creationTime: _ignoredCreationTime, _id, ...receipt } = existing;
    return { id: _id, receipt, replayed: true };
  }
  const receipt = {
    controlKey: input.control.key,
    createdAt: Date.now(),
    disposition: input.disposition,
    effectId: input.effectId,
    entityId: input.entityId,
    entityType: input.entityType,
    payloadFingerprint: input.payloadFingerprint,
    reason,
    recipientCount: input.recipientCount,
  };
  const id = await ctx.db.insert("operationalEffectReceipts", receipt);
  return { id, receipt, replayed: false };
}

export async function recordOperationalEffect(
  ctx: MutationCtx,
  input: Parameters<typeof recordOperationalEffectOnce>[1]
) {
  let runs = effectReceiptRuns.get(ctx);
  if (!runs) {
    runs = new Map();
    effectReceiptRuns.set(ctx, runs);
  }
  const previous = runs.get(input.effectId);
  const current = (previous ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => await recordOperationalEffectOnce(ctx, input));
  runs.set(input.effectId, current);
  try {
    return await current;
  } finally {
    if (runs.get(input.effectId) === current) {
      runs.delete(input.effectId);
    }
  }
}

export function publicStoredState(state: StoredState) {
  return state;
}
