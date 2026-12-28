import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import type { RuntimeValue } from "../lib/runtimeValues";
import {
  ALL_ROLES,
  isExternalTourManagerStaff,
  normalizeEmail,
  PERMISSIONS,
  requireStaff,
  type StaffRole,
} from "./lib";
import { staffWorkbookResultValidator } from "./staffSettingsReturnContracts";

type StaffUser = Doc<"staffUsers">;
type WorkbookValue = string | number | boolean | string[];
const DIRECTOR_WORD_PATTERN = /\bdirector\b/;
const SALES_HEAD_PATTERN = /\b(?:sales (?:head|hod)|(?:head|hod) of sales)\b/i;
const ACCOUNTS_HEAD_PATTERN = /\b(?:accounts (?:head|hod)|(?:head|hod) of accounts)\b/i;

/** Roles no wording in the sheet gives, so leaving them out of the sheet does not take them away. */
const ROLES_THE_SHEET_CANNOT_NAME: readonly StaffRole[] = ["Admin", "Contracting Cement"];

interface StaffWorkbookRow {
  departmentTeam?: string;
  email: string;
  escalationApproverName?: string;
  finalAuthorityName?: string;
  hrCopyName?: string;
  jobRole?: string;
  level1ApproverName?: string;
  location?: string;
  mobile?: string;
  name: string;
  notes?: string;
  sourceRowNumber?: number;
  sourceSheet?: string;
}

interface StaffWorkbookPatch {
  department: string;
  email: string;
  emailNormalized: string;
  function: string;
  leaveEscalationApproverName: string;
  leaveEscalationApproverStaffId?: Id<"staffUsers">;
  leaveFinalAuthorityName: string;
  leaveFinalAuthorityStaffId?: Id<"staffUsers">;
  leaveHrCopyName: string;
  leaveHrCopyStaffId?: Id<"staffUsers">;
  leaveLevel1ApproverName: string;
  leaveLevel1ApproverStaffId?: Id<"staffUsers">;
  location: string;
  mobile: string;
  name: string;
  roles: StaffRole[];
}

interface StaffWorkbookPreviewRow {
  action: "created" | "updated" | "unchanged" | "skipped";
  after: Record<string, WorkbookValue>;
  before: Record<string, WorkbookValue>;
  changes: Array<{ field: string; before: WorkbookValue; after: WorkbookValue }>;
  email: string;
  emailNormalized: string;
  message?: string;
  name: string;
  sourceRowNumber?: number;
  sourceSheet?: string;
  staffId?: Id<"staffUsers">;
}

const validRoleSet = new Set<string>(ALL_ROLES);

const staffWorkbookRowValidator = v.object({
  departmentTeam: v.optional(v.string()),
  email: v.string(),
  escalationApproverName: v.optional(v.string()),
  finalAuthorityName: v.optional(v.string()),
  hrCopyName: v.optional(v.string()),
  jobRole: v.optional(v.string()),
  level1ApproverName: v.optional(v.string()),
  location: v.optional(v.string()),
  mobile: v.optional(v.string()),
  name: v.string(),
  notes: v.optional(v.string()),
  sourceRowNumber: v.optional(v.number()),
  sourceSheet: v.optional(v.string()),
});

function cleanText(value: RuntimeValue) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*&\s*/g, " & ")
    .trim();
}

function comparableText(value: RuntimeValue) {
  return cleanText(value).toLowerCase();
}

function canonicalStaffJobRole(value: RuntimeValue) {
  const cleaned = cleanText(value);
  const key = comparableText(cleaned);
  if (key.includes("finance") && (key.includes("head") || key.includes("hod"))) {
    return "Finance Head";
  }
  return cleaned;
}

function addRole(roles: Set<StaffRole>, role: StaffRole) {
  if (validRoleSet.has(role)) {
    roles.add(role);
  }
}

function addDepartmentRole(
  roles: Set<StaffRole>,
  text: string,
  marker: string,
  role: StaffRole,
  headRole?: StaffRole
) {
  if (!text.includes(marker)) {
    return;
  }
  addRole(roles, role);
  if (headRole && (text.includes("head") || text.includes("hod"))) {
    addRole(roles, headRole);
  }
}

function addCementRoles(roles: Set<StaffRole>, text: string) {
  if (!text.includes("cement")) {
    return;
  }
  if (roles.has("Sales")) {
    addRole(roles, "Sales Cement");
  }
  if (roles.has("Operations")) {
    addRole(roles, "Operations Cement");
  }
  if (roles.has("Directors")) {
    addRole(roles, "Director Cement");
  }
}

function inferRolesFromWorkbook(jobRole: string, departmentTeam: string): StaffRole[] {
  const text = `${jobRole} ${departmentTeam}`.toLowerCase();
  const roles = new Set<StaffRole>();

  if (DIRECTOR_WORD_PATTERN.test(text)) {
    addRole(roles, "Directors");
  }
  if (text.includes("sales")) {
    addRole(roles, "Sales");
  }
  if ([jobRole, departmentTeam].some((words) => SALES_HEAD_PATTERN.test(words))) {
    addRole(roles, "Sales Head");
  }
  addDepartmentRole(roles, text, "contracting", "Contracting", "Contracting Head");
  if (text.includes("operation") || text.includes("designing") || text.includes("visa")) {
    addRole(roles, "Operations");
    if (text.includes("head") || text.includes("hod")) {
      addRole(roles, "Operations Head");
    }
  }
  if (text.includes("ticketing")) {
    if (text.includes("head")) {
      addRole(roles, "Head of Ticketing");
    } else {
      addRole(roles, "Ticketing");
    }
  }
  if (text.includes("tour manager")) {
    addRole(roles, "Tour Manager");
  }
  if (text.includes("accounts") || text.includes("expense") || text.includes("job card")) {
    addRole(roles, "Accounts");
  }
  if ([jobRole, departmentTeam].some((words) => ACCOUNTS_HEAD_PATTERN.test(words))) {
    addRole(roles, "Accounts Head");
  }
  if (text.includes("finance")) {
    addRole(roles, "Finance");
  }
  if (text.includes("hr")) {
    addRole(roles, "HR");
  }

  addCementRoles(roles, text);

  if (roles.size === 0) {
    addRole(roles, "Operations");
  }

  return ALL_ROLES.filter((role) => roles.has(role));
}

function rolesAfterWorkbook(inferred: StaffRole[], current: readonly string[] = []) {
  const kept = ROLES_THE_SHEET_CANNOT_NAME.filter((role) => current.includes(role));
  return ALL_ROLES.filter((role) => inferred.includes(role) || kept.includes(role));
}

function nameKey(value: RuntimeValue) {
  return cleanText(value).toLowerCase();
}

function staffNameIndex(staffRows: StaffUser[]) {
  const index = new Map<string, StaffUser>();
  for (const staff of staffRows) {
    const key = nameKey(staff.name);
    if (key && !index.has(key)) {
      index.set(key, staff);
    }
  }
  return index;
}

function resolveApproverId(
  name: string,
  employee: { name: string; staffId?: Id<"staffUsers"> },
  staffByName: Map<string, StaffUser>
) {
  const key = nameKey(name);
  if (!key) {
    return;
  }
  if (key === "self") {
    return employee.staffId;
  }
  return staffByName.get(key)?._id;
}

function normalizeWorkbookPatch(
  row: StaffWorkbookRow,
  options: {
    staffByName: Map<string, StaffUser>;
    employee?: { name: string; roles?: readonly string[]; staffId?: Id<"staffUsers"> };
  }
) {
  const email = cleanText(row.email);
  const emailNormalized = normalizeEmail(email);
  if (!emailNormalized?.includes("@")) {
    throw new ConvexError("Invalid staff email");
  }
  const name = cleanText(row.name);
  if (!name) {
    throw new ConvexError("Staff name is required");
  }

  const functionName = canonicalStaffJobRole(row.jobRole);
  const department = cleanText(row.departmentTeam);
  const employee: NonNullable<typeof options.employee> = options.employee ?? { name };
  const level1Name = cleanText(row.level1ApproverName);
  const escalationName = cleanText(row.escalationApproverName);
  const finalAuthorityName = cleanText(row.finalAuthorityName);
  const hrCopyName = cleanText(row.hrCopyName);

  return {
    department,
    email,
    emailNormalized,
    function: functionName,
    leaveEscalationApproverName: escalationName,
    leaveEscalationApproverStaffId: resolveApproverId(
      escalationName,
      employee,
      options.staffByName
    ),
    leaveFinalAuthorityName: finalAuthorityName,
    leaveFinalAuthorityStaffId: resolveApproverId(
      finalAuthorityName,
      employee,
      options.staffByName
    ),
    leaveHrCopyName: hrCopyName,
    leaveHrCopyStaffId: resolveApproverId(hrCopyName, employee, options.staffByName),
    leaveLevel1ApproverName: level1Name,
    leaveLevel1ApproverStaffId: resolveApproverId(level1Name, employee, options.staffByName),
    location: cleanText(row.location),
    mobile: cleanText(row.mobile),
    name,
    roles: rolesAfterWorkbook(inferRolesFromWorkbook(functionName, department), employee.roles),
  };
}

const previewFields = [
  "email",
  "name",
  "roles",
  "department",
  "function",
  "mobile",
  "location",
  "leaveLevel1ApproverName",
  "leaveLevel1ApproverStaffId",
  "leaveEscalationApproverName",
  "leaveEscalationApproverStaffId",
  "leaveFinalAuthorityName",
  "leaveFinalAuthorityStaffId",
  "leaveHrCopyName",
  "leaveHrCopyStaffId",
] as const;

function comparableValue(value: RuntimeValue) {
  if (Array.isArray(value)) {
    return value.join("|");
  }
  return cleanText(value);
}

function buildChanges(existing: StaffUser | null, after: StaffWorkbookPatch) {
  const changes: StaffWorkbookPreviewRow["changes"] = [];
  for (const field of previewFields) {
    const before = existing ? (existing[field] ?? (Array.isArray(after[field]) ? [] : "")) : "";
    const afterValue = after[field] ?? "";
    if (comparableValue(before) === comparableValue(afterValue)) {
      continue;
    }
    changes.push({
      after: afterValue,
      before,
      field,
    });
  }
  return changes;
}

function previewAfter(patch: StaffWorkbookPatch) {
  return Object.fromEntries(previewFields.map((field) => [field, patch[field] ?? ""]));
}

function summarize(rows: StaffWorkbookPreviewRow[]) {
  return {
    created: rows.filter((row) => row.action === "created").length,
    skipped: rows.filter((row) => row.action === "skipped").length,
    unchanged: rows.filter((row) => row.action === "unchanged").length,
    updated: rows.filter((row) => row.action === "updated").length,
  };
}

/** External tour manager logins never act as reporting managers or leave approvers. */
function employeesOnly(rows: Doc<"staffUsers">[]) {
  return rows.filter((staff) => !isExternalTourManagerStaff(staff));
}

export async function buildStaffWorkbookPreviewForTest(
  ctx: QueryCtx | MutationCtx,
  rows: StaffWorkbookRow[]
) {
  const staffRows = await ctx.db.query("staffUsers").collect();
  const staffByEmail = new Map(staffRows.map((staff) => [staff.emailNormalized, staff]));
  const staffByName = staffNameIndex(employeesOnly(staffRows));
  const workbookEmailCounts = rows.reduce((counts, row) => {
    const emailNormalized = normalizeEmail(row.email);
    if (emailNormalized) {
      counts.set(emailNormalized, (counts.get(emailNormalized) ?? 0) + 1);
    }
    return counts;
  }, new Map<string, number>());

  const previewRows: StaffWorkbookPreviewRow[] = rows.map((row) => {
    try {
      const emailNormalized = normalizeEmail(row.email);
      if (emailNormalized && (workbookEmailCounts.get(emailNormalized) ?? 0) > 1) {
        return {
          action: "skipped",
          after: {},
          before: {},
          changes: [],
          email: cleanText(row.email),
          emailNormalized,
          message: "Duplicate staff email in workbook; review before applying",
          name: cleanText(row.name),
          sourceRowNumber: row.sourceRowNumber,
          sourceSheet: row.sourceSheet,
        };
      }
      const existing = staffByEmail.get(emailNormalized) ?? null;
      if (existing && isExternalTourManagerStaff(existing)) {
        throw new Error(
          "This email is an external tour manager's sign-in; manage it from their profile"
        );
      }
      const after = normalizeWorkbookPatch(row, {
        employee: { name: cleanText(row.name), roles: existing?.roles, staffId: existing?._id },
        staffByName,
      });
      const changes = buildChanges(existing, after);
      let action: StaffWorkbookPreviewRow["action"] = "created";
      if (existing) {
        action = changes.length > 0 ? "updated" : "unchanged";
      }
      return {
        action,
        after: previewAfter(after),
        before: existing ?? {},
        changes,
        email: after.email,
        emailNormalized: after.emailNormalized,
        name: after.name,
        sourceRowNumber: row.sourceRowNumber,
        sourceSheet: row.sourceSheet,
        staffId: existing?._id,
      };
    } catch (error) {
      return {
        action: "skipped",
        after: {},
        before: {},
        changes: [],
        email: row.email,
        emailNormalized: normalizeEmail(row.email),
        message: error instanceof Error ? error.message : "Invalid staff row",
        name: row.name,
        sourceRowNumber: row.sourceRowNumber,
        sourceSheet: row.sourceSheet,
      };
    }
  });

  return { rows: previewRows, summary: summarize(previewRows) };
}

function acceptedSet(values?: string[]) {
  if (!values || values.length === 0) {
    return null;
  }
  return new Set(
    values.flatMap((value) => {
      const normalized = normalizeEmail(value);
      return normalized ? [normalized] : [];
    })
  );
}

export async function applyStaffWorkbookRowsForTest(
  ctx: MutationCtx,
  args: { rows: StaffWorkbookRow[]; acceptedEmailNormalized?: string[]; now?: number }
) {
  const now = args.now ?? Date.now();
  const accepted = acceptedSet(args.acceptedEmailNormalized);
  const initialStaffRows = await ctx.db.query("staffUsers").collect();
  const initialByEmail = new Map(initialStaffRows.map((staff) => [staff.emailNormalized, staff]));
  const initialByName = staffNameIndex(employeesOnly(initialStaffRows));
  const preview = await buildStaffWorkbookPreviewForTest(ctx, args.rows);
  const rowsToApply = args.rows.filter((row) => {
    const emailNormalized = normalizeEmail(row.email);
    if (!emailNormalized) {
      return false;
    }
    if (accepted && !accepted.has(emailNormalized)) {
      return false;
    }
    return !preview.rows.some(
      (previewRow) =>
        previewRow.emailNormalized === emailNormalized && previewRow.action === "skipped"
    );
  });

  const applied = await Promise.all(
    rowsToApply.map(async (row) => {
      const emailNormalized = normalizeEmail(row.email);
      const existing = initialByEmail.get(emailNormalized) ?? null;
      const patch = normalizeWorkbookPatch(row, {
        employee: { name: cleanText(row.name), roles: existing?.roles, staffId: existing?._id },
        staffByName: initialByName,
      });
      const changes = buildChanges(existing, patch);

      if (existing) {
        if (changes.length > 0) {
          await ctx.db.patch("staffUsers", existing._id, {
            ...patch,
            updatedAt: now,
          });
        }
        return {
          action: changes.length > 0 ? "updated" : "unchanged",
          after: previewAfter(patch),
          before: existing,
          changes,
          email: patch.email,
          emailNormalized: patch.emailNormalized,
          name: patch.name,
          sourceRowNumber: row.sourceRowNumber,
          sourceSheet: row.sourceSheet,
          staffId: existing._id,
        } satisfies StaffWorkbookPreviewRow;
      }

      const id = await ctx.db.insert("staffUsers", {
        ...patch,
        active: true,
        createdAt: now,
        invitedBy: "staff-workbook",
        pendingPasswordSetup: true,
        updatedAt: now,
      });
      return {
        action: "created",
        after: previewAfter(patch),
        before: {},
        changes,
        email: patch.email,
        emailNormalized: patch.emailNormalized,
        name: patch.name,
        sourceRowNumber: row.sourceRowNumber,
        sourceSheet: row.sourceSheet,
        staffId: id,
      } satisfies StaffWorkbookPreviewRow;
    })
  );

  const resolvedStaffRows = await ctx.db.query("staffUsers").collect();
  const resolvedByEmail = new Map(resolvedStaffRows.map((staff) => [staff.emailNormalized, staff]));
  const resolvedByName = staffNameIndex(employeesOnly(resolvedStaffRows));

  await Promise.all(
    rowsToApply.map(async (row) => {
      const staff = resolvedByEmail.get(normalizeEmail(row.email));
      if (!staff) {
        return;
      }
      const resolved = normalizeWorkbookPatch(row, {
        employee: { name: staff.name, staffId: staff._id },
        staffByName: resolvedByName,
      });
      await ctx.db.patch("staffUsers", staff._id, {
        leaveEscalationApproverStaffId: resolved.leaveEscalationApproverStaffId ?? undefined,
        leaveFinalAuthorityStaffId: resolved.leaveFinalAuthorityStaffId ?? undefined,
        leaveHrCopyStaffId: resolved.leaveHrCopyStaffId ?? undefined,
        leaveLevel1ApproverStaffId: resolved.leaveLevel1ApproverStaffId ?? undefined,
        updatedAt: now,
      });
    })
  );

  return { rows: applied, summary: summarize(applied) };
}

export function resolveFinanceHeadStaff<T extends { active?: boolean; function?: string }>(
  staffRows: T[]
): T | null {
  return (
    staffRows.find(
      (staff) =>
        staff.active !== false &&
        comparableText(canonicalStaffJobRole(staff.function)) === "finance head"
    ) ?? null
  );
}

export const previewStaffWorkbookUpdates = query({
  args: { rows: v.array(staffWorkbookRowValidator) },
  handler: async (ctx, args) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    return buildStaffWorkbookPreviewForTest(ctx, args.rows);
  },
  returns: staffWorkbookResultValidator,
});

export const applyStaffWorkbookUpdates = mutation({
  args: {
    acceptedEmailNormalized: v.optional(v.array(v.string())),
    rows: v.array(staffWorkbookRowValidator),
  },
  handler: async (ctx, args) => {
    await requireStaff(ctx, PERMISSIONS.MANAGE_STAFF);
    return applyStaffWorkbookRowsForTest(ctx, args);
  },
  returns: staffWorkbookResultValidator,
});
