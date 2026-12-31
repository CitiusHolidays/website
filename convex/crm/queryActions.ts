import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAnyPermission, isAllowed } from "./actionGates";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import {
  canSeeQueryRecord,
  hasRole,
  isDirectorOrAdmin,
  PERMISSIONS,
  type PortalAccess,
} from "./lib";
import { assertConfirmedQueryIsTerminal } from "./queryStatusPolicy";

/** What staff may do with a Query. Each save in the query commands asks its gate here. */

function assertSeesQuery(access: PortalAccess, query: Doc<"queries">) {
  if (!canSeeQueryRecord(access, query)) {
    throw new ConvexError("FORBIDDEN");
  }
}

export function assertMayEditQuery(access: PortalAccess, query: Doc<"queries">) {
  assertAnyPermission(access, [PERMISSIONS.MANAGE_QUERIES]);
  assertSeesQuery(access, query);
}

export function assertMaySubmitQuery(access: PortalAccess, query: Doc<"queries">) {
  assertMayEditQuery(access, query);
  const outcome = finalOrderOutcome(query);
  if (outcome) {
    throw new ConvexError(
      `${query.queryCode} is already ${outcome === "Order Confirmed" ? "confirmed" : "lost"}, so it can't be submitted to Contracting.`
    );
  }
}

export function assertMayDecideQuery(access: PortalAccess, query: Doc<"queries">) {
  assertMayEditQuery(access, query);
  assertConfirmedQueryIsTerminal(query, { queryId: query._id });
}

export function assertMayProgressQuery(access: PortalAccess, query: Doc<"queries">) {
  assertAnyPermission(access, [PERMISSIONS.MANAGE_CONTRACTING]);
  assertSeesQuery(access, query);
  assertConfirmedQueryIsTerminal(query, { queryId: query._id });
}

export function isHeadAssignmentAccess(access: PortalAccess) {
  return (
    isDirectorOrAdmin(access) ||
    hasRole(access, "Contracting Head") ||
    hasRole(access, "Operations Head") ||
    hasRole(access, "Head of Ticketing")
  );
}

export function isSalesAssignmentAccess(access: PortalAccess) {
  return (
    hasRole(access, "Sales") || hasRole(access, "Sales Head") || hasRole(access, "Sales Cement")
  );
}

/** Heads set the team of any Query they see. Sales sets the first one. */
export function assertMayAssignQueryTeams(access: PortalAccess, query: Doc<"queries">) {
  assertSeesQuery(access, query);
  if (isHeadAssignmentAccess(access)) {
    return;
  }
  if (!isSalesAssignmentAccess(access)) {
    throw new ConvexError("FORBIDDEN");
  }
  assertAnyPermission(access, [PERMISSIONS.MANAGE_QUERIES]);
  if (query.contractingOwnerId || query.ticketingOwnerId || query.ticketingScope) {
    throw new ConvexError("Only heads can reassign query teams.");
  }
}

/** What still hangs on a Query, in the words of the refusal. */
async function linkedRecordTypes(ctx: MutationCtx | QueryCtx, queryId: Doc<"queries">["_id"]) {
  const [legacyProposals, proposalLinks, jobCards] = await Promise.all([
    ctx.db
      .query("proposals")
      .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
      .take(1),
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
      .take(1),
    ctx.db
      .query("jobCards")
      .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
      .take(1),
  ]);
  return [
    ...(legacyProposals.length + proposalLinks.length > 0 ? ["proposals"] : []),
    ...(jobCards.length > 0 ? ["job cards"] : []),
  ];
}

export async function assertMayDeleteQuery(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  query: Doc<"queries">
) {
  assertAnyPermission(access, [PERMISSIONS.MANAGE_QUERIES]);
  if (!isDirectorOrAdmin(access)) {
    throw new ConvexError("Only Admin or Directors can delete queries");
  }
  assertSeesQuery(access, query);
  const linked = await linkedRecordTypes(ctx, query._id);
  if (linked.length > 0) {
    throw new ConvexError(
      `Cannot delete ${query.queryCode} because it has linked ${linked.join(" and ")}. Delete or unlink those records first.`
    );
  }
}

export const queryActionFlagsValidator = v.object({
  canAssign: v.boolean(),
  canDecide: v.boolean(),
  canDelete: v.boolean(),
  canEdit: v.boolean(),
  canSubmit: v.boolean(),
  canUpdateStatus: v.boolean(),
});

export async function queryActionFlags(ctx: QueryCtx, access: PortalAccess, query: Doc<"queries">) {
  const [canAssign, canDecide, canDelete, canEdit, canSubmit, canUpdateStatus] = await Promise.all([
    isAllowed(() => assertMayAssignQueryTeams(access, query)),
    isAllowed(() => assertMayDecideQuery(access, query)),
    isAllowed(() => assertMayDeleteQuery(ctx, access, query)),
    isAllowed(() => assertMayEditQuery(access, query)),
    isAllowed(() => assertMaySubmitQuery(access, query)),
    isAllowed(() => assertMayProgressQuery(access, query)),
  ]);
  return { canAssign, canDecide, canDelete, canEdit, canSubmit, canUpdateStatus };
}
