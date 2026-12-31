import { ConvexError, v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAnyPermission, isAllowed } from "./actionGates";
import {
  canEditContractingRecord,
  canEditOperationsRecord,
  canSeeJobCardRecord,
  isAdminDirectorOrRole,
  PERMISSIONS,
  type PortalAccess,
} from "./lib";
import { assertJobCardHasNoLinkMoney } from "./paymentLinkGuards";
import { assertWholeJobCard } from "./tourManagerGroupScope";

/** What staff may do with a Job Card. Each save in the Job Card commands asks its gate here. */

const holdsJobCard = (access: PortalAccess, job: Doc<"jobCards">) =>
  canEditOperationsRecord(access, job) || canEditContractingRecord(access, job);

/** The saves of who holds the Job Card: any of the permissions, then the right share of it. */
export const JOB_CARD_HOLDER_GATES = {
  edit: {
    holds: holdsJobCard,
    permissions: [PERMISSIONS.MANAGE_JOB_CARDS, PERMISSIONS.MANAGE_OPERATIONS],
    refusal: "Only assigned SPOCs, collaborators, and heads can edit this Job Card",
  },
  moveOn: {
    holds: canEditOperationsRecord,
    permissions: [
      PERMISSIONS.MANAGE_JOB_CARDS,
      PERMISSIONS.MANAGE_OPERATIONS,
      PERMISSIONS.MANAGE_FINANCE,
    ],
    refusal: "Only assigned Operations SPOC, collaborators, and heads can update status",
  },
  share: {
    holds: holdsJobCard,
    permissions: [
      PERMISSIONS.MANAGE_JOB_CARDS,
      PERMISSIONS.MANAGE_OPERATIONS,
      PERMISSIONS.MANAGE_CONTRACTING,
    ],
    refusal: "Only assigned SPOCs and heads can add collaborators",
  },
  travelBatch: {
    holds: holdsJobCard,
    permissions: [PERMISSIONS.MANAGE_JOB_CARDS, PERMISSIONS.MANAGE_OPERATIONS],
    refusal: "Only assigned SPOCs, collaborators, and heads can create Travel Batches",
  },
  unshare: {
    holds: holdsJobCard,
    permissions: [
      PERMISSIONS.MANAGE_JOB_CARDS,
      PERMISSIONS.MANAGE_OPERATIONS,
      PERMISSIONS.MANAGE_CONTRACTING,
    ],
    refusal: "Only assigned SPOCs and heads can remove collaborators",
  },
};

/** The heads who choose each owner, beside Admin and Directors. */
export const JOB_CARD_ASSIGNERS = {
  contracting: ["Contracting Head", "Operations Head"],
  operations: ["Operations Head"],
  ticketing: ["Head of Ticketing"],
};

type LinkedQuery = Doc<"queries"> | null;

export async function assertMayActOnJobCard(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  action: keyof typeof JOB_CARD_HOLDER_GATES,
  job: Doc<"jobCards">,
  linkedQuery: LinkedQuery
) {
  const { holds, permissions, refusal } = JOB_CARD_HOLDER_GATES[action];
  assertAnyPermission(access, permissions);
  if (!canSeeJobCardRecord(access, job, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!holds(access, job)) {
    throw new ConvexError(refusal);
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
}

export async function assertMayAssignJobCard(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  team: keyof typeof JOB_CARD_ASSIGNERS,
  job: Doc<"jobCards">,
  linkedQuery: LinkedQuery
) {
  if (!isAdminDirectorOrRole(access, JOB_CARD_ASSIGNERS[team])) {
    throw new ConvexError("FORBIDDEN");
  }
  await assertWholeJobCard(ctx, access, job, linkedQuery);
}

export async function assertMayDeleteJobCard(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery: LinkedQuery
) {
  assertAnyPermission(access, [PERMISSIONS.MANAGE_JOB_CARDS]);
  await assertWholeJobCard(ctx, access, job, linkedQuery);
  await assertJobCardHasNoLinkMoney(ctx, job._id);
}

export const jobCardActionFlagsValidator = v.object({
  canAssignContracting: v.boolean(),
  canAssignOperations: v.boolean(),
  canAssignTicketing: v.boolean(),
  canDelete: v.boolean(),
  canEdit: v.boolean(),
  canMoveOn: v.boolean(),
  canShare: v.boolean(),
  canTravelBatch: v.boolean(),
  canUnshare: v.boolean(),
});

export async function jobCardActionFlags(
  ctx: QueryCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery: LinkedQuery
) {
  const may = (action: keyof typeof JOB_CARD_HOLDER_GATES) =>
    isAllowed(() => assertMayActOnJobCard(ctx, access, action, job, linkedQuery));
  const mayAssign = (team: keyof typeof JOB_CARD_ASSIGNERS) =>
    isAllowed(() => assertMayAssignJobCard(ctx, access, team, job, linkedQuery));
  const [
    canAssignContracting,
    canAssignOperations,
    canAssignTicketing,
    canDelete,
    canEdit,
    canMoveOn,
    canShare,
    canTravelBatch,
    canUnshare,
  ] = await Promise.all([
    mayAssign("contracting"),
    mayAssign("operations"),
    mayAssign("ticketing"),
    isAllowed(() => assertMayDeleteJobCard(ctx, access, job, linkedQuery)),
    may("edit"),
    may("moveOn"),
    may("share"),
    may("travelBatch"),
    may("unshare"),
  ]);
  return {
    canAssignContracting,
    canAssignOperations,
    canAssignTicketing,
    canDelete,
    canEdit,
    canMoveOn,
    canShare,
    canTravelBatch,
    canUnshare,
  };
}
