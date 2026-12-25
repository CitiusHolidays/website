import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  CEMENT_QUERY_TYPES,
  canSeeProposalRecord,
  canSeeQueryRecord,
  hasRole,
  isCementQueryType,
  type PortalAccess,
  shouldApplyCementScope,
} from "./lib";

type ProposalLink = Doc<"proposalQueryLinks">;
type ProposalVisibility = Pick<
  Doc<"proposals">,
  "_id" | "collaboratorStaffIds" | "createdBy" | "preparedBy" | "queryId"
> & {
  linkedQueryPreview?: Doc<"proposals">["linkedQueryPreview"];
};

function normalizeOwnerName(value?: string | null) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

async function firstVisibleLink(
  ctx: QueryCtx,
  access: PortalAccess,
  proposal: ProposalVisibility,
  candidates: Array<ProposalLink | null>
) {
  const currentQueries = await Promise.all(
    candidates.flatMap((candidate) => (candidate ? [ctx.db.get("queries", candidate.queryId)] : []))
  );
  return currentQueries.find(
    (query) =>
      query && canSeeQueryRecord(access, query) && canSeeProposalRecord(access, proposal, query)
  );
}

type ProposalId = Id<"proposals">;
type CementQueryType = (typeof CEMENT_QUERY_TYPES)[number];

/**
 * Whether a proposal has a linked query of this person, one index each. Callers name a lookup as a
 * property, so one that does not exist cannot compile.
 */
const linkedQuery = {
  contractingOwnerId: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_contractingOwnerId", (range) =>
        range.eq("proposalId", proposalId).eq("contractingOwnerId", value)
      )
      .first(),
  contractingOwnerName: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_contractingOwnerName", (range) =>
        range.eq("proposalId", proposalId).eq("contractingOwnerNameNormalized", value)
      )
      .first(),
  contractingStatus: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_contractingStatus", (range) =>
        range.eq("proposalId", proposalId).eq("contractingStatus", value)
      )
      .first(),
  createdBy: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_queryCreatedBy", (range) =>
        range.eq("proposalId", proposalId).eq("queryCreatedBy", value)
      )
      .first(),
  salesOwnerId: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_salesOwnerId", (range) =>
        range.eq("proposalId", proposalId).eq("salesOwnerId", value)
      )
      .first(),
  salesOwnerName: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_salesOwnerName", (range) =>
        range.eq("proposalId", proposalId).eq("salesOwnerNameNormalized", value)
      )
      .first(),
  salesStatus: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_salesStatus", (range) =>
        range.eq("proposalId", proposalId).eq("salesStatus", value)
      )
      .first(),
  ticketingOwnerId: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_ticketingOwnerId", (range) =>
        range.eq("proposalId", proposalId).eq("ticketingOwnerId", value)
      )
      .first(),
  ticketingOwnerName: (ctx: QueryCtx, proposalId: ProposalId, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposalId_and_ticketingOwnerName", (range) =>
        range.eq("proposalId", proposalId).eq("ticketingOwnerNameNormalized", value)
      )
      .first(),
};

/** The same for one Cement query type: a proposal can also be linked to queries of other types. */
const linkedCementQuery = {
  contractingOwnerId: (
    ctx: QueryCtx,
    proposalId: ProposalId,
    queryType: CementQueryType,
    value: string
  ) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_contractingOwnerId", (range) =>
        range
          .eq("proposalId", proposalId)
          .eq("queryType", queryType)
          .eq("contractingOwnerId", value)
      )
      .first(),
  contractingOwnerName: (
    ctx: QueryCtx,
    proposalId: ProposalId,
    queryType: CementQueryType,
    value: string
  ) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_contractingOwnerName", (range) =>
        range
          .eq("proposalId", proposalId)
          .eq("queryType", queryType)
          .eq("contractingOwnerNameNormalized", value)
      )
      .first(),
  createdBy: (ctx: QueryCtx, proposalId: ProposalId, queryType: CementQueryType, value: string) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_createdBy", (range) =>
        range.eq("proposalId", proposalId).eq("queryType", queryType).eq("queryCreatedBy", value)
      )
      .first(),
  salesOwnerId: (
    ctx: QueryCtx,
    proposalId: ProposalId,
    queryType: CementQueryType,
    value: string
  ) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_salesOwnerId", (range) =>
        range.eq("proposalId", proposalId).eq("queryType", queryType).eq("salesOwnerId", value)
      )
      .first(),
  salesOwnerName: (
    ctx: QueryCtx,
    proposalId: ProposalId,
    queryType: CementQueryType,
    value: string
  ) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_salesOwnerName", (range) =>
        range
          .eq("proposalId", proposalId)
          .eq("queryType", queryType)
          .eq("salesOwnerNameNormalized", value)
      )
      .first(),
  ticketingOwnerId: (
    ctx: QueryCtx,
    proposalId: ProposalId,
    queryType: CementQueryType,
    value: string
  ) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_ticketingOwnerId", (range) =>
        range.eq("proposalId", proposalId).eq("queryType", queryType).eq("ticketingOwnerId", value)
      )
      .first(),
  ticketingOwnerName: (
    ctx: QueryCtx,
    proposalId: ProposalId,
    queryType: CementQueryType,
    value: string
  ) =>
    ctx.db
      .query("proposalQueryLinks")
      .withIndex("by_proposal_type_ticketingOwnerName", (range) =>
        range
          .eq("proposalId", proposalId)
          .eq("queryType", queryType)
          .eq("ticketingOwnerNameNormalized", value)
      )
      .first(),
};

function isLink(candidate: ProposalLink | null): candidate is ProposalLink {
  return candidate !== null;
}

async function regularVisibilityCandidates(
  ctx: QueryCtx,
  access: PortalAccess,
  proposalId: ProposalId
) {
  const authUserId = access.authUserId ?? "";
  const staffId = access.staffId ? String(access.staffId) : "";
  const ownerName = normalizeOwnerName(access.name);
  const seesConfirmed = hasRole(access, "Accounts") || hasRole(access, "Accounts Head");
  const candidates = await Promise.all([
    authUserId ? linkedQuery.createdBy(ctx, proposalId, authUserId) : null,
    authUserId ? linkedQuery.salesOwnerId(ctx, proposalId, authUserId) : null,
    staffId ? linkedQuery.contractingOwnerId(ctx, proposalId, staffId) : null,
    staffId ? linkedQuery.ticketingOwnerId(ctx, proposalId, staffId) : null,
    ownerName ? linkedQuery.salesOwnerName(ctx, proposalId, ownerName) : null,
    ownerName ? linkedQuery.contractingOwnerName(ctx, proposalId, ownerName) : null,
    ownerName ? linkedQuery.ticketingOwnerName(ctx, proposalId, ownerName) : null,
    seesConfirmed ? linkedQuery.salesStatus(ctx, proposalId, "Order Confirmed") : null,
    seesConfirmed ? linkedQuery.contractingStatus(ctx, proposalId, "Order Confirmed") : null,
  ]);
  return candidates.filter(isLink);
}

/** Director Cement is not here: a director sees every proposal without this scope. */
async function cementVisibilityCandidates(
  ctx: QueryCtx,
  access: PortalAccess,
  proposalId: ProposalId
) {
  const authUserId = access.authUserId ?? "";
  const staffId = access.staffId ? String(access.staffId) : "";
  const ownerName = normalizeOwnerName(access.name);
  const candidates = await Promise.all(
    CEMENT_QUERY_TYPES.flatMap((queryType) => [
      authUserId ? linkedCementQuery.createdBy(ctx, proposalId, queryType, authUserId) : null,
      authUserId ? linkedCementQuery.salesOwnerId(ctx, proposalId, queryType, authUserId) : null,
      staffId ? linkedCementQuery.contractingOwnerId(ctx, proposalId, queryType, staffId) : null,
      staffId ? linkedCementQuery.ticketingOwnerId(ctx, proposalId, queryType, staffId) : null,
      ownerName ? linkedCementQuery.salesOwnerName(ctx, proposalId, queryType, ownerName) : null,
      ownerName
        ? linkedCementQuery.contractingOwnerName(ctx, proposalId, queryType, ownerName)
        : null,
      ownerName
        ? linkedCementQuery.ticketingOwnerName(ctx, proposalId, queryType, ownerName)
        : null,
    ])
  );
  return candidates.filter(isLink);
}

export async function resolveProposalVisibility(
  ctx: QueryCtx,
  access: PortalAccess,
  proposal: ProposalVisibility
) {
  const previewQueries = await Promise.all(
    (proposal.linkedQueryPreview ?? []).map((projection) =>
      ctx.db.get("queries", projection.queryId)
    )
  );
  const previewQuery = previewQueries.find(
    (query) =>
      query && canSeeProposalRecord(access, proposal, query) && canSeeQueryRecord(access, query)
  );
  if (previewQuery) {
    return { visible: true, visibleQuery: previewQuery };
  }
  if (!shouldApplyCementScope(access) && canSeeProposalRecord(access, proposal, null)) {
    return { visible: true, visibleQuery: null };
  }
  const candidates = shouldApplyCementScope(access)
    ? await cementVisibilityCandidates(ctx, access, proposal._id)
    : await regularVisibilityCandidates(ctx, access, proposal._id);
  const visibleQuery = await firstVisibleLink(ctx, access, proposal, candidates);
  if (!visibleQuery) {
    return { visible: false, visibleQuery: null };
  }
  return {
    visible: !shouldApplyCementScope(access) || isCementQueryType(visibleQuery.queryType),
    visibleQuery,
  };
}
