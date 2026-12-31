import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { type MutationCtx, mutation, type QueryCtx, query } from "../_generated/server";
import { getVisibleJob } from "./jobCardVisibility";
import { resolveOperationalControl } from "./lib/operationalControls";
import { shouldApplyCementScope } from "./lib/recordScope";
import { PERMISSIONS } from "./lib/rolePolicy";
import { type PortalAccess, requireStaff } from "./lib/staffAccess";
import { type Problem, problemFields, startLooking } from "./paymentReviewProblems";
import { cursorValidator, PAYMENT_REVIEW_CONTROL, walk } from "./paymentReviewWalk";
import { loadWritableJob } from "./tourManagerGroupScope";

/**
 * Cashfree payments that do not match (F107, docs/PAYMENT_REVIEW.md). It reads what the payment code
 * has recorded and moves no money: refunds are made in Cashfree, and only its signed notices change a
 * booking or an invoice. A row goes when the money is settled, or when somebody marks it as checked.
 */

const REASON = { max: 240, min: 3 };

const rowValidator = v.object({
  ...problemFields,
  /** Only for somebody who may mark this row. */
  canCheck: v.boolean(),
  checked: v.union(
    v.null(),
    v.object({
      at: v.number(),
      by: v.string(),
      checkId: v.id("paymentReviewChecks"),
      reason: v.string(),
    })
  ),
});

type Ctx = MutationCtx | QueryCtx;
interface Rights {
  /** May mark what is on this Job Card, or belongs to none. */
  marks: boolean;
  sees: boolean;
}

const mayChangeInvoices = (access: PortalAccess) =>
  access.permissions.includes(PERMISSIONS.MANAGE_FINANCE);

/** Somebody who may change invoices of the whole company, not only of Cement. */
const seesCompanyMoney = (access: PortalAccess) =>
  mayChangeInvoices(access) && !shouldApplyCementScope(access);

/** Like the invoice's own. What has no Job Card, or one that was deleted, is company money. */
async function rightsOn(
  ctx: Ctx,
  access: PortalAccess,
  jobCardId: Id<"jobCards"> | null
): Promise<Rights> {
  if (!(jobCardId && (await ctx.db.get("jobCards", jobCardId)))) {
    const sees = seesCompanyMoney(access);
    return { marks: sees, sees };
  }
  if (!(await getVisibleJob(ctx, access, jobCardId))) {
    return { marks: false, sees: false };
  }
  const marks =
    mayChangeInvoices(access) &&
    (await loadWritableJob(ctx, access, jobCardId))?.scope.kind === "jobCard";
  return { marks, sees: true };
}

async function isOn(ctx: Ctx, at: number) {
  return (await resolveOperationalControl(ctx, PAYMENT_REVIEW_CONTROL, { at })).enabled;
}

const checkOf = (ctx: Ctx, rowId: string) =>
  ctx.db
    .query("paymentReviewChecks")
    .withIndex("by_rowId_and_undoneAt", (q) => q.eq("rowId", rowId).eq("undoneAt", undefined))
    .first();

/** The problems this person may see, with who may mark them and who did. */
async function rowsFor(ctx: Ctx, access: PortalAccess, problems: Problem[]) {
  const rights = new Map<Id<"jobCards"> | null, Promise<Rights>>();
  const rows = await Promise.all(
    problems.map(async ({ jobCardId, ...problem }) => {
      const known = rights.get(jobCardId) ?? rightsOn(ctx, access, jobCardId);
      rights.set(jobCardId, known);
      const { marks, sees } = await known;
      if (!sees) {
        return [];
      }
      const check = await checkOf(ctx, problem.id);
      return {
        ...problem,
        // A link past its end settles itself when it is checked, and until then its amount is blocked.
        // What cannot be worked out cannot be called checked either.
        canCheck: marks && !["link_not_checked", "not_readable"].includes(problem.kind),
        checked: check && {
          at: check.checkedAt,
          by: check.checkedByName,
          checkId: check._id,
          reason: check.reason,
        },
      };
    })
  );
  return rows.flat();
}

/** For the menu: the page is in it only while it is switched on. */
export const isOpen = query({
  args: {},
  handler: async (ctx) => {
    const access = await requireStaff(ctx);
    return access.permissions.includes(PERMISSIONS.VIEW_FINANCE) && (await isOn(ctx, Date.now()));
  },
  returns: v.boolean(),
});

const pageArgs = { cursor: v.union(v.null(), cursorValidator) };
/** Pass it back as `cursor`. Null only when everything has been looked at. */
const nextValidator = v.union(v.null(), cursorValidator);

/** One page of what does not match. A page can be empty and still have a next one. */
export const list = query({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_FINANCE);
    const now = Date.now();
    const wholeCompany = seesCompanyMoney(access);
    if (!(await isOn(ctx, now))) {
      return { next: null, on: false, rows: [], unclear: false, wholeCompany };
    }
    const { next, problems } = await walk(ctx, { cursor, now });
    const rows = await rowsFor(ctx, access, problems);
    const unclear =
      !wholeCompany &&
      problems.some(({ jobCardId, kind }) => kind === "not_readable" && jobCardId === null);
    return { next, on: true, rows, unclear, wholeCompany };
  },
  returns: v.object({
    next: nextValidator,
    on: v.boolean(),
    rows: v.array(rowValidator),
    /** Something could not be worked out, and nobody can say whether it is this person's to see. */
    unclear: v.boolean(),
    /** False for somebody who sees only the payments of some invoices. */
    wholeCompany: v.boolean(),
  }),
});

/** For the Finance home: which wait for this person, a page at a time. None while it is off. */
export const waiting = query({
  args: pageArgs,
  handler: async (ctx, { cursor }) => {
    const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
    const now = Date.now();
    if (!(await isOn(ctx, now))) {
      return { ids: [], next: null };
    }
    const { next, problems } = await walk(ctx, { cursor, now });
    const rows = await rowsFor(ctx, access, problems);
    return { ids: rows.flatMap(({ checked, id }) => (checked ? [] : id)), next };
  },
  returns: v.object({ ids: v.array(v.string()), next: nextValidator }),
});

/** The row as it is now, for somebody who may mark it. */
async function requireRow(ctx: MutationCtx, id: string) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_FINANCE);
  const now = Date.now();
  if (!(await isOn(ctx, now))) {
    throw new ConvexError("Payment review is switched off. Nothing was changed");
  }
  const { problems } = await startLooking(ctx, now)(id);
  const [row] = await rowsFor(
    ctx,
    access,
    problems.filter((problem) => problem.id === id)
  );
  if (!row) {
    throw new ConvexError("This payment changed or is settled. Look at the list again");
  }
  if (!(row.canCheck && access.staffId)) {
    throw new ConvexError("FORBIDDEN");
  }
  return { access, now, row, staffId: access.staffId };
}

export const markChecked = mutation({
  args: { id: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    const { access, now, row, staffId } = await requireRow(ctx, args.id);
    const reason = args.reason.trim();
    if (reason.length < REASON.min || reason.length > REASON.max) {
      throw new ConvexError(`Write a reason of ${REASON.min} to ${REASON.max} characters`);
    }
    // Somebody else was first: their reason stays, and this person hears it.
    if (row.checked) {
      return { alreadyBy: row.checked.by };
    }
    await ctx.db.insert("paymentReviewChecks", {
      checkedAt: now,
      checkedByName: access.name,
      checkedByStaffId: staffId,
      reason,
      rowId: row.id,
    });
    return { alreadyBy: null };
  },
  returns: v.object({
    /** Who had marked it before. This reason was then not saved. */
    alreadyBy: v.union(v.null(), v.string()),
  }),
});

/**
 * Takes away the mark this person was looking at, and no later one. Who set it, why, and who took it
 * away stay on record.
 */
export const undoCheck = mutation({
  args: { checkId: v.id("paymentReviewChecks"), id: v.string() },
  handler: async (ctx, { checkId, id }) => {
    const { access, now, row, staffId } = await requireRow(ctx, id);
    if (row.checked?.checkId !== checkId) {
      return { undone: false };
    }
    await ctx.db.patch("paymentReviewChecks", checkId, {
      undoneAt: now,
      undoneByName: access.name,
      undoneByStaffId: staffId,
    });
    return { undone: true };
  },
  returns: v.object({ undone: v.boolean() }),
});
