import type { RetiredPaymentControlKey } from "@convex/crm/lib/operationalControls";
import type {
  ProductionTestRecipeId,
  RecordedProductionTestRecipeId,
} from "@convex/crm/lib/productionTestRecipes";

export const OPERATIONAL_CONTROL_KEYS = [
  "ai.concierge",
  "ai.journey_planner",
  "customer.arrival_pack",
  "crm.customer_trip_access",
  "email.auth.account_deleted",
  "email.auth.password_reset",
  "email.auth.staff_setup",
  "email.auth.verification",
  "email.crm_retry",
  "email.crm_workflow",
  "email.customer_booking",
  "email.customer_trip_invite",
  "files.document_preview_preparation",
  "files.trip_passports",
  "inbound.crm_intake",
  "inbound.info_mailbox_email",
  "inbound.sales_bell",
  "inbound.sales_email",
  "jobs.anonymise_past_travellers",
  "jobs.check_cl_sl_leave_lapse",
  "jobs.cleanup_ai_runtime",
  "jobs.cleanup_passenger_exports",
  "jobs.cleanup_portal_rate_limits",
  "jobs.cleanup_sacred_bharat_rate_limits",
  "jobs.issue_pending_booking_invoices",
  "jobs.maintain_google_drive",
  "jobs.purge_activity_logs",
  "jobs.purge_commercial_files",
  "jobs.purge_customer_app_sign_in_links",
  "jobs.purge_field_passport_audit",
  "jobs.purge_inactive_customer_accounts",
  "jobs.purge_office_check_ins",
  "jobs.purge_old_feedback",
  "jobs.purge_passport_name_scans",
  "jobs.purge_passport_scans",
  "jobs.purge_unconverted_enquiries",
  "jobs.reconcile_crm_metrics",
  "jobs.reconcile_list_search",
  "jobs.reconcile_proposal_links",
  "jobs.reconcile_proposal_relations",
  "jobs.reconcile_query_commercial",
  "jobs.retire_financial_records",
  "jobs.run_workflow_nudges",
  "jobs.stamp_finished_trips",
  "messages.customer_phone",
  "messages.trip_reminders",
  "notifications.crm_bell",
  "operations.automatic_rooms",
  "payments.cashfree_new_order",
  "payments.cashfree_payment_links",
  "payments.customer_invoice_payments",
  "payments.payment_review",
  "public.sacred_bharat_001",
] as const;

export type OperationalControlKey = (typeof OPERATIONAL_CONTROL_KEYS)[number];

/** Old payment switches: only past change sets still name them, so they need a label there. */
export const RETIRED_CONTROL_LABELS = [
  ["payments.razorpay", "Online payments (retired switch)"],
  ["payments.razorpay_new_order", "New online payment orders (retired switch)"],
] as const satisfies ReadonlyArray<readonly [RetiredPaymentControlKey, string]>;
export type RecordedControlKey = OperationalControlKey | RetiredPaymentControlKey;
export type ConfiguredControlState = "available" | "normal" | "paused" | "unavailable";
export type PersistedControlState = "default" | "disabled" | "enabled";
export type StoredControlState = PersistedControlState | "safe_default";
export type RestorationChoice = "none" | "30m" | "2h" | "24h";
export type ControlStatusFilter = "all" | "blocked" | "changed" | "paused" | "temporary";

export interface OperationalControlRow {
  availability: "available" | "unavailable";
  blockedBy: OperationalControlKey[];
  category: "AI" | "Authentication" | "Contact" | "CRM" | "Infrastructure" | "Payments" | "Public";
  configuredState: ConfiguredControlState;
  dependencies: OperationalControlKey[];
  description: string;
  effectiveEnabled: boolean | null;
  enforcement: string;
  expiresAt?: number;
  key: OperationalControlKey;
  label: string;
  revision: number;
  source: string;
  standardEnabled: boolean;
  state: string;
  updatedAt?: number;
  updatedByName?: string;
}

export interface OperationalTargetIdentity {
  targetDeployment: string;
  targetEnvironment: string;
  targetRevision: string;
}

export interface ProductionTestRecipe {
  controls: string[];
  description: string;
  id: ProductionTestRecipeId;
  label: string;
}

export interface ProductionTestResult {
  cleanup: "failed" | "passed";
  detail: string;
  durationMs: number;
  label: string;
  recipeId: RecordedProductionTestRecipeId;
  recordedEffects: string[];
  status: "failed" | "passed" | "skipped";
  steps: Array<{
    detail: string;
    id: string;
    label: string;
    status: "failed" | "passed" | "skipped";
  }>;
}

export interface ProductionTestRun {
  _id: Id<"productionTestRuns">;
  actorName: string;
  completedAt?: number;
  note?: string;
  recipeIds: RecordedProductionTestRecipeId[];
  results?: ProductionTestResult[];
  startedAt: number;
  status: "failed" | "passed" | "running";
  targetDeployment: string;
  targetEnvironment: string;
  targetRevision: string;
}

export interface OperationalChangeSet {
  _id: Id<"operationalControlChangeSets">;
  appliedAt: number;
  appliedByName: string;
  auditEventId: Id<"operationalControlAuditEvents">;
  changeCount: number;
  changes: Array<{
    after: { state: PersistedControlState };
    before: { expiresAt?: number; state: StoredControlState };
    key: RecordedControlKey;
  }>;
  reason: string;
  resolutionAuditEventId?: Id<"operationalControlAuditEvents">;
  resolutionReason?: string;
  resolvedByName?: string;
  restorationAt?: number;
  restoredAt?: number;
  status: "applied" | "restoration_failed" | "restored" | "undone";
  targetDeployment: string;
  targetEnvironment: string;
  targetRevision: string;
  undoAvailable: boolean;
}

export interface OperationalAuditEvent {
  _id: Id<"operationalControlAuditEvents">;
  action:
    | "catalog_migrated"
    | "change_set_applied"
    | "change_set_restoration_failed"
    | "change_set_restored"
    | "change_set_undone"
    | "global_rollback"
    | "global_set"
    | "test_created"
    | "test_revoked"
    | "plane_activated";
  actorName: string;
  changeSetId?: Id<"operationalControlChangeSets">;
  changes: Array<{
    after: { state: PersistedControlState };
    before: { expiresAt?: number; state: StoredControlState };
    key: RecordedControlKey;
  }>;
  commandId: string;
  createdAt: number;
  initializedControlKeys?: OperationalControlKey[];
  reason: string;
  targetDeployment: string;
  targetEnvironment: string;
  targetRevision: string;
}

export function isControlStatusFilter(value: string): value is ControlStatusFilter {
  return ["all", "blocked", "changed", "paused", "temporary"].includes(value);
}

export function isRestorationChoice(value: string): value is RestorationChoice {
  return ["none", "30m", "2h", "24h"].includes(value);
}

export function isExactAdmin(access?: { roles?: string[]; staffId?: string }) {
  return Boolean(access?.staffId && access.roles?.includes("Admin"));
}

export function restorationDelayMsFor(choice: RestorationChoice) {
  const milliseconds = {
    "2h": 2 * 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000,
    "30m": 30 * 60 * 1000,
    none: 0,
  }[choice];
  return milliseconds === 0 ? null : milliseconds;
}

export function persistedStateForConfiguredState(state: ConfiguredControlState) {
  switch (state) {
    case "available":
      return "enabled" as const;
    case "paused":
      return "disabled" as const;
    default:
      return "default" as const;
  }
}

/** Whether the switch stands at on: at normal behavior that is the catalog's own standard. */
export function controlSwitchedOn(control: OperationalControlRow, state: PersistedControlState) {
  return state === "enabled" || (state === "default" && control.standardEnabled);
}

/**
 * Who has to act when the saved setting of a feature is of no use, so that the server falls back to a
 * safe one. The server refuses a change to a setting that is stored twice, or not at all (revision 0).
 * While another feature holds this one off, that comes first.
 */
export function savedSettingNeeds(control: OperationalControlRow): "admin" | "developer" | null {
  if (!control.source.endsWith("_safe_default")) {
    return null;
  }
  return control.source === "corrupt_safe_default" || control.revision === 0
    ? "developer"
    : "admin";
}

/** The switch shows a change not applied yet, else what an Admin set, else what the server does. */
export function switchStandsOn(control: OperationalControlRow, staged?: PersistedControlState) {
  if (staged === undefined && savedSettingNeeds(control)) {
    return control.effectiveEnabled === true;
  }
  return controlSwitchedOn(
    control,
    staged ?? persistedStateForConfiguredState(control.configuredState)
  );
}

/** On a timed change that still runs. One that ran out without going back is "unavailable". */
export function isTemporary(control: OperationalControlRow) {
  return control.expiresAt !== undefined && control.configuredState !== "unavailable";
}

export function filterOperationalControls(
  controls: readonly OperationalControlRow[],
  staged: ReadonlyMap<OperationalControlKey, PersistedControlState>,
  search: string,
  filter: ControlStatusFilter
) {
  const query = search.trim().toLowerCase();
  return controls.filter((control) => {
    const matchesSearch =
      query.length === 0 ||
      `${control.label} ${control.description} ${control.category}`.toLowerCase().includes(query);
    const matchesFilter =
      filter === "all" ||
      (filter === "blocked" && control.blockedBy.length > 0) ||
      (filter === "changed" && staged.has(control.key)) ||
      (filter === "temporary" && isTemporary(control)) ||
      (filter === "paused" &&
        (staged.get(control.key) === "disabled" ||
          (!staged.has(control.key) && control.configuredState === "paused")));
    return matchesSearch && matchesFilter;
  });
}

import type { Id } from "@convex/_generated/dataModel";
