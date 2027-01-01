import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { assertAnyPermission, isAllowed } from "./actionGates";
import {
  canEditContractingRecord,
  canEditOperationsRecord,
  canSeeJobCardRecord,
  PERMISSIONS,
  type PortalAccess,
} from "./lib";
import { assertWholeJobCard } from "./tourManagerGroupScope";

/** Who may edit a Job Card and who may move it on. The save and the flag on the row both ask here. */
export const JOB_CARD_HOLDER_GATES = {
  edit: {
    holds: (access: PortalAccess, job: Doc<"jobCards">) =>
      canEditOperationsRecord(access, job) || canEditContractingRecord(access, job),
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
};

type HolderAction = keyof typeof JOB_CARD_HOLDER_GATES;
type LinkedQuery = Doc<"queries"> | null;

function assertHoldsJobCard(
  access: PortalAccess,
  action: HolderAction,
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
}

export async function assertMayActOnJobCard(
  ctx: MutationCtx | QueryCtx,
  access: PortalAccess,
  action: HolderAction,
  job: Doc<"jobCards">,
  linkedQuery: LinkedQuery
) {
  assertHoldsJobCard(access, action, job, linkedQuery);
  await assertWholeJobCard(ctx, access, job, linkedQuery);
}

/** The same rules as an answer. Lists ask for every row, so the group is looked up once, if at all. */
export async function jobCardHolderFlags(
  ctx: QueryCtx,
  access: PortalAccess,
  job: Doc<"jobCards">,
  linkedQuery: LinkedQuery
) {
  const [canEdit, canMoveOn] = await Promise.all([
    isAllowed(() => assertHoldsJobCard(access, "edit", job, linkedQuery)),
    isAllowed(() => assertHoldsJobCard(access, "moveOn", job, linkedQuery)),
  ]);
  const holdsWhole =
    (canEdit || canMoveOn) &&
    (await isAllowed(() => assertWholeJobCard(ctx, access, job, linkedQuery)));
  return { canEdit: canEdit && holdsWhole, canMoveOn: canMoveOn && holdsWhole };
}
