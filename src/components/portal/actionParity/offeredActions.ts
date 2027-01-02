import { api } from "@convex/_generated/api";
import type { MutationCtx } from "@convex/_generated/server";
import { getPortalAccess } from "@convex/crm/lib/staffAccess";
import { queryTeamChoices } from "@/lib/portal/permissions";
import { jobCardRecordActions } from "../jobCard/jobCardRecordActions";
import { approvalActions } from "../record/approval/approvalRecordModel";
import { invoiceActions } from "../record/invoice/invoiceRecordModel";
import { leaveActions } from "../record/leave/leaveRecordModel";
import { queryActions } from "../record/query/queryRecordModel";
import type { RecordWorkspace } from "../record/recordTypes";
import type { useRowDecisions } from "../workspace/useRowDecisions";
import type { RecordKind } from "./world.fixture";

/**
 * What the screens offer on a record, asked of the screens' own code: the row is read as the page
 * reads it, and the record's own model says which actions it gets.
 */
type Access = Awaited<ReturnType<typeof getPortalAccess>>;

interface Shown {
  main: { id: string } | null | undefined;
  menu: readonly { id: string }[];
}

const done = () => Promise.resolve();
const saving: Record<string, string> = {};
const idle: ReturnType<typeof useRowDecisions> = {
  decide: done,
  hold: done,
  savingAction: (rowId) => saving[String(rowId)],
};
const pageCommands = { askToClose: () => undefined, copyCode: done, move: done, remove: done };

function workspaceFor(access: Access): RecordWorkspace {
  const part: Partial<RecordWorkspace> = {
    access,
    canFetch: true,
    has: (permission: string) => access.permissions.includes(permission),
  };
  // SAFETY: the models choose the actions by `access` and `has`. They name the commands only inside
  // the actions, which are listed here and never run.
  return part as RecordWorkspace;
}

/** Reads the row as the page does and asks its model. Null when the person does not get the row. */
const SCREENS = {
  approval: async (ctx, approvalId, access) => {
    const row = await ctx.runQuery(api.crm.approvals.getListRow, { approvalId });
    return row && { row, shown: approvalActions(row, workspaceFor(access), idle) };
  },
  invoice: async (ctx, invoiceId, access) => {
    const row = await ctx.runQuery(api.crm.finance.getInvoiceListRow, { invoiceId });
    return row && { row, shown: invoiceActions(row, workspaceFor(access)) };
  },
  jobCard: async (ctx, jobCardId, access) => {
    const { jobCard } = await ctx.runQuery(api.crm.jobCards.getCommandCenter, { jobCardId });
    const { main, menu } = jobCardRecordActions(
      { access, formLinks: {}, job: jobCard, openForm: () => undefined },
      pageCommands
    );
    return { row: jobCard, shown: { main, menu } };
  },
  leave: async (ctx, leaveId, access) => {
    const row = await ctx.runQuery(api.crm.leave.getListRow, { leaveId });
    return row && { row, shown: leaveActions(row, workspaceFor(access), idle) };
  },
  query: async (ctx, queryId, access) => {
    const row = await ctx.runQuery(api.crm.queries.getDetail, { queryId });
    return row && { row, shown: queryActions(row, workspaceFor(access)) };
  },
} satisfies Record<
  RecordKind,
  (ctx: MutationCtx, id: string, access: Access) => Promise<{ row: object; shown: Shown } | null>
>;

/** The stages of a leave approval are one save: the server knows whose turn it is. */
const APPROVAL_STAGES = new Set(["final", "head", "hr"]);
const savedAs = (id: string) => (APPROVAL_STAGES.has(id) ? "approve" : id);

/** Assign teams is one button with a choice per team, and each choice is a save of its own here. */
function choicesOf(id: string, kind: RecordKind, access: Access) {
  if (!(kind === "query" && id === "assign")) {
    return [savedAs(id)];
  }
  const { contracting, ticketing } = queryTeamChoices(access);
  return [contracting && "assign-contracting", ticketing && "assign-ticketing"].filter(
    (choice) => choice !== false
  );
}

export async function offeredActions(ctx: MutationCtx, kind: RecordKind, id: string) {
  const access = await getPortalAccess(ctx);
  const screen = await SCREENS[kind](ctx, id, access);
  if (!screen) {
    return null;
  }
  const { main, menu } = screen.shown;
  return {
    /** The flags of the row that are on, by name. */
    allowed: new Set(
      Object.entries(screen.row).flatMap(([field, value]) => (value === true ? [field] : []))
    ),
    ids: [main, ...menu].flatMap((action) => (action ? choicesOf(action.id, kind, access) : [])),
  };
}
