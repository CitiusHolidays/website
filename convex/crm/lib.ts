/**
 * Compatibility facade for CRM shared boundaries.
 * Canonical implementations live in ./lib/* — import from focused modules
 * for new code; this file preserves stable public export paths.
 *
 * Keep this facade thin and declarative.
 */
// biome-ignore lint/performance/noBarrelFile: intentional compatibility facade for stable Convex export paths
export { createActivity } from "./lib/activity";
export {
  assertBulkDeleteLimit,
  assertBulkDeleteMutationBatch,
  BULK_DELETE_MUTATION_BATCH_SIZE,
  requestedProposalQueryIds,
} from "./lib/bulkOps";
export { creatorInitials, deleteStorageFile, nextCode, retireCode } from "./lib/codes";
export {
  canActAsLeaveHeadReviewer,
  canHeadReview,
  getHeadReviewerRolesForStaff,
  getLeaveApprovalActions,
  isHrReviewer,
} from "./lib/leavePolicy";
export { canReceiveNotification } from "./lib/notificationRecipients";
export {
  deleteEntityNotifications,
  expandNotificationEmailRoles,
  flushDeferredNotificationCleanup,
  NOTIFICATION_EMAIL_STAGGER_MS,
  type NotificationEntityIdentity,
  notifyStaffInApp,
  notifyStaffMember,
  publishWorkflowNotification,
  type WorkflowNotificationPlan,
} from "./lib/notifications";
export {
  deleteJobCardCascade,
  optionalIsoTimestamp,
  publicJobCard,
  publicQuery,
  publicTravelBatch,
} from "./lib/presentation";
export type { JobCardRecordGrant } from "./lib/recordScope";
export {
  applyCementPortalScope,
  applyPortalRecordScope,
  assertCementQueryTypeAllowed,
  canEditContractingRecord,
  canEditOperationsRecord,
  canEditProposalRecord,
  canSeeAllCementRecords,
  canSeeAllPortalRecords,
  canSeeDepartmentRecords,
  canSeeJobCardRecord,
  canSeeProposalRecord,
  canSeeQueryRecord,
  contractingNotifyRolesForQueryType,
  editorPatch,
  hasCementRole,
  isCementQueryType,
  isCollaborator,
  jobCardRecordGrant,
  ownsAuthRecord,
  ownsNamedRecord,
  ownsStaffRecord,
  ownsTourManagerJobCard,
  shouldApplyCementScope,
} from "./lib/recordScope";
export type { StaffRole } from "./lib/rolePolicy";
export {
  ALL_ROLES,
  CEMENT_QUERY_TYPES,
  CEMENT_ROLES,
  CONTRACTING_TEAM_ROLES,
  DIRECTOR_PERMISSIONS,
  EXTERNAL_TOUR_MANAGER_PERMISSIONS,
  getRolePermissions,
  HEAD_ROLES,
  isStaffRole,
  PAYMENT_TERMS,
  PERMISSIONS,
  paymentTermsFor,
  ROLE_PERMISSIONS,
  SALES_REP_ROLES,
  TEAM_PICKER_PERMISSIONS,
  TICKETING_TEAM_ROLES,
} from "./lib/rolePolicy";
export {
  getPortalAccess,
  hasRole,
  isAdmin,
  isAdminDirectorOrRole,
  isDefined,
  isDirectorOrAdmin,
  isExternalTourManagerAccess,
  isExternalTourManagerStaff,
  isHead,
  normalizeEmail,
  type PortalAccess,
  portalAccessForStaff,
  requireAnyPermission,
  requireHeadOrAdmin,
  requireStaff,
  requireStaffSession,
} from "./lib/staffAccess";
export {
  assertDateExists,
  assertDateRangeOrder,
  assertMaxWordCount,
  countWords,
  endOfPortalDateOnly,
  filterRecordsByDateRange,
  MAX_QUERY_NOTES_WORDS,
  type PortalDateRange,
  parsePortalDateOnly,
  portalDateRangeValidator,
  resolvePortalDateRange,
} from "./lib/validators";
