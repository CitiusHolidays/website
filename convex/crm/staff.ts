import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  query,
} from "../_generated/server";
import { syncAuthRecords } from "../lib/authSync";
import { getBootstrapAuthorityExpiry } from "../lib/bootstrapAuthority";
import {
  type ALL_ROLES,
  assertDateExists,
  getPortalAccess,
  isExternalTourManagerStaff,
  isStaffRole,
  normalizeEmail,
  PERMISSIONS,
  requireAnyPermission,
  requireHeadOrAdmin,
  requireStaff,
  requireStaffSession,
  TEAM_PICKER_PERMISSIONS,
} from "./lib";
import { createActivity } from "./lib/activity";
import {
  applyCrmCursorFilters,
  boundedPaginationOptions,
  mapInBoundedBatches,
} from "./paginationPolicy";
import {
  assertStillAsSeen,
  type SeenValues,
  seenDate,
  seenFlag,
  seenLink,
  seenMutation,
  seenNumber,
  seenText,
} from "./seenValues";
import {
  mayBeDeleted,
  openWorkRefusal,
  readStaffOpenWork,
  staffOpenWorkResultValidator,
} from "./staffOpenWork";
import {
  accountsStaffListResultValidator,
  portalAccessResultValidator,
  staffDirectoryListPageResultValidator,
  staffIdResultValidator,
  staffListPageResultValidator,
  staffOnboardingRecordResultValidator,
  staffUpsertResultValidator,
} from "./staffSettingsReturnContracts";

const sanitizeRoles = (roles: string[]) => {
  const clean = Array.from(new Set(roles.filter(isStaffRole)));
  if (clean.length === 0) {
    throw new ConvexError("At least one valid role is required");
  }
  return clean;
};

function onboardingStatus(staff: { authUserId?: string; pendingPasswordSetup?: boolean }) {
  if (!staff.authUserId) {
    return "not_started" as const;
  }
  return staff.pendingPasswordSetup ? ("pending" as const) : ("ready" as const);
}

function staffText(value: string | null | undefined) {
  return value ?? "";
}

function presentStaffRow(
  staff: Doc<"staffUsers">,
  approverNameById: Map<Id<"staffUsers">, string>
) {
  return {
    active: staff.active,
    authLinked: Boolean(staff.authUserId),
    confirmationDate: staffText(staff.confirmationDate),
    createdAt: new Date(staff.createdAt).toISOString(),
    department: staffText(staff.department),
    email: staff.email,
    emailAlertRoles: staff.emailAlertRoles ?? [],
    employmentStatus: staff.employmentStatus ?? "Confirmed",
    function: staffText(staff.function),
    id: staff._id,
    joiningDate: staffText(staff.joiningDate),
    leaveEscalationApproverName: staffText(staff.leaveEscalationApproverName),
    leaveEscalationApproverStaffId: staffText(staff.leaveEscalationApproverStaffId),
    leaveFinalAuthorityName: staffText(staff.leaveFinalAuthorityName),
    leaveFinalAuthorityStaffId: staffText(staff.leaveFinalAuthorityStaffId),
    leaveHeadApproverId: staffText(staff.leaveHeadApproverId),
    leaveHeadApproverName: staff.leaveHeadApproverId
      ? staffText(approverNameById.get(staff.leaveHeadApproverId))
      : "",
    leaveHrCopyName: staffText(staff.leaveHrCopyName),
    leaveHrCopyStaffId: staffText(staff.leaveHrCopyStaffId),
    leaveLevel1ApproverName: staffText(staff.leaveLevel1ApproverName),
    leaveLevel1ApproverStaffId: staffText(staff.leaveLevel1ApproverStaffId),
    leavePolicyGroup: staffText(staff.leavePolicyGroup),
    location: staffText(staff.location),
    marriageLeaveUsed: staff.marriageLeaveUsed ?? false,
    maternityEventsUsed: staff.maternityEventsUsed ?? 0,
    mobile: staffText(staff.mobile),
    name: staff.name,
    onboardingStatus: onboardingStatus(staff),
    paternityEventsUsed: staff.paternityEventsUsed ?? 0,
    pendingOnboarding: Boolean(staff.pendingPasswordSetup),
    reportingManagerName: staffText(staff.reportingManagerName),
    reportingManagerStaffId: staffText(staff.reportingManagerStaffId),
    roles: staff.roles,
    updatedAt: new Date(staff.updatedAt).toISOString(),
  };
}

function presentDirectoryRow(
  staff: Doc<"staffUsers">,
  officeNames: Map<Id<"offices">, string>,
  access: Awaited<ReturnType<typeof requireAnyPermission>>
) {
  const currentUserMatches = access.staffId
    ? staff._id === access.staffId
    : normalizeEmail(staff.email) === normalizeEmail(access.email);
  return {
    confirmationDate: staffText(staff.confirmationDate),
    department: staff.department ?? staff.roles[0] ?? "",
    email: staff.email,
    employmentStatus: staff.employmentStatus ?? "Confirmed",
    function: staff.function ?? staff.roles.join(", "),
    id: staff._id,
    isCurrentUser: currentUserMatches,
    joiningDate: staffText(staff.joiningDate),
    leaveEscalationApproverName: staffText(staff.leaveEscalationApproverName),
    leaveEscalationApproverStaffId: staffText(staff.leaveEscalationApproverStaffId),
    leaveFinalAuthorityName: staffText(staff.leaveFinalAuthorityName),
    leaveFinalAuthorityStaffId: staffText(staff.leaveFinalAuthorityStaffId),
    leaveHrCopyName: staffText(staff.leaveHrCopyName),
    leaveHrCopyStaffId: staffText(staff.leaveHrCopyStaffId),
    leaveLevel1ApproverName: staffText(staff.leaveLevel1ApproverName),
    leaveLevel1ApproverStaffId: staffText(staff.leaveLevel1ApproverStaffId),
    leavePolicyGroup: staffText(staff.leavePolicyGroup),
    location: staff.location ?? (staff.officeId ? officeNames.get(staff.officeId) : "") ?? "",
    mobile: staffText(staff.mobile),
    name: staff.name,
    reportingManagerName: staffText(staff.reportingManagerName),
    reportingManagerStaffId: staffText(staff.reportingManagerStaffId),
    roles: staff.roles,
  };
}

const EXTERNAL_LOGIN_MESSAGE =
  "This sign-in belongs to an external tour manager. External tour managers are managed from their profile.";

function assertNotExternalLogin(staff: Doc<"staffUsers"> | null | undefined) {
  if (staff && isExternalTourManagerStaff(staff)) {
    throw new ConvexError(EXTERNAL_LOGIN_MESSAGE);
  }
}

/** Employees only: external tour manager logins stay out of staff lists and pickers. */
function isEmployee(staff: Doc<"staffUsers">) {
  return !isExternalTourManagerStaff(staff);
}

function staffNumber(value: number | undefined) {
  return value ?? 0;
}

interface UpsertStaffArgs {
  active: boolean;
  confirmationDate?: string;
  department?: string;
  email: string;
  emailAlertRoles?: string[];
  employmentStatus?: "Confirmed" | "Probationer";
  function?: string;
  joiningDate?: string;
  leaveHeadApproverId?: string;
  leavePolicyGroup?: string;
  location?: string;
  marriageLeaveUsed?: boolean;
  maternityEventsUsed?: number;
  mobile?: string;
  name: string;
  paternityEventsUsed?: number;
  reportingManagerName?: string;
  reportingManagerStaffId?: string;
  roles: string[];
  seen?: SeenValues;
  staffId?: string;
}

async function resolveActiveStaffReference(
  ctx: Parameters<typeof recordBootstrapProvisioning>[0],
  rawId: string | undefined,
  labels: { inactive: string; invalid: string }
) {
  if (!rawId) {
    return null;
  }
  const staffId = ctx.db.normalizeId("staffUsers", rawId);
  if (!staffId) {
    throw new ConvexError(labels.invalid);
  }
  const staff = await ctx.db.get("staffUsers", staffId);
  if (!staff?.active) {
    throw new ConvexError(labels.inactive);
  }
  return staff;
}

function buildStaffPayload(
  args: UpsertStaffArgs,
  options: {
    emailAlertRoles: (typeof ALL_ROLES)[number][];
    emailNormalized: string;
    leaveHeadApproverId?: Id<"staffUsers">;
    now: number;
    reportingManager?: Doc<"staffUsers"> | null;
    roles: (typeof ALL_ROLES)[number][];
  }
) {
  const reportingManagerName =
    options.reportingManager?.name?.trim() || args.reportingManagerName?.trim() || "";
  return {
    active: args.active,
    confirmationDate: staffText(args.confirmationDate),
    department: args.department?.trim() || "",
    email: args.email.trim(),
    emailAlertRoles: options.emailAlertRoles,
    emailNormalized: options.emailNormalized,
    employmentStatus: args.employmentStatus ?? "Confirmed",
    function: args.function?.trim() || "",
    joiningDate: staffText(args.joiningDate),
    leaveHeadApproverId: options.leaveHeadApproverId,
    leavePolicyGroup: args.leavePolicyGroup?.trim() || "",
    location: args.location?.trim() || "",
    marriageLeaveUsed: args.marriageLeaveUsed ?? false,
    maternityEventsUsed: Math.max(staffNumber(args.maternityEventsUsed), 0),
    mobile: args.mobile?.trim() || "",
    name: args.name.trim(),
    paternityEventsUsed: Math.max(staffNumber(args.paternityEventsUsed), 0),
    reportingManagerName,
    reportingManagerStaffId: options.reportingManager?._id,
    roles: options.roles,
    updatedAt: options.now,
  };
}

function seenStaffFields(staff: Doc<"staffUsers">) {
  return {
    active: seenFlag("Active", staff.active),
    confirmationDate: seenDate("Confirmation date", staff.confirmationDate),
    department: seenText("Department", staff.department),
    email: seenText("Email", staff.email),
    emailAlertRoles: {
      label: "Additional email alert roles",
      value: staff.emailAlertRoles ?? [],
      words: (staff.emailAlertRoles ?? []).join(", "),
    },
    employmentStatus: seenText("Employment status", staff.employmentStatus ?? "Confirmed"),
    function: seenText("Function", staff.function),
    joiningDate: seenDate("Joining date", staff.joiningDate),
    leaveHeadApproverId: seenLink("Leave head approver", staff.leaveHeadApproverId),
    leavePolicyGroup: seenText("Leave policy group", staff.leavePolicyGroup),
    location: seenText("Location", staff.location),
    marriageLeaveUsed: seenFlag("Marriage leave taken", staff.marriageLeaveUsed),
    maternityEventsUsed: seenNumber("Maternity leave taken", staff.maternityEventsUsed ?? 0),
    mobile: seenText("Mobile", staff.mobile),
    name: seenText("Name", staff.name),
    paternityEventsUsed: seenNumber("Paternity leave taken", staff.paternityEventsUsed ?? 0),
    reportingManagerName: seenText("Reporting manager", staff.reportingManagerName),
    reportingManagerStaffId: seenLink(
      "Reporting manager",
      staff.reportingManagerStaffId,
      staff.reportingManagerName
    ),
    roles: { label: "Roles", value: staff.roles, words: staff.roles.join(", ") },
  };
}

/**
 * With `seen`, only the fields it names were changed. The others came from a form that may be old,
 * so they are not read: a manager who has left meanwhile does not stop someone fixing a phone number.
 */
async function staffArgsToSave(ctx: MutationCtx, sent: UpsertStaffArgs) {
  const { seen } = sent;
  const staffId = sent.staffId ? ctx.db.normalizeId("staffUsers", sent.staffId) : null;
  const stored = seen && staffId ? await ctx.db.get("staffUsers", staffId) : null;
  if (!(seen && stored)) {
    return { args: sent, isChanged: () => true };
  }
  const isChanged = (field: string) =>
    field === "updatedAt" || (field === "emailNormalized" ? "email" : field) in seen;
  return {
    args: {
      ...sent,
      email: isChanged("email") ? sent.email : stored.email,
      leaveHeadApproverId: isChanged("leaveHeadApproverId") ? sent.leaveHeadApproverId : undefined,
      reportingManagerStaffId: isChanged("reportingManagerStaffId")
        ? sent.reportingManagerStaffId
        : undefined,
      roles: isChanged("roles") ? sent.roles : stored.roles,
    },
    isChanged,
  };
}

async function recordBootstrapProvisioning(
  ctx: Parameters<typeof createActivity>[0],
  access: Awaited<ReturnType<typeof requireStaff>>,
  staffId: Id<"staffUsers">,
  action: "bootstrap_staff_created" | "bootstrap_staff_updated"
) {
  if (!access.bootstrap) {
    return;
  }
  await createActivity(ctx, access, {
    action,
    entityId: String(staffId),
    entityType: "staffUser",
    message: "Bootstrap authority changed a staff access record.",
    metadata: {
      bootstrapAuthorityExpiresAt: getBootstrapAuthorityExpiry(),
    },
  });
}

export const getMyPortalAccess = query({
  args: {},
  handler: async (ctx) => await getPortalAccess(ctx),
  returns: portalAccessResultValidator,
});

/**
 * Says that this server takes the arguments that `src/lib/portal/addedArguments.ts` names. An older one
 * has no such function. It stands apart from `getMyPortalAccess`, whose answer server actions pass on.
 */
export const comparesSaves = query({
  args: {},
  handler: async (ctx) => {
    await requireStaffSession(ctx);
    return true as const;
  },
  returns: v.literal(true),
});

export const listStaff = query({
  args: {
    active: v.optional(v.boolean()),
    department: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    const page = await applyCrmCursorFilters(
      ctx.db.query("staffUsers").withIndex("by_name").order("asc"),
      { equals: { active: args.active, department: args.department } }
    ).paginate(boundedPaginationOptions(args.paginationOpts));
    const rows = page.page.filter(isEmployee);
    const approverIds = [
      ...new Set(
        rows.flatMap((member) => {
          if (!member.leaveHeadApproverId) {
            return [];
          }
          const normalizedId = ctx.db.normalizeId("staffUsers", member.leaveHeadApproverId);
          return normalizedId ? [normalizedId] : [];
        })
      ),
    ];
    const approvers = await mapInBoundedBatches(
      approverIds,
      async (id) => await ctx.db.get("staffUsers", id)
    );
    const approverNameById = new Map(
      approverIds.map((id, index) => [id, approvers[index]?.name ?? ""])
    );
    return {
      ...page,
      page: rows.map((staff) => presentStaffRow(staff, approverNameById)),
    };
  },
  returns: staffListPageResultValidator,
});

export const listDirectory = query({
  args: {
    department: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const [access, offices, page] = await Promise.all([
      requireAnyPermission(ctx, [PERMISSIONS.VIEW_TEAM]),
      ctx.db.query("offices").take(100),
      applyCrmCursorFilters(ctx.db.query("staffUsers").withIndex("by_name").order("asc"), {
        equals: { active: true, department: args.department },
      }).paginate(boundedPaginationOptions(args.paginationOpts)),
    ]);
    const officeNames = new Map(offices.map((office) => [office._id, office.name]));
    return {
      ...page,
      page: page.page
        .filter(isEmployee)
        .map((staff) => presentDirectoryRow(staff, officeNames, access)),
    };
  },
  returns: staffDirectoryListPageResultValidator,
});

/** Minimal staff list for assignment dropdowns (Sales query SPOC, modals) without full team-directory access. */
export const listTeamOptions = query({
  args: {},
  handler: async (ctx) => {
    await requireAnyPermission(ctx, [...TEAM_PICKER_PERMISSIONS]);
    const rows = await ctx.db.query("staffUsers").collect();
    return rows
      .filter((staff) => staff.active && isEmployee(staff))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((staff) => ({
        department: staff.department ?? staff.roles[0] ?? "",
        email: staff.email,
        employmentStatus: staff.employmentStatus ?? "Confirmed",
        function: staff.function ?? staff.roles.join(", "),
        id: staff._id,
        joiningDate: staff.joiningDate ?? "",
        location: staff.location ?? "",
        mobile: staff.mobile ?? "",
        name: staff.name,
        roles: staff.roles,
      }));
  },
  returns: v.array(
    v.object({
      department: v.string(),
      email: v.string(),
      employmentStatus: v.string(),
      function: v.string(),
      id: v.id("staffUsers"),
      joiningDate: v.string(),
      location: v.string(),
      mobile: v.string(),
      name: v.string(),
      roles: v.array(v.string()),
    })
  ),
});

export const listAccountsForJobCards = query({
  args: {},
  handler: async (ctx) => {
    // Only the Job Card creation flow uses this list (its caller already needs manage:jobCards).
    await requireStaff(ctx, PERMISSIONS.MANAGE_JOB_CARDS);
    const rows = await ctx.db.query("staffUsers").collect();
    return rows
      .filter(
        (staff) =>
          staff.active && staff.roles.some((role) => ["Accounts", "Accounts Head"].includes(role))
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((staff) => ({
        email: staff.email,
        id: staff._id,
        jobCardCreatorEnabled: Boolean(staff.jobCardCreatorEnabled),
        name: staff.name,
        roles: staff.roles,
      }));
  },
  returns: accountsStaffListResultValidator,
});

export const setJobCardCreatorAccess = mutation({
  args: {
    enabled: v.boolean(),
    staffId: v.string(),
  },
  handler: async (ctx, args) => {
    await requireHeadOrAdmin(ctx, ["Accounts Head"]);
    const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
    if (!staffId) {
      throw new ConvexError("Invalid staff id");
    }
    const staff = await ctx.db.get("staffUsers", staffId);
    if (!staff?.active) {
      throw new ConvexError("Staff member not found");
    }
    if (!staff.roles.some((role) => ["Accounts", "Accounts Head"].includes(role))) {
      throw new ConvexError("Selected staff member is not in Accounts");
    }
    await ctx.db.patch("staffUsers", staffId, {
      jobCardCreatorEnabled: args.enabled,
      updatedAt: Date.now(),
    });
    return { id: staffId };
  },
  returns: staffIdResultValidator,
});

export const upsertStaff = seenMutation({
  args: {
    active: v.boolean(),
    confirmationDate: v.optional(v.string()),
    department: v.optional(v.string()),
    email: v.string(),
    emailAlertRoles: v.optional(v.array(v.string())),
    employmentStatus: v.optional(v.union(v.literal("Probationer"), v.literal("Confirmed"))),
    function: v.optional(v.string()),
    joiningDate: v.optional(v.string()),
    leaveHeadApproverId: v.optional(v.string()),
    leavePolicyGroup: v.optional(v.string()),
    location: v.optional(v.string()),
    marriageLeaveUsed: v.optional(v.boolean()),
    maternityEventsUsed: v.optional(v.number()),
    mobile: v.optional(v.string()),
    name: v.string(),
    paternityEventsUsed: v.optional(v.number()),
    reportingManagerName: v.optional(v.string()),
    reportingManagerStaffId: v.optional(v.string()),
    roles: v.array(v.string()),
    staffId: v.optional(v.string()),
  },
  handler: async (ctx, sent) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    const { args, isChanged } = await staffArgsToSave(ctx, sent);
    const emailNormalized = normalizeEmail(args.email);
    if (!emailNormalized?.includes("@")) {
      throw new ConvexError("A valid email is required");
    }

    const roles = sanitizeRoles(args.roles);
    const emailAlertRoles = args.emailAlertRoles?.length ? sanitizeRoles(args.emailAlertRoles) : [];
    const [leaveHeadApprover, reportingManager] = await Promise.all([
      resolveActiveStaffReference(ctx, args.leaveHeadApproverId, {
        inactive: "Leave head approver must be an active staff member",
        invalid: "Invalid leave head approver",
      }),
      resolveActiveStaffReference(ctx, args.reportingManagerStaffId, {
        inactive: "Reporting manager must be an active staff member",
        invalid: "Invalid reporting manager",
      }),
    ]);
    const now = Date.now();
    const existingByEmail = await ctx.db
      .query("staffUsers")
      .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
      .unique();
    assertNotExternalLogin(existingByEmail);
    const normalizedStaffId = args.staffId ? ctx.db.normalizeId("staffUsers", args.staffId) : null;
    const payload = buildStaffPayload(args, {
      emailAlertRoles,
      emailNormalized,
      leaveHeadApproverId: leaveHeadApprover?._id,
      now,
      reportingManager,
      roles,
    });

    if (normalizedStaffId) {
      const current = await ctx.db.get("staffUsers", normalizedStaffId);
      if (!current) {
        throw new ConvexError("Staff member not found");
      }
      assertNotExternalLogin(current);
      if (existingByEmail && existingByEmail._id !== normalizedStaffId) {
        throw new ConvexError("Email is already assigned to another staff member");
      }

      assertStillAsSeen(args, seenStaffFields(current));
      await ctx.db.patch(
        "staffUsers",
        normalizedStaffId,
        Object.fromEntries(Object.entries(payload).filter(([field]) => isChanged(field)))
      );
      const emailChanged = current.emailNormalized !== emailNormalized;
      if (emailChanged) {
        await ctx.db.patch("staffUsers", normalizedStaffId, { emailInviteDue: true });
      }
      // Without an account yet, `linkAuthUserId` sees to it when the running setup makes one.
      if (emailChanged && current.authUserId) {
        await ctx.scheduler.runAfter(0, internal.crm.staffAction.inviteAtCorrectedEmail, {
          staffId: normalizedStaffId,
        });
      }

      await recordBootstrapProvisioning(ctx, access, normalizedStaffId, "bootstrap_staff_updated");

      return { created: false, id: normalizedStaffId };
    }

    assertDateExists("Joining Date", args.joiningDate, existingByEmail?.joiningDate);
    assertDateExists("Confirmation Date", args.confirmationDate, existingByEmail?.confirmationDate);
    if (existingByEmail) {
      await ctx.db.patch("staffUsers", existingByEmail._id, payload);
      await recordBootstrapProvisioning(
        ctx,
        access,
        existingByEmail._id,
        "bootstrap_staff_updated"
      );
      return { created: false, id: existingByEmail._id };
    }

    const id = await ctx.db.insert("staffUsers", {
      ...payload,
      createdAt: now,
      invitedBy: access.authUserId,
      pendingPasswordSetup: true,
    });

    await ctx.scheduler.runAfter(0, internal.crm.staffAction.provisionStaffUser, {
      email: args.email.trim(),
      name: args.name.trim(),
      staffId: id,
    });

    await recordBootstrapProvisioning(ctx, access, id, "bootstrap_staff_created");

    return { created: true, id };
  },
  returns: staffUpsertResultValidator,
});

/** What has to be handed over before `removeStaff` accepts. Null when there is nobody to delete. */
export const getOpenWork = query({
  args: { staffId: v.string() },
  handler: async (ctx, args) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
    const staff = staffId ? await ctx.db.get("staffUsers", staffId) : null;
    return staff && isEmployee(staff) ? await readStaffOpenWork(ctx, staff) : null;
  },
  returns: v.union(staffOpenWorkResultValidator, v.null()),
});

export const removeStaff = mutation({
  args: {
    staffId: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    const staffId = ctx.db.normalizeId("staffUsers", args.staffId);
    if (!staffId) {
      throw new ConvexError("Invalid staff id");
    }
    const staff = await ctx.db.get("staffUsers", staffId);
    if (!staff) {
      throw new ConvexError("Staff member not found");
    }
    assertNotExternalLogin(staff);
    if (staff.emailNormalized === normalizeEmail(access.email)) {
      throw new ConvexError("You cannot delete your own staff access");
    }
    const openWork = await readStaffOpenWork(ctx, staff);
    if (!mayBeDeleted(openWork)) {
      throw new ConvexError(openWorkRefusal(openWork));
    }
    await ctx.db.delete("staffUsers", staffId);
    return { id: staffId };
  },
  returns: staffIdResultValidator,
});

/**
 * An external tour manager's login must never share a Better Auth account with another staff
 * record: provisioning links any existing account with the same email, which would otherwise
 * attach the employee's account (and lock both out, since sign-in needs exactly one match).
 */
async function assertAuthUserFreeForExternalLogin(
  ctx: Pick<MutationCtx, "db">,
  authUserId: string,
  staffId: Id<"staffUsers">
) {
  const holders = await ctx.db
    .query("staffUsers")
    .withIndex("by_authUserId", (q) => q.eq("authUserId", authUserId))
    .take(2);
  if (holders.some((holder) => holder._id !== staffId)) {
    throw new ConvexError(
      "This sign-in account belongs to another staff record and cannot become an external tour manager login"
    );
  }
}

/** Read by the provisioning action before it reuses an existing Better Auth account. */
export const isAuthUserLinkedElsewhere = internalQuery({
  args: { authUserId: v.string(), staffId: v.id("staffUsers") },
  handler: async (ctx, args) => {
    const holders = await ctx.db
      .query("staffUsers")
      .withIndex("by_authUserId", (q) => q.eq("authUserId", args.authUserId))
      .take(2);
    return holders.some((holder) => holder._id !== args.staffId);
  },
  returns: v.boolean(),
});

export const linkAuthUserId = internalMutation({
  args: {
    authUserId: v.string(),
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    const staff = await ctx.db.get("staffUsers", args.staffId);
    if (!staff) {
      return null;
    }
    if (isExternalTourManagerStaff(staff)) {
      await assertAuthUserFreeForExternalLogin(ctx, args.authUserId, staff._id);
    }

    await ctx.db.patch("staffUsers", args.staffId, {
      authUserId: args.authUserId,
      updatedAt: Date.now(),
    });
    if (!staff.authUserId && staff.emailInviteDue) {
      if (normalizeEmail(args.email ?? staff.email) === staff.emailNormalized) {
        // The setup that links now invites this very address.
        await ctx.db.patch("staffUsers", args.staffId, { emailInviteDue: false });
      } else {
        await ctx.scheduler.runAfter(0, internal.crm.staffAction.inviteAtCorrectedEmail, {
          staffId: args.staffId,
        });
      }
    }

    await syncAuthRecords(ctx, {
      authUserId: args.authUserId,
      email: args.email ?? staff.email,
      name: args.name ?? staff.name,
    });
    return null;
  },
  returns: v.null(),
});

export const getStaffForOnboarding = internalQuery({
  args: {
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    const staff = await ctx.db.get("staffUsers", args.staffId);
    if (!staff) {
      return null;
    }
    return {
      authUserId: staff.authUserId,
      email: staff.email,
      name: staff.name,
      pendingPasswordSetup: staff.pendingPasswordSetup ?? false,
      staffId: staff._id,
    };
  },
  returns: staffOnboardingRecordResultValidator,
});

/**
 * Takes the one invitation a corrected email has coming, and answers who to invite. Null when it was
 * taken before, or when there is no account to move yet.
 */
export const claimCorrectedInvite = internalMutation({
  args: {
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    const staff = await ctx.db.get("staffUsers", args.staffId);
    // Undefined: planned by a server from before this field.
    if (!staff?.authUserId || staff.emailInviteDue === false) {
      return null;
    }
    await ctx.db.patch("staffUsers", args.staffId, { emailInviteDue: false });
    return {
      authUserId: staff.authUserId,
      email: staff.email,
      name: staff.name,
      pendingPasswordSetup: staff.pendingPasswordSetup ?? false,
      staffId: staff._id,
    };
  },
  returns: staffOnboardingRecordResultValidator,
});

export const markPendingOnboarding = internalMutation({
  args: {
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch("staffUsers", args.staffId, {
      pendingPasswordSetup: true,
      updatedAt: Date.now(),
    });
    return null;
  },
  returns: v.null(),
});

export const getStaffPendingPasswordSetup = internalQuery({
  args: {
    email: v.string(),
  },
  handler: async (ctx, args) => {
    const emailNormalized = normalizeEmail(args.email);
    const staff = await ctx.db
      .query("staffUsers")
      .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", emailNormalized))
      .unique();
    if (!staff || staff.pendingPasswordSetup === false) {
      return null;
    }
    return {
      authUserId: staff.authUserId,
      email: staff.email,
      name: staff.name,
      pendingPasswordSetup: staff.pendingPasswordSetup ?? true,
      staffId: staff._id,
    };
  },
  returns: staffOnboardingRecordResultValidator,
});

export const clearPendingPasswordSetup = internalMutation({
  args: {
    staffId: v.id("staffUsers"),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch("staffUsers", args.staffId, {
      pendingPasswordSetup: false,
      updatedAt: Date.now(),
    });
    return null;
  },
  returns: v.null(),
});
