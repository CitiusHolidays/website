import type { FunctionReference } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalAction } from "./_generated/server";
import type { OperationalControlKey } from "./crm/lib/operationalControls";

export const scheduledJobValidator = v.union(
  v.literal("anonymise_past_travellers"),
  v.literal("check_cl_sl_leave_lapse"),
  v.literal("cleanup_ai_runtime"),
  v.literal("cleanup_passenger_exports"),
  v.literal("cleanup_portal_rate_limits"),
  v.literal("cleanup_sacred_bharat_rate_limits"),
  v.literal("issue_pending_booking_invoices"),
  v.literal("maintain_google_drive"),
  v.literal("purge_activity_logs"),
  v.literal("purge_commercial_files"),
  v.literal("purge_customer_app_sign_in_links"),
  v.literal("purge_field_passport_audit"),
  v.literal("purge_inactive_customer_accounts"),
  v.literal("purge_office_check_ins"),
  v.literal("purge_old_feedback"),
  v.literal("purge_passport_name_scans"),
  v.literal("purge_passport_scans"),
  v.literal("purge_unconverted_enquiries"),
  v.literal("reconcile_crm_metrics"),
  v.literal("reconcile_list_search"),
  v.literal("reconcile_proposal_links"),
  v.literal("reconcile_proposal_relations"),
  v.literal("reconcile_query_commercial"),
  v.literal("retire_financial_records"),
  v.literal("run_workflow_nudges"),
  v.literal("stamp_finished_trips")
);

export const SCHEDULED_JOBS = [
  "anonymise_past_travellers",
  "check_cl_sl_leave_lapse",
  "cleanup_ai_runtime",
  "cleanup_passenger_exports",
  "cleanup_portal_rate_limits",
  "cleanup_sacred_bharat_rate_limits",
  "issue_pending_booking_invoices",
  "maintain_google_drive",
  "purge_activity_logs",
  "purge_commercial_files",
  "purge_customer_app_sign_in_links",
  "purge_field_passport_audit",
  "purge_inactive_customer_accounts",
  "purge_office_check_ins",
  "purge_old_feedback",
  "purge_passport_name_scans",
  "purge_passport_scans",
  "purge_unconverted_enquiries",
  "reconcile_crm_metrics",
  "reconcile_list_search",
  "reconcile_proposal_links",
  "reconcile_proposal_relations",
  "reconcile_query_commercial",
  "retire_financial_records",
  "run_workflow_nudges",
  "stamp_finished_trips",
] as const;

export type ScheduledJob = (typeof SCHEDULED_JOBS)[number];

const CONTROL_KEY_BY_JOB = {
  anonymise_past_travellers: "jobs.anonymise_past_travellers",
  check_cl_sl_leave_lapse: "jobs.check_cl_sl_leave_lapse",
  cleanup_ai_runtime: "jobs.cleanup_ai_runtime",
  cleanup_passenger_exports: "jobs.cleanup_passenger_exports",
  cleanup_portal_rate_limits: "jobs.cleanup_portal_rate_limits",
  cleanup_sacred_bharat_rate_limits: "jobs.cleanup_sacred_bharat_rate_limits",
  issue_pending_booking_invoices: "jobs.issue_pending_booking_invoices",
  maintain_google_drive: "jobs.maintain_google_drive",
  purge_activity_logs: "jobs.purge_activity_logs",
  purge_commercial_files: "jobs.purge_commercial_files",
  purge_customer_app_sign_in_links: "jobs.purge_customer_app_sign_in_links",
  purge_field_passport_audit: "jobs.purge_field_passport_audit",
  purge_inactive_customer_accounts: "jobs.purge_inactive_customer_accounts",
  purge_office_check_ins: "jobs.purge_office_check_ins",
  purge_old_feedback: "jobs.purge_old_feedback",
  purge_passport_name_scans: "jobs.purge_passport_name_scans",
  purge_passport_scans: "jobs.purge_passport_scans",
  purge_unconverted_enquiries: "jobs.purge_unconverted_enquiries",
  reconcile_crm_metrics: "jobs.reconcile_crm_metrics",
  reconcile_list_search: "jobs.reconcile_list_search",
  reconcile_proposal_links: "jobs.reconcile_proposal_links",
  reconcile_proposal_relations: "jobs.reconcile_proposal_relations",
  reconcile_query_commercial: "jobs.reconcile_query_commercial",
  retire_financial_records: "jobs.retire_financial_records",
  run_workflow_nudges: "jobs.run_workflow_nudges",
  stamp_finished_trips: "jobs.stamp_finished_trips",
} as const satisfies Record<ScheduledJob, OperationalControlKey>;

const MUTATION_BY_JOB = {
  anonymise_past_travellers: {
    mutation: internal.crm.retention.travellers.purgeExpired,
    mutationName: "crm/retention/travellers:purgeExpired",
  },
  check_cl_sl_leave_lapse: {
    mutation: internal.crm.leaveLapse.checkAndRunClSlLapse,
    mutationName: "crm/leaveLapse:checkAndRunClSlLapse",
  },
  cleanup_ai_runtime: {
    mutation: internal.aiRuntime.cleanupExpired,
    mutationName: "aiRuntime:cleanupExpired",
  },
  cleanup_passenger_exports: {
    mutation: internal.crm.imports.purgeExpiredPassengerExports,
    mutationName: "crm/imports:purgeExpiredPassengerExports",
  },
  cleanup_portal_rate_limits: {
    mutation: internal.crm.rateLimitMaintenance.cleanupExpired,
    mutationName: "crm/rateLimitMaintenance:cleanupExpired",
  },
  cleanup_sacred_bharat_rate_limits: {
    mutation: internal.sacredBharatEditionEvents.cleanupExpiredRateLimitKeys,
    mutationName: "sacredBharatEditionEvents:cleanupExpiredRateLimitKeys",
  },
  issue_pending_booking_invoices: {
    mutation: internal.bookingInvoices.issuePendingBookingInvoicesWhenConfigured,
    mutationName: "bookingInvoices:issuePendingBookingInvoicesWhenConfigured",
  },
  maintain_google_drive: {
    mutation: internal.crm.googleDriveMaintenance.runMaintenance,
    mutationName: "crm/googleDriveMaintenance:runMaintenance",
  },
  purge_activity_logs: {
    mutation: internal.crm.retention.activityLogs.purgeExpired,
    mutationName: "crm/retention/activityLogs:purgeExpired",
  },
  purge_commercial_files: {
    mutation: internal.crm.commercialFiles.purgeExpired,
    mutationName: "crm/commercialFiles:purgeExpired",
  },
  purge_customer_app_sign_in_links: {
    mutation: internal.crm.customerAppSignInRetention.purgeExpired,
    mutationName: "crm/customerAppSignInRetention:purgeExpired",
  },
  purge_field_passport_audit: {
    mutation: internal.crm.fieldPassportAuditRetention.purgeExpired,
    mutationName: "crm/fieldPassportAuditRetention:purgeExpired",
  },
  purge_inactive_customer_accounts: {
    mutation: internal.crm.retention.customerAccounts.purgeExpired,
    mutationName: "crm/retention/customerAccounts:purgeExpired",
  },
  purge_office_check_ins: {
    mutation: internal.crm.officeCheckInRetention.purgeExpired,
    mutationName: "crm/officeCheckInRetention:purgeExpired",
  },
  purge_old_feedback: {
    mutation: internal.crm.retention.feedback.purgeExpired,
    mutationName: "crm/retention/feedback:purgeExpired",
  },
  purge_passport_name_scans: {
    mutation: internal.crm.passportNameScanRetention.purgeExpired,
    mutationName: "crm/passportNameScanRetention:purgeExpired",
  },
  purge_passport_scans: {
    mutation: internal.crm.retention.passportScans.purgeExpired,
    mutationName: "crm/retention/passportScans:purgeExpired",
  },
  purge_unconverted_enquiries: {
    mutation: internal.crm.retention.enquiries.purgeExpired,
    mutationName: "crm/retention/enquiries:purgeExpired",
  },
  reconcile_crm_metrics: {
    mutation: internal.crm.metricAggregates.reconcileAll,
    mutationName: "crm/metricAggregates:reconcileAll",
  },
  reconcile_list_search: {
    mutation: internal.crm.listSearch.reconcileAll,
    mutationName: "crm/listSearch:reconcileAll",
  },
  reconcile_proposal_links: {
    mutation: internal.crm.proposalLinkProjection.reconcileProposalLinkProjections,
    mutationName: "crm/proposalLinkProjection:reconcileProposalLinkProjections",
  },
  reconcile_proposal_relations: {
    mutation: internal.crm.proposalRelationSummary.reconcileAll,
    mutationName: "crm/proposalRelationSummary:reconcileAll",
  },
  reconcile_query_commercial: {
    mutation: internal.crm.queryCommercialProjection.reconcileAll,
    mutationName: "crm/queryCommercialProjection:reconcileAll",
  },
  retire_financial_records: {
    mutation: internal.crm.retention.financialRecords.purgeExpired,
    mutationName: "crm/retention/financialRecords:purgeExpired",
  },
  run_workflow_nudges: {
    mutation: internal.crm.workflowNudges.runScheduledNudges,
    mutationName: "crm/workflowNudges:runScheduledNudges",
  },
  stamp_finished_trips: {
    mutation: internal.sacredBharatTripStamps.stampFinishedTrips,
    mutationName: "sacredBharatTripStamps:stampFinishedTrips",
  },
} as const satisfies Record<
  ScheduledJob,
  {
    mutation: FunctionReference<"mutation", "internal">;
    mutationName: string;
  }
>;

export interface ScheduledJobDispatch {
  job: ScheduledJob;
  mutationName: (typeof MUTATION_BY_JOB)[ScheduledJob]["mutationName"];
}

export function scheduledJobControlKey(job: ScheduledJob) {
  return CONTROL_KEY_BY_JOB[job];
}

export async function executeScheduledJobBoundary(
  job: ScheduledJob,
  dispatch: (target: ScheduledJobDispatch) => Promise<void>
) {
  await dispatch({ job, mutationName: MUTATION_BY_JOB[job].mutationName });
}

async function executeScheduledJob(ctx: ActionCtx, job: ScheduledJob) {
  await ctx.runMutation(MUTATION_BY_JOB[job].mutation, {});
}

export async function runControlledScheduledJob(ctx: ActionCtx, job: ScheduledJob) {
  const effectId = `scheduled-job:${job}:${Date.now()}:${crypto.randomUUID()}`;
  const control = await ctx.runMutation(internal.crm.settings.beginOperationalEffectInternal, {
    effectId,
    key: scheduledJobControlKey(job),
  });
  if (!control.enabled) {
    return { executed: false };
  }
  try {
    await executeScheduledJob(ctx, job);
  } catch (error) {
    await ctx.runMutation(internal.crm.settings.recordOperationalEffectInternal, {
      ...control,
      disposition: "failed",
      effectId: `${effectId}:failed`,
    });
    throw error;
  }
  await ctx.runMutation(internal.crm.settings.recordOperationalEffectInternal, {
    ...control,
    disposition: "created",
    effectId: `${effectId}:completed`,
  });
  return { executed: true };
}

function controlledScheduledHandler(job: ScheduledJob) {
  return async (ctx: ActionCtx) => await runControlledScheduledJob(ctx, job);
}

const scheduledJobResult = v.object({ executed: v.boolean() });

export const checkClSlLeaveLapse = internalAction({
  args: {},
  handler: controlledScheduledHandler("check_cl_sl_leave_lapse"),
  returns: scheduledJobResult,
});

export const cleanupAiRuntime = internalAction({
  args: {},
  handler: controlledScheduledHandler("cleanup_ai_runtime"),
  returns: scheduledJobResult,
});

export const cleanupPassengerExports = internalAction({
  args: {},
  handler: controlledScheduledHandler("cleanup_passenger_exports"),
  returns: scheduledJobResult,
});

export const cleanupPortalRateLimits = internalAction({
  args: {},
  handler: controlledScheduledHandler("cleanup_portal_rate_limits"),
  returns: scheduledJobResult,
});

export const cleanupSacredBharatRateLimits = internalAction({
  args: {},
  handler: controlledScheduledHandler("cleanup_sacred_bharat_rate_limits"),
  returns: scheduledJobResult,
});

export const issuePendingBookingInvoices = internalAction({
  args: {},
  handler: controlledScheduledHandler("issue_pending_booking_invoices"),
  returns: scheduledJobResult,
});

export const purgeCommercialFiles = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_commercial_files"),
  returns: scheduledJobResult,
});

export const purgeCustomerAppSignInLinks = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_customer_app_sign_in_links"),
  returns: scheduledJobResult,
});

export const purgeFieldPassportAudit = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_field_passport_audit"),
  returns: scheduledJobResult,
});

export const maintainGoogleDrive = internalAction({
  args: {},
  handler: controlledScheduledHandler("maintain_google_drive"),
  returns: scheduledJobResult,
});

export const purgePassportNameScans = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_passport_name_scans"),
  returns: scheduledJobResult,
});

export const purgeOfficeCheckIns = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_office_check_ins"),
  returns: scheduledJobResult,
});

export const reconcileCrmMetrics = internalAction({
  args: {},
  handler: controlledScheduledHandler("reconcile_crm_metrics"),
  returns: scheduledJobResult,
});

export const reconcileListSearch = internalAction({
  args: {},
  handler: controlledScheduledHandler("reconcile_list_search"),
  returns: scheduledJobResult,
});

export const reconcileProposalLinks = internalAction({
  args: {},
  handler: controlledScheduledHandler("reconcile_proposal_links"),
  returns: scheduledJobResult,
});

export const reconcileProposalRelations = internalAction({
  args: {},
  handler: controlledScheduledHandler("reconcile_proposal_relations"),
  returns: scheduledJobResult,
});

export const reconcileQueryCommercial = internalAction({
  args: {},
  handler: controlledScheduledHandler("reconcile_query_commercial"),
  returns: scheduledJobResult,
});

export const runWorkflowNudges = internalAction({
  args: {},
  handler: controlledScheduledHandler("run_workflow_nudges"),
  returns: scheduledJobResult,
});

export const anonymisePastTravellers = internalAction({
  args: {},
  handler: controlledScheduledHandler("anonymise_past_travellers"),
  returns: scheduledJobResult,
});

export const purgeActivityLogs = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_activity_logs"),
  returns: scheduledJobResult,
});

export const purgeInactiveCustomerAccounts = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_inactive_customer_accounts"),
  returns: scheduledJobResult,
});

export const purgeOldFeedback = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_old_feedback"),
  returns: scheduledJobResult,
});

export const purgePassportScans = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_passport_scans"),
  returns: scheduledJobResult,
});

export const purgeUnconvertedEnquiries = internalAction({
  args: {},
  handler: controlledScheduledHandler("purge_unconverted_enquiries"),
  returns: scheduledJobResult,
});

export const retireFinancialRecords = internalAction({
  args: {},
  handler: controlledScheduledHandler("retire_financial_records"),
  returns: scheduledJobResult,
});

export const run = internalAction({
  args: { job: scheduledJobValidator },
  handler: async (ctx, args) => await runControlledScheduledJob(ctx, args.job),
  returns: v.object({ executed: v.boolean() }),
});

export const stampFinishedTrips = internalAction({
  args: {},
  handler: controlledScheduledHandler("stamp_finished_trips"),
  returns: scheduledJobResult,
});
