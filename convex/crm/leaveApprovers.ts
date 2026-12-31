import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { formatDisplayDate } from "../lib/formatDate";
import type { RuntimeValue } from "../lib/runtimeValues";
import { hasOwnKey } from "../lib/runtimeValues";
import {
  LEAVE_ALERT_NAME_TOKENS,
  LEAVE_MATRIX_ALERT_BY_EMAIL,
  leaveAlertToken,
} from "./leaveMatrixData";

export const LEAVE_HEAD_APPROVER_PICKER_ROLES = [
  "Directors",
  "Sales Head",
  "Contracting Head",
  "Operations Head",
  "Head of Ticketing",
] as const;

import type { PortalAccess } from "./lib";
import {
  getHeadReviewerRolesForStaff,
  isDirectorOrAdmin,
  NOTIFICATION_EMAIL_STAGGER_MS,
  normalizeEmail,
  notifyStaffInApp,
  PERMISSIONS,
  publishWorkflowNotification,
  requireStaff,
} from "./lib";
import {
  leaveApproverCandidateListResultValidator,
  leaveApproverSyncResultValidator,
} from "./staffSettingsReturnContracts";

const DIRECTOR_ROLES = new Set(["Directors", "Admin"]);

interface StaffRow {
  _id: Id<"staffUsers">;
  active: boolean;
  email: string;
  emailNormalized?: string;
  leaveFinalAuthorityName?: string;
  leaveFinalAuthorityStaffId?: Id<"staffUsers">;
  leaveHeadApproverId?: Id<"staffUsers">;
  leaveHrCopyName?: string;
  leaveHrCopyStaffId?: Id<"staffUsers">;
  leaveLevel1ApproverName?: string;
  leaveLevel1ApproverStaffId?: Id<"staffUsers">;
  name: string;
  roles: string[];
}

function nameKey(value: RuntimeValue) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function staffByName(staffRows: StaffRow[], name?: string) {
  const key = nameKey(name);
  if (!key) {
    return null;
  }
  return staffRows.find((row) => row.active && nameKey(row.name) === key) ?? null;
}

async function activeStaffById(
  ctx: QueryCtx | MutationCtx,
  staffId?: Id<"staffUsers">
): Promise<StaffRow | null> {
  if (!staffId) {
    return null;
  }
  const staff = await ctx.db.get("staffUsers", staffId);
  return staff?.active ? staff : null;
}

function staffMatchesAlertToken(staff: StaffRow, token: string) {
  if (!token) {
    return false;
  }
  if (token === LEAVE_ALERT_NAME_TOKENS.directors) {
    return staff.roles.some((role) => DIRECTOR_ROLES.has(role));
  }
  const name = staff.name.toLowerCase();
  return name.includes(token);
}

export function resolveAlertLabelToStaff(
  staffRows: StaffRow[],
  alertLabel: string
): StaffRow | null {
  const token = leaveAlertToken(alertLabel);
  if (!token) {
    return null;
  }
  const matches = staffRows.filter((row) => row.active && staffMatchesAlertToken(row, token));
  if (matches.length === 0) {
    return null;
  }
  if (token === LEAVE_ALERT_NAME_TOKENS.directors) {
    return (
      matches.find((row) => row.roles.includes("Directors")) ??
      matches.find((row) => row.roles.includes("Admin")) ??
      matches[0]
    );
  }
  return matches.reduce((best, row) => (row.name.localeCompare(best.name) < 0 ? row : best));
}

export function matrixAlertForStaffEmail(email: string) {
  const normalized = normalizeEmail(email);
  if (hasOwnKey(LEAVE_MATRIX_ALERT_BY_EMAIL, normalized)) {
    return LEAVE_MATRIX_ALERT_BY_EMAIL[normalized];
  }
  const original = email.trim();
  return hasOwnKey(LEAVE_MATRIX_ALERT_BY_EMAIL, original)
    ? LEAVE_MATRIX_ALERT_BY_EMAIL[original]
    : "";
}

export async function resolveLeaveHeadApproverIdFromMatrix(
  ctx: QueryCtx | MutationCtx,
  staff: StaffRow,
  staffRows?: StaffRow[]
): Promise<Id<"staffUsers"> | null> {
  const alertLabel = matrixAlertForStaffEmail(staff.email);
  if (!alertLabel) {
    return null;
  }
  const rows = staffRows ?? (await ctx.db.query("staffUsers").collect());
  const match = resolveAlertLabelToStaff(rows, alertLabel);
  return match?._id ?? null;
}

export async function resolveLeaveHeadApproverId(
  ctx: QueryCtx | MutationCtx,
  staff: StaffRow,
  staffRows?: StaffRow[]
): Promise<Id<"staffUsers"> | null> {
  const manualOverride = await activeStaffById(ctx, staff.leaveHeadApproverId);
  if (manualOverride) {
    return manualOverride._id;
  }

  const workbookLevel1 = await activeStaffById(ctx, staff.leaveLevel1ApproverStaffId);
  if (workbookLevel1) {
    return workbookLevel1._id;
  }

  const rows = staffRows ?? (await ctx.db.query("staffUsers").collect());
  const workbookLevel1ByName = staffByName(rows, staff.leaveLevel1ApproverName);
  if (workbookLevel1ByName) {
    return workbookLevel1ByName._id;
  }

  return resolveLeaveHeadApproverIdFromMatrix(ctx, staff, staffRows);
}

export async function resolveLeaveFinalAuthorityId(
  ctx: QueryCtx | MutationCtx,
  staff: StaffRow,
  headApproverId: Id<"staffUsers"> | null,
  staffRows?: StaffRow[]
): Promise<Id<"staffUsers"> | null> {
  const configured = await activeStaffById(ctx, staff.leaveFinalAuthorityStaffId);
  if (configured && configured._id !== headApproverId) {
    return configured._id;
  }

  const rows = staffRows ?? (await ctx.db.query("staffUsers").collect());
  const byName = staffByName(rows, staff.leaveFinalAuthorityName);
  if (byName && byName._id !== headApproverId) {
    return byName._id;
  }

  return null;
}

/**
 * The leave steps of `staff` that name `person`, whether or not `person` is still switched on. A
 * "Directors" entry of the leave matrix names a role, not a person: the next Director takes over.
 */
export function leaveStepsNaming(
  staff: StaffRow,
  person: Id<"staffUsers">,
  staffRows: StaffRow[]
): { final: boolean; head: boolean } {
  const rows = staffRows.map((row) => (row._id === person ? { ...row, active: true } : row));
  const activeId = (id?: Id<"staffUsers">) =>
    id && rows.some((row) => row._id === id && row.active) ? id : undefined;
  const matrixLabel = matrixAlertForStaffEmail(staff.email);
  const named =
    leaveAlertToken(matrixLabel) === LEAVE_ALERT_NAME_TOKENS.directors ? "" : matrixLabel;
  const head =
    activeId(staff.leaveHeadApproverId) ??
    activeId(staff.leaveLevel1ApproverStaffId) ??
    staffByName(rows, staff.leaveLevel1ApproverName)?._id ??
    resolveAlertLabelToStaff(rows, named)?._id;
  const final =
    activeId(staff.leaveFinalAuthorityStaffId) ??
    staffByName(rows, staff.leaveFinalAuthorityName)?._id;
  return { final: final === person, head: head === person };
}

export async function resolveLeaveHrCopyStaffId(
  ctx: QueryCtx | MutationCtx,
  staff: StaffRow,
  staffRows?: StaffRow[]
): Promise<Id<"staffUsers"> | null> {
  const configured = await activeStaffById(ctx, staff.leaveHrCopyStaffId);
  if (configured) {
    return configured._id;
  }

  const rows = staffRows ?? (await ctx.db.query("staffUsers").collect());
  return staffByName(rows, staff.leaveHrCopyName)?._id ?? null;
}

export async function notifyLeaveRequestSubmitted(
  ctx: MutationCtx,
  args: {
    leaveId: Id<"staffLeaveRecords">;
    staff: StaffRow;
    headApproverId: Id<"staffUsers"> | null;
    hrCopyStaffId: Id<"staffUsers"> | null;
    leaveType: string;
    startDate: string;
    endDate: string;
  }
) {
  const summary = `${args.staff.name} requested ${args.leaveType} leave from ${args.startDate} to ${args.endDate}.`;
  const payload = {
    body: summary,
    entityId: args.leaveId,
    entityType: "leave" as const,
    title: "Leave request pending",
  };
  let emailDelayMs = 0;
  const notifiedStaffIds = new Set<string>();

  const notifyUniqueStaff = async (
    staffId: Id<"staffUsers"> | null | undefined,
    notification: {
      title: string;
      body: string;
      entityType: "leave";
      entityId: Id<"staffLeaveRecords">;
    }
  ) => {
    if (!staffId) {
      return;
    }
    const key = String(staffId);
    if (notifiedStaffIds.has(key)) {
      return;
    }
    notifiedStaffIds.add(key);
    await publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [staffId] },
      content: notification,
      emailDelayMs,
      emailTargets: { kind: "staff", staffIds: [staffId] },
    });
    emailDelayMs += NOTIFICATION_EMAIL_STAGGER_MS;
  };

  if (args.headApproverId) {
    await notifyUniqueStaff(args.headApproverId, {
      ...payload,
      body: `${summary} You are the department head approver.`,
      title: "Leave awaiting your approval",
    });
  } else {
    // Without a head approver only a Director or an Admin can take the first step, so tell them.
    await publishWorkflowNotification(ctx, {
      bellTargets: { kind: "roles", roles: ["Directors", "Admin"] },
      content: {
        ...payload,
        body: `${summary} ${args.staff.name} has no head approver, so a Director or Admin approves first.`,
        title: "Leave awaiting your approval",
      },
      emailDelayMs,
      emailTargets: { kind: "roles", roles: ["Directors", "Admin"] },
    });
    emailDelayMs += NOTIFICATION_EMAIL_STAGGER_MS;
  }

  const hrCopyPayload = {
    ...payload,
    body: `${summary} HR final approval is required after the head approver decides.`,
    title: "Leave submitted for HR review",
  };
  if (args.hrCopyStaffId) {
    await notifyUniqueStaff(args.hrCopyStaffId, hrCopyPayload);
  } else {
    await publishWorkflowNotification(ctx, {
      bellTargets: { kind: "roles", roles: ["HR"] },
      content: hrCopyPayload,
      emailDelayMs,
      emailTargets: { kind: "roles", roles: ["HR"] },
    });
  }
}

export async function notifyLeaveReadyForFinalAuthority(
  ctx: MutationCtx,
  args: {
    leaveId: Id<"staffLeaveRecords">;
    staff: StaffRow;
    finalAuthorityId: Id<"staffUsers">;
  }
) {
  await publishWorkflowNotification(ctx, {
    bellTargets: { kind: "staff", staffIds: [args.finalAuthorityId] },
    content: {
      body: `${args.staff.name}'s leave request has Level 1 approval and needs your final authority review.`,
      entityId: args.leaveId,
      entityType: "leave",
      title: "Leave awaiting final authority approval",
    },
    emailTargets: { kind: "staff", staffIds: [args.finalAuthorityId] },
  });
}

export async function notifyLeaveReadyForHr(
  ctx: MutationCtx,
  args: {
    leaveId: Id<"staffLeaveRecords">;
    staff: StaffRow;
    hrCopyStaffId: Id<"staffUsers"> | null;
  }
) {
  const payload = {
    body: `${args.staff.name}'s leave request has prior approval and needs HR final review.`,
    entityId: args.leaveId,
    entityType: "leave" as const,
    title: "Leave ready for HR approval",
  };
  if (args.hrCopyStaffId) {
    await publishWorkflowNotification(ctx, {
      bellTargets: { kind: "staff", staffIds: [args.hrCopyStaffId] },
      content: payload,
      emailTargets: { kind: "staff", staffIds: [args.hrCopyStaffId] },
    });
  } else {
    await publishWorkflowNotification(ctx, {
      bellTargets: { kind: "roles", roles: ["HR"] },
      content: payload,
      emailTargets: { kind: "roles", roles: ["HR"] },
    });
  }
}

/** The decision is final: the person whose leave it is hears it in the app, unless they made it. */
export async function notifyLeaveDecided(
  ctx: MutationCtx,
  access: Pick<PortalAccess, "staffId">,
  leave: Doc<"staffLeaveRecords">,
  status: "Approved" | "Rejected",
  note: string
) {
  const approved = status === "Approved";
  const from = formatDisplayDate(leave.startDate);
  const to = formatDisplayDate(leave.endDate);
  const days = from === to ? `for ${from}` : `from ${from} to ${to}`;
  const reason = note ? ` ${approved ? "Note" : "Reason"}: ${note}` : "";
  await notifyStaffInApp(ctx, access, [leave.staffId], {
    body: `Your ${leave.leaveType ? `${leave.leaveType} ` : ""}leave ${days} was ${status.toLowerCase()}.${reason}`,
    entityId: leave._id,
    entityType: "leave",
    title: approved ? "Leave approved" : "Leave rejected",
  });
}

export function primaryHeadRoleForStaff(staff: { roles?: string[]; department?: string }) {
  return getHeadReviewerRolesForStaff(staff).find((role) => role !== "HR") ?? "HR";
}

export function canApproveLeaveAsHead(
  access: {
    staffId?: Id<"staffUsers"> | null;
    roles: string[];
  },
  leave: {
    headReviewStatus?: string;
    headApproverStaffId?: Id<"staffUsers">;
  },
  staff: StaffRow,
  resolvedHeadApproverId: Id<"staffUsers"> | null
) {
  const headStatus = leave.headReviewStatus ?? "Pending";
  if (headStatus !== "Pending") {
    return false;
  }
  const approverId =
    leave.headApproverStaffId ?? staff.leaveHeadApproverId ?? resolvedHeadApproverId ?? null;
  if (approverId && access.staffId && access.staffId === approverId) {
    return true;
  }
  return isDirectorOrAdmin(access);
}

export function getLeaveApprovalActionsForApprover(
  access: PortalAccess,
  leave: {
    status?: string;
    headReviewStatus?: string;
    finalReviewStatus?: string;
    hrReviewStatus?: string;
    headApproverStaffId?: Id<"staffUsers">;
    headApproverName?: string;
    finalAuthorityStaffId?: Id<"staffUsers">;
  },
  staff: StaffRow,
  resolvedHeadApproverId: Id<"staffUsers"> | null,
  resolvedFinalAuthorityId: Id<"staffUsers"> | null,
  isHrReviewer: (access: PortalAccess) => boolean
) {
  const status = leave.status ?? "Pending";
  const headStatus = leave.headReviewStatus ?? "Pending";
  const finalAuthorityId = leave.finalAuthorityStaffId ?? resolvedFinalAuthorityId ?? null;
  const finalStatus = finalAuthorityId ? (leave.finalReviewStatus ?? "Pending") : "Approved";
  const hrStatus = leave.hrReviewStatus ?? "Pending";

  if (status !== "Pending") {
    return { canApproveFinal: false, canApproveHead: false, canApproveHr: false, canReject: false };
  }

  const canHead = canApproveLeaveAsHead(access, leave, staff, resolvedHeadApproverId);
  const canFinal =
    finalAuthorityId && access.staffId
      ? access.staffId === finalAuthorityId || isDirectorOrAdmin(access)
      : isDirectorOrAdmin(access);
  const canHr = isHrReviewer(access);

  if (headStatus === "Pending") {
    return {
      canApproveFinal: false,
      canApproveHead: canHead,
      canApproveHr: false,
      canReject: canHead,
    };
  }

  if (headStatus === "Approved" && finalAuthorityId && finalStatus === "Pending") {
    return {
      canApproveFinal: Boolean(canFinal),
      canApproveHead: false,
      canApproveHr: false,
      canReject: Boolean(canFinal),
    };
  }

  if (headStatus === "Approved" && finalStatus === "Approved" && hrStatus === "Pending") {
    return {
      canApproveFinal: false,
      canApproveHead: false,
      canApproveHr: canHr,
      canReject: canHr,
    };
  }

  return { canApproveFinal: false, canApproveHead: false, canApproveHr: false, canReject: false };
}

export const applyMatrixDefaults = mutation({
  args: {},
  handler: async (ctx) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    const staffRows = await ctx.db.query("staffUsers").collect();
    const now = Date.now();
    const outcomes = await Promise.all(
      staffRows.map(async (staff) => {
        if (!staff.active) {
          return "inactive" as const;
        }
        const approverId = await resolveLeaveHeadApproverIdFromMatrix(ctx, staff, staffRows);
        if (!approverId) {
          return "skipped" as const;
        }
        if (staff.leaveHeadApproverId === approverId) {
          return "unchanged" as const;
        }
        await ctx.db.patch("staffUsers", staff._id, {
          leaveHeadApproverId: approverId,
          updatedAt: now,
        });
        return "updated" as const;
      })
    );
    const updated = outcomes.filter((outcome) => outcome === "updated").length;
    const skipped = outcomes.filter((outcome) => outcome === "skipped").length;

    return { skipped, updated };
  },
  returns: leaveApproverSyncResultValidator,
});

export const listHeadApproverCandidates = query({
  args: {},
  handler: async (ctx) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    const rows = await ctx.db.query("staffUsers").collect();
    return rows
      .filter(
        (staff) =>
          staff.active &&
          staff.roles.some((role) =>
            LEAVE_HEAD_APPROVER_PICKER_ROLES.some((candidate) => candidate === role)
          )
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((staff) => ({
        email: staff.email,
        id: staff._id,
        label: `${staff.name} (${staff.roles.filter((role) => LEAVE_HEAD_APPROVER_PICKER_ROLES.some((candidate) => candidate === role)).join(", ")})`,
        name: staff.name,
        roles: staff.roles,
      }));
  },
  returns: leaveApproverCandidateListResultValidator,
});
