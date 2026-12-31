import type { Doc } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import {
  canSeeJobCardRecord,
  canSeeQueryRecord,
  isExternalTourManagerStaff,
  type PortalAccess,
  portalAccessForStaff,
} from "@convex/crm/lib";
import { recordHrefFor } from "@convex/crm/notificationPaths";
import { EXTERNAL_READER, NOTICE_CASES } from "../../../../test-helpers/notices";

/**
 * Every notice a tried save really wrote, with the people it really went to. Each of them has a page
 * for it and may see the record it names, or test-helpers/notices.ts says that they have no page.
 */
const CLOSED_TO = new Set(
  NOTICE_CASES.flatMap(({ closed, entityType, reader, title }) =>
    closed ? [`${entityType} "${title}" for ${reader}`] : []
  )
);

async function seesRecord(
  ctx: MutationCtx,
  access: PortalAccess,
  { entityId = "", entityType }: Doc<"notifications">
) {
  if (entityType === "query") {
    const id = ctx.db.normalizeId("queries", entityId);
    const query = id && (await ctx.db.get("queries", id));
    return Boolean(query && canSeeQueryRecord(access, query));
  }
  if (entityType === "jobCard") {
    const id = ctx.db.normalizeId("jobCards", entityId);
    const job = id && (await ctx.db.get("jobCards", id));
    const linked = job && job.queryId ? await ctx.db.get("queries", job.queryId) : null;
    return Boolean(job && canSeeJobCardRecord(access, job, linked));
  }
  // The other kinds are read by the approver or the person who asked, with a permission alone.
  return true;
}

async function noticeProblem(ctx: MutationCtx, notice: Doc<"notifications">) {
  const staff =
    notice.recipientStaffId && (await ctx.db.get("staffUsers", notice.recipientStaffId));
  if (!staff) {
    // Nobody has the role it was written to.
    return [];
  }
  const access = portalAccessForStaff(staff);
  const readers = isExternalTourManagerStaff(staff) ? [EXTERNAL_READER] : staff.roles;
  const notices = readers.map((reader) => `${notice.entityType} "${notice.title}" for ${reader}`);
  if (!recordHrefFor(notice, access)) {
    return notices
      .filter((said) => !CLOSED_TO.has(said))
      .map(
        (said) =>
          `${said} has no page they may open. Give it one in convex/crm/notificationPaths.ts, or add them to closedTo in test-helpers/notices.ts.`
      );
  }
  return (await seesRecord(ctx, access, notice))
    ? []
    : notices.map(
        (said) => `${said} opens a record they may not see. Send it to somebody who can.`
      );
}

export async function noticeProblems(ctx: MutationCtx) {
  const notices = await ctx.db.query("notifications").collect();
  return (await Promise.all(notices.map((notice) => noticeProblem(ctx, notice)))).flat();
}
