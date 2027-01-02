import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import {
  canEditProposalRecord,
  canSeeDepartmentRecords,
  canSeeJobCardRecord,
  canSeeProposalRecord,
  canSeeQueryRecord,
  PERMISSIONS,
  type PortalAccess,
  publicQuery,
  requireAnyPermission,
  shouldApplyCementScope,
} from "./lib";
import { assertListSearchReady } from "./listSearch";
import {
  applyCrmCreatedAtIndexRange,
  applyCrmCursorFilters,
  boundedPaginationOptions,
  CRM_LIST_MAX_ROWS_READ,
  compactPageItems,
  mapInBoundedBatches,
} from "./paginationPolicy";
import { compareProposalAttachmentsDescending } from "./proposalAttachmentSummary";
import { publicProposalAttachment } from "./proposalAttachments";
import {
  PROPOSAL_LINKED_QUERY_SUMMARY_VERSION,
  queryVisibilityFromProposalLink,
} from "./proposalLinkProjection";
import { resolveProposalVisibility } from "./proposalVisibility";

type ProposalListLinkedQuery = Doc<"queries">;

export const publicFinalizedPdf = (proposal: Doc<"proposals">) =>
  proposal.finalizedPdfStorageId
    ? {
        fileName: proposal.finalizedPdfFileName ?? "proposal.pdf",
        uploadedAt: proposal.finalizedPdfUploadedAt
          ? new Date(proposal.finalizedPdfUploadedAt).toISOString()
          : null,
      }
    : null;

function proposalRevision(proposal: Doc<"proposals">) {
  return proposal.proposalRevision ?? 1;
}

async function proposalAttachments(ctx: QueryCtx, proposal: Doc<"proposals">) {
  const attachments = await ctx.db
    .query("proposalAttachments")
    .withIndex("by_proposalId", (query) => query.eq("proposalId", proposal._id))
    .collect();
  return attachments;
}

async function projectedProposalListRelations(ctx: QueryCtx, proposals: Doc<"proposals">[]) {
  const previewIdsByProposal = new Map(
    proposals.map((proposal) => [
      String(proposal._id),
      (proposal.linkedQuerySummaryVersion === PROPOSAL_LINKED_QUERY_SUMMARY_VERSION
        ? proposal.linkedQueryPreview
        : (proposal.linkedQueryPreview ?? proposal.linkedQueryProjection)
      )?.map((projection) => projection.queryId) ?? [],
    ])
  );
  const queryIds = Array.from(
    new Set(Array.from(previewIdsByProposal.values()).flat().map(String))
  ).flatMap((value) => {
    const queryId = ctx.db.normalizeId("queries", value);
    return queryId ? [queryId] : [];
  });
  const currentQueries = compactPageItems(
    await mapInBoundedBatches(queryIds, async (queryId) => await ctx.db.get("queries", queryId))
  );
  const queryById = new Map(currentQueries.map((query) => [String(query._id), query]));
  return new Map<string, ProposalListLinkedQuery[]>(
    proposals.map((proposal) => [
      String(proposal._id),
      (previewIdsByProposal.get(String(proposal._id)) ?? []).flatMap((queryId) => {
        const query = queryById.get(String(queryId));
        return query ? [query] : [];
      }),
    ])
  );
}

export function publicProposal(
  proposal: Doc<"proposals">,
  linkedQueries: Doc<"queries">[] = [],
  attachments: Doc<"proposalAttachments">[] = []
) {
  const primaryQuery =
    linkedQueries.find((linkedQuery) => linkedQuery._id === proposal.queryId) ??
    linkedQueries[0] ??
    null;
  const queryIds = linkedQueries.map((linkedQuery) => linkedQuery._id);
  const { sentToClientAt } = proposal;
  const sentToSalesAt =
    proposal.sentToSalesAt ??
    (proposal.status === "Sent" && !sentToClientAt ? proposal.sentAt : undefined);
  return {
    airfarePerPax: proposal.airfarePerPax ?? 0,
    attachmentCount: attachments.length,
    attachments: [...attachments]
      .sort(compareProposalAttachmentsDescending)
      .map(publicProposalAttachment),
    clientName: proposal.clientName,
    collaboratorStaffIds: proposal.collaboratorStaffIds ?? [],
    costPrice: proposal.costPrice ?? 0,
    createdAt: new Date(proposal.createdAt).toISOString(),
    finalizedPdf: publicFinalizedPdf(proposal),
    id: proposal._id,
    itinerarySummary: proposal.itinerarySummary ?? "",
    landCostPerPax: proposal.landCostPerPax ?? 0,
    lastEditedAt: proposal.lastEditedAt ? new Date(proposal.lastEditedAt).toISOString() : null,
    lastEditedByName: proposal.lastEditedByName ?? "",
    preparedBy: proposal.preparedBy,
    pricingEnteredAt: proposal.pricingEnteredAt
      ? new Date(proposal.pricingEnteredAt).toISOString()
      : null,
    proposalCode: proposal.proposalCode,
    proposalRevision: proposalRevision(proposal),
    queries: linkedQueries.map(publicQuery),
    query: primaryQuery ? publicQuery(primaryQuery) : null,
    queryId: primaryQuery?._id ?? null,
    queryIds,
    sellingPrice: proposal.sellingPrice ?? 0,
    sentAt: sentToClientAt ? new Date(sentToClientAt).toISOString() : null,
    sentToClientAt: sentToClientAt ? new Date(sentToClientAt).toISOString() : null,
    sentToSalesAt: sentToSalesAt ? new Date(sentToSalesAt).toISOString() : null,
    status: proposal.status,
    taxRate: proposal.taxRate ?? null,
    updatedAt: new Date(proposal.updatedAt).toISOString(),
    visaCostPerPax: proposal.visaCostPerPax ?? 0,
  };
}

export function projectProposalListRow(
  proposal: Doc<"proposals">,
  linkedQueries: ProposalListLinkedQuery[] = [],
  attachments: Doc<"proposalAttachments">[] = [],
  linkedQueryCount?: number
) {
  const detail = publicProposal(proposal, [], attachments);
  const attachmentPreview = proposal.attachmentPreview
    ? proposal.attachmentPreview.map((attachment) =>
        publicProposalAttachment({ ...attachment, _id: attachment.id })
      )
    : detail.attachments.slice(0, 3);
  const visibleLinkedQueryCount = linkedQueryCount ?? linkedQueries.length;
  const queryPreview = linkedQueries.slice(0, 3).map((linkedQuery) => ({
    clientName: linkedQuery.clientName,
    contractingOwnerId: linkedQuery.contractingOwnerId ?? "",
    id: linkedQuery._id,
    paxCount: linkedQuery.paxCount,
    queryCode: linkedQuery.queryCode,
  }));
  const primaryQuery =
    queryPreview.find((linkedQuery) => String(linkedQuery.id) === String(proposal.queryId)) ??
    queryPreview[0] ??
    null;
  return {
    airfarePerPax: detail.airfarePerPax,
    attachmentCount: proposal.attachmentCount ?? detail.attachmentCount,
    attachments: attachmentPreview,
    clientName: detail.clientName,
    costPrice: detail.costPrice,
    createdAt: detail.createdAt,
    finalizedPdf: detail.finalizedPdf,
    hasCollaborators: detail.collaboratorStaffIds.length > 0,
    id: detail.id,
    itinerarySummary: detail.itinerarySummary,
    landCostPerPax: detail.landCostPerPax,
    lastEditedAt: detail.lastEditedAt,
    lastEditedByName: detail.lastEditedByName,
    linkedQueryCount: visibleLinkedQueryCount,
    preparedBy: detail.preparedBy,
    previewQueryIds: queryPreview.map((linkedQuery) => linkedQuery.id),
    pricingEnteredAt: detail.pricingEnteredAt,
    proposalCode: detail.proposalCode,
    proposalRevision: detail.proposalRevision,
    query: primaryQuery,
    queryId: primaryQuery?.id ?? detail.queryId,
    queryPreview,
    sellingPrice: detail.sellingPrice,
    sentAt: detail.sentAt,
    sentToClientAt: detail.sentToClientAt,
    sentToSalesAt: detail.sentToSalesAt,
    status: detail.status,
    taxRate: detail.taxRate,
    updatedAt: detail.updatedAt,
    visaCostPerPax: detail.visaCostPerPax,
  };
}

const PROPOSAL_LINK_SCAN_LIMIT = CRM_LIST_MAX_ROWS_READ;

/** A Job Card opens from the proposal its Confirmed Offer names, so that proposal has to stay. */
export async function ordersUsingProposal(ctx: QueryCtx, proposalId: Id<"proposals">) {
  const [offers, jobCard] = await Promise.all([
    ctx.db
      .query("confirmedOffers")
      .withIndex("by_proposalId", (q) => q.eq("proposalId", proposalId))
      .collect(),
    ctx.db
      .query("jobCards")
      .withIndex("by_proposalId", (q) => q.eq("proposalId", proposalId))
      .first(),
  ]);
  const confirmed = await Promise.all(offers.map((offer) => ctx.db.get("queries", offer.queryId)));
  return {
    jobCode: jobCard?.jobCode,
    queryCodes: compactPageItems(confirmed).map((row) => row.queryCode),
  };
}

const JOB_CARDS_NAMED = 5;

/** The numbers of the Job Cards opened from this proposal, of those whose query or trip they see. */
async function jobCodesOf(ctx: QueryCtx, access: PortalAccess, proposalId: Id<"proposals">) {
  const jobs = await ctx.db
    .query("jobCards")
    .withIndex("by_proposalId", (q) => q.eq("proposalId", proposalId))
    .take(JOB_CARDS_NAMED);
  const codes = await Promise.all(
    jobs.map(async (job) => {
      const query = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
      const seen =
        canSeeJobCardRecord(access, job, query) || (query && canSeeQueryRecord(access, query));
      return seen ? job.jobCode : null;
    })
  );
  return compactPageItems(codes);
}

async function linkedQueriesWithLinks(ctx: QueryCtx, proposal: Doc<"proposals">) {
  const links = await ctx.db
    .query("proposalQueryLinks")
    .withIndex("by_proposalId", (query) => query.eq("proposalId", proposal._id))
    .take(PROPOSAL_LINK_SCAN_LIMIT);
  const linked = await mapInBoundedBatches(links, async (link) => ({
    link,
    query: await ctx.db.get("queries", link.queryId),
  }));
  const linkedQueries = compactPageItems(linked.map(({ query }) => query));
  if (proposal.queryId && !linkedQueries.some((query) => query._id === proposal.queryId)) {
    const primaryQuery = await ctx.db.get("queries", proposal.queryId);
    if (primaryQuery) {
      linkedQueries.push(primaryQuery);
    }
  }
  return { linked, linkedQueries };
}

const isSentForItsOnlyQuery = ({ linkedQueryCount, status }: Doc<"proposals">) =>
  status === "Sent" && linkedQueryCount === 1;

/** The linked Queries with their links. A Proposal sent for its only Query needs no link read. */
async function linkedQueriesOf(ctx: QueryCtx, proposal: Doc<"proposals">) {
  const only =
    isSentForItsOnlyQuery(proposal) && proposal.queryId
      ? await ctx.db.get("queries", proposal.queryId)
      : null;
  return only ? { linked: [], linkedQueries: [only] } : await linkedQueriesWithLinks(ctx, proposal);
}

/** How the orders of the linked Queries ended, of those this person sees. */
function decisionsOf(
  access: PortalAccess,
  proposal: Doc<"proposals">,
  linkedQueries: readonly Doc<"queries">[]
) {
  const outcomes = linkedQueries
    .filter((query) => canSeeQueryRecord(access, query))
    .map((query) => {
      const outcome = finalOrderOutcome(query);
      const chosen = query.acceptedProposalId;
      return outcome === "Order Confirmed" && chosen && chosen !== proposal._id
        ? "elsewhere"
        : outcome;
    });
  return {
    confirmed: outcomes.filter((outcome) => outcome === "Order Confirmed").length,
    elsewhere: outcomes.filter((outcome) => outcome === "elsewhere").length,
    lost: outcomes.filter((outcome) => outcome === "Order Lost").length,
    total: outcomes.length,
  };
}

/**
 * How its orders ended, and what this person may do with the Proposal as it stands now, by the rules the commands use: change
 * it, delete it, and the linked Queries it can still be sent to Sales for.
 */
async function proposalStanding(ctx: QueryCtx, access: PortalAccess, proposal: Doc<"proposals">) {
  const sendable = !(
    isSentForItsOnlyQuery(proposal) || ["Accepted", "Rejected"].includes(proposal.status)
  );
  const { linked, linkedQueries } = await linkedQueriesOf(ctx, proposal);
  const decisions = decisionsOf(access, proposal, linkedQueries);
  if (!canEditProposalRecord(access, proposal, linkedQueries)) {
    return { canDelete: false, canEdit: false, decisions, queriesToSend: [] };
  }
  const canEdit = access.permissions.includes(PERMISSIONS.MANAGE_PROPOSALS);
  const orders = canEdit ? await ordersUsingProposal(ctx, proposal._id) : null;
  return {
    canDelete: orders !== null && !orders.jobCode && orders.queryCodes.length === 0,
    canEdit,
    decisions,
    queriesToSend: sendable
      ? linked.flatMap(({ link, query }) =>
          query &&
          link.handedOffRevision !== proposalRevision(proposal) &&
          canSeeQueryRecord(access, query) &&
          !finalOrderOutcome(query)
            ? [{ id: query._id, queryCode: query.queryCode }]
            : []
        )
      : [],
  };
}

/** Read by Query, so the page's Proposal list does not decide which sent Proposals it offers. */
export async function handleProposalsSentForQuery(ctx: QueryCtx, args: { queryId: string }) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.VIEW_PROPOSALS,
    PERMISSIONS.MANAGE_JOB_CARDS,
  ]);
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  const linkedQuery = queryId ? await ctx.db.get("queries", queryId) : null;
  if (!(linkedQuery && canSeeQueryRecord(access, linkedQuery))) {
    return [];
  }
  const links = await ctx.db
    .query("proposalQueryLinks")
    .withIndex("by_queryId", (query) => query.eq("queryId", linkedQuery._id))
    .order("desc")
    .take(PROPOSAL_LINK_SCAN_LIMIT);
  const sent = await mapInBoundedBatches(links, async (link) => {
    const proposal = await ctx.db.get("proposals", link.proposalId);
    return proposal?.status === "Sent" &&
      link.handedOffRevision === proposalRevision(proposal) &&
      canSeeProposalRecord(access, proposal, linkedQuery)
      ? proposal
      : null;
  });
  return compactPageItems(sent).map((proposal) => ({
    airfarePerPax: proposal.airfarePerPax ?? 0,
    id: proposal._id,
    landCostPerPax: proposal.landCostPerPax ?? 0,
    proposalCode: proposal.proposalCode,
    proposalRevision: proposalRevision(proposal),
    sellingPrice: proposal.sellingPrice ?? 0,
    visaCostPerPax: proposal.visaCostPerPax ?? 0,
  }));
}

function proposalListSource(
  ctx: QueryCtx,
  args: { createdAtFrom?: number; createdAtTo?: number; status?: string },
  search: string
) {
  const proposals = ctx.db.query("proposals");
  if (search) {
    return proposals.withSearchIndex("search_list", (query) =>
      query.search("listSearchText", search)
    );
  }
  return args.status
    ? proposals
        .withIndex("by_status_and_createdAt", (query) =>
          applyCrmCreatedAtIndexRange(
            // SAFETY: a status no proposal has finds no row, as it did when the rows were filtered.
            query.eq("status", args.status as Doc<"proposals">["status"]),
            args
          )
        )
        .order("desc")
    : proposals
        .withIndex("by_createdAt", (query) => applyCrmCreatedAtIndexRange(query, args))
        .order("desc");
}

export async function handleProposalListPage(
  ctx: QueryCtx,
  args: {
    createdAtFrom?: number;
    createdAtTo?: number;
    paginationOpts: { cursor: string | null; numItems: number };
    search?: string;
    status?: string;
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.VIEW_PROPOSALS,
    PERMISSIONS.MANAGE_JOB_CARDS,
  ]);
  const search = args.search?.trim() ?? "";
  await assertListSearchReady(ctx, "proposals", search);
  const source = proposalListSource(ctx, args, search);
  const page = await applyCrmCursorFilters(source, {
    createdAtFrom: search ? args.createdAtFrom : undefined,
    createdAtTo: search ? args.createdAtTo : undefined,
    equals: { status: args.status },
  }).paginate(boundedPaginationOptions(args.paginationOpts));
  const relationsByProposal = await projectedProposalListRelations(ctx, page.page);
  const hydrated = await mapInBoundedBatches(page.page, async (proposal) => {
    const linkedQueries = relationsByProposal.get(String(proposal._id)) ?? [];
    const visibility = await resolveProposalVisibility(ctx, access, proposal);
    if (!visibility.visible) {
      return null;
    }
    const visiblePreview = linkedQueries.filter((linkedQuery) =>
      canSeeQueryRecord(access, linkedQuery)
    );
    if (
      visibility.visibleQuery &&
      !visiblePreview.some(
        (linkedQuery) => String(linkedQuery._id) === String(visibility.visibleQuery?._id)
      )
    ) {
      visiblePreview.push(visibility.visibleQuery);
    }
    const canSeeEveryLinkedQuery =
      !shouldApplyCementScope(access) &&
      canSeeDepartmentRecords(access, [
        "Sales Head",
        "Contracting Head",
        "Operations Head",
        "Head of Ticketing",
        "Accounts Head",
      ]);
    return {
      ...projectProposalListRow(
        proposal,
        visiblePreview,
        [],
        canSeeEveryLinkedQuery ? proposal.linkedQueryCount : undefined
      ),
      jobCodes: await jobCodesOf(ctx, access, proposal._id),
      ...(await proposalStanding(ctx, access, proposal)),
    };
  });
  return { ...page, page: compactPageItems(hydrated) };
}

export async function handleProposalGetDetail(ctx: QueryCtx, args: { proposalId: string }) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.VIEW_PROPOSALS,
    PERMISSIONS.MANAGE_JOB_CARDS,
  ]);
  const proposalId = ctx.db.normalizeId("proposals", args.proposalId);
  const proposal = proposalId ? await ctx.db.get("proposals", proposalId) : null;
  if (!proposal) {
    return null;
  }
  const visibility = await resolveProposalVisibility(ctx, access, proposal);
  if (!visibility.visible) {
    return null;
  }
  return {
    ...publicProposal(proposal, [], await proposalAttachments(ctx, proposal)),
    ...(await proposalStanding(ctx, access, proposal)),
  };
}

export async function handleProposalLinkedQueriesPage(
  ctx: QueryCtx,
  args: {
    paginationOpts: { cursor: string | null; numItems: number };
    proposalId: string;
  }
) {
  const access = await requireAnyPermission(ctx, [
    PERMISSIONS.VIEW_PROPOSALS,
    PERMISSIONS.MANAGE_JOB_CARDS,
  ]);
  const proposalId = ctx.db.normalizeId("proposals", args.proposalId);
  const proposal = proposalId ? await ctx.db.get("proposals", proposalId) : null;
  if (!proposal) {
    return { continueCursor: "", isDone: true, page: [] };
  }
  const visibility = await resolveProposalVisibility(ctx, access, proposal);
  if (!visibility.visible) {
    return { continueCursor: "", isDone: true, page: [] };
  }
  const page = await ctx.db
    .query("proposalQueryLinks")
    .withIndex("by_proposalId", (query) => query.eq("proposalId", proposal._id))
    .paginate(boundedPaginationOptions(args.paginationOpts));
  const visibleLinks = page.page.filter((link) =>
    canSeeQueryRecord(access, queryVisibilityFromProposalLink(link))
  );
  const queries = compactPageItems(
    await mapInBoundedBatches(
      visibleLinks,
      async (link) => await ctx.db.get("queries", link.queryId)
    )
  ).filter((linkedQuery) => canSeeQueryRecord(access, linkedQuery));
  return { ...page, page: queries.map(publicQuery) };
}
