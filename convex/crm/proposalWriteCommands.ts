import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { RuntimeObject } from "../lib/runtimeValues";
import { finalOrderOutcome } from "./contractingPipelinePolicy";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import {
  canEditProposalRecord,
  canSeeProposalRecord,
  canSeeQueryRecord,
  createActivity,
  editorPatch,
  nextCode,
  PERMISSIONS,
  type PortalAccess,
  requestedProposalQueryIds,
  requireStaff,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { buildProposalListSearchText, markListSearchDirty } from "./listSearch";
import { PROPOSAL_ATTACHMENT_SUMMARY_VERSION } from "./proposalAttachmentSummary";
import { notifySalesOfNewPrice } from "./proposalHandoffCommands";
import {
  proposalLinkedQuerySummary,
  refreshProposalLinkProjections,
} from "./proposalLinkProjection";
import {
  linkedQueriesForProposal,
  mergeProposalLinkedQueriesForUpdate,
  resolveLinkedQueries,
  syncProposalQueryLinks,
} from "./proposalRelations";
import { enqueueQueryCommercialProjections } from "./queryCommercialProjection";
import { stageChangeStamps } from "./queryStatusPolicy";
import { assertStillAsSeen, type SeenValues, seenMoney, seenNumber, seenText } from "./seenValues";

interface CreateProposalArgs {
  airfarePerPax?: number;
  clientName?: string;
  itinerarySummary?: string;
  landCostPerPax?: number;
  queryId?: string;
  queryIds?: string[];
  sellingPrice?: number;
  taxRate?: number;
  visaCostPerPax?: number;
}

interface UpdateProposalArgs extends Omit<CreateProposalArgs, "taxRate"> {
  proposalId: string;
  seen?: SeenValues;
  taxRate?: number | null;
}

function seenProposalFields(
  access: PortalAccess,
  proposal: Doc<"proposals">,
  linkedQueries: Doc<"queries">[]
) {
  // The form shows only the linked Queries this person may see; saving keeps the others.
  const shownQueries = linkedQueries.filter((query) => canSeeQueryRecord(access, query));
  return {
    airfarePerPax: seenMoney("Airfare/Pax", proposal.airfarePerPax),
    clientName: seenText("Client Name", proposal.clientName),
    itinerarySummary: seenText("Itinerary Summary", proposal.itinerarySummary),
    landCostPerPax: seenMoney("Land Cost/Pax", proposal.landCostPerPax),
    queryIds: {
      label: "Linked Queries",
      value: shownQueries.map((query) => String(query._id)),
      words: shownQueries.map((query) => query.queryCode).join(", "),
    },
    sellingPrice: seenMoney("Selling Price per Person", proposal.sellingPrice),
    taxRate: seenNumber("Tax (%)", proposal.taxRate),
    visaCostPerPax: seenMoney("Visa Cost/Pax", proposal.visaCostPerPax),
  };
}

function computeProposalCostPrice(
  landCostPerPax: number,
  airfarePerPax: number,
  visaCostPerPax = 0
) {
  return Math.max(landCostPerPax, 0) + Math.max(airfarePerPax, 0) + Math.max(visaCostPerPax, 0);
}

/** A query that is still in Query Received moves on unless an order is already decided. */
function movesToProposalInProgress(linkedQuery: Doc<"queries">) {
  return linkedQuery.contractingStatus === "Query Received" && !finalOrderOutcome(linkedQuery);
}

function normalizeTaxRate(value: number) {
  if (!Number.isFinite(value) || value < 0) {
    throw new ConvexError("Tax rate must be a non-negative number");
  }
  return value;
}

const COST_PARTS = ["landCostPerPax", "airfarePerPax", "visaCostPerPax"] as const;

function linksSameQueries(current: Doc<"queries">[], next: Doc<"queries">[]) {
  const currentIds = new Set(current.map((query) => String(query._id)));
  return (
    currentIds.size === next.length && next.every((query) => currentIds.has(String(query._id)))
  );
}

/** The cost is added up again only when a part changed: an older proposal can have a cost and no parts. */
function changedProposalCost(proposal: Doc<"proposals">, args: UpdateProposalArgs) {
  const parts: Pick<Partial<Doc<"proposals">>, (typeof COST_PARTS)[number]> = {};
  for (const part of COST_PARTS) {
    if (args[part] !== undefined && args[part] !== (proposal[part] ?? 0)) {
      parts[part] = args[part];
    }
  }
  if (Object.keys(parts).length === 0) {
    return parts;
  }
  const next = { ...proposal, ...parts };
  return {
    ...parts,
    costPrice: computeProposalCostPrice(
      next.landCostPerPax ?? 0,
      next.airfarePerPax ?? 0,
      next.visaCostPerPax ?? 0
    ),
    pricingEnteredAt: Date.now(),
  };
}

/**
 * What a save really changes. Forms send fields nobody touched, and a cost part an older proposal
 * does not have as 0, so each one is compared with the stored value.
 */
function changedProposalFields(
  proposal: Doc<"proposals">,
  args: UpdateProposalArgs,
  linkedClientName: string | undefined
) {
  const changes: Partial<Doc<"proposals">> = {};
  const clientName = args.clientName?.trim() ?? linkedClientName;
  if (clientName !== undefined && clientName !== proposal.clientName.trim()) {
    changes.clientName = clientName;
  }
  const itinerarySummary = args.itinerarySummary?.trim();
  if (
    itinerarySummary !== undefined &&
    itinerarySummary !== (proposal.itinerarySummary?.trim() ?? "")
  ) {
    changes.itinerarySummary = itinerarySummary;
  }
  if (args.taxRate !== undefined) {
    const taxRate = args.taxRate === null ? undefined : normalizeTaxRate(args.taxRate);
    if (taxRate !== proposal.taxRate) {
      changes.taxRate = taxRate;
    }
  }
  if (args.sellingPrice !== undefined) {
    const sellingPrice = Math.max(args.sellingPrice, 0);
    if (sellingPrice !== (proposal.sellingPrice ?? 0)) {
      changes.sellingPrice = sellingPrice;
      changes.pricingEnteredAt = Date.now();
    }
  }
  return { ...changes, ...changedProposalCost(proposal, args) };
}

export async function handleCreateProposal(ctx: MutationCtx, args: CreateProposalArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_PROPOSALS);
  const linkedQueries = await resolveLinkedQueries(
    ctx,
    access,
    requestedProposalQueryIds(args) ?? []
  );
  const primaryQuery = linkedQueries[0] ?? null;
  if (linkedQueries.length > 0 && !canEditProposalRecord(access, {}, linkedQueries)) {
    throw new ConvexError(
      "Only assigned Contracting or Ticketing SPOC, collaborators, and heads can create proposals"
    );
  }

  const now = Date.now();
  const landCostPerPax = args.landCostPerPax ?? 0;
  const airfarePerPax = args.airfarePerPax ?? 0;
  const visaCostPerPax = args.visaCostPerPax ?? 0;
  const costPrice = computeProposalCostPrice(landCostPerPax, airfarePerPax, visaCostPerPax);
  const hasPricing =
    args.sellingPrice !== undefined ||
    landCostPerPax > 0 ||
    airfarePerPax > 0 ||
    visaCostPerPax > 0;
  const proposalCode = await nextCode(ctx, "proposals", "P");
  const clientName = primaryQuery?.clientName || args.clientName?.trim() || "Unlinked client";
  const id = await insertWithE2eOwnership(ctx, "proposals", {
    airfarePerPax,
    attachmentCount: 0,
    attachmentPreview: [],
    attachmentSummaryGeneration: 0,
    attachmentSummaryState: "ready",
    attachmentSummaryVersion: PROPOSAL_ATTACHMENT_SUMMARY_VERSION,
    clientName,
    collaboratorStaffIds: [],
    costPrice,
    itinerarySummary: args.itinerarySummary?.trim() || "",
    landCostPerPax,
    ...proposalLinkedQuerySummary(linkedQueries),
    listSearchText: buildProposalListSearchText({
      clientName,
      preparedBy: access.name,
      proposalCode,
    }),
    preparedBy: access.name,
    pricingEnteredAt: hasPricing ? now : undefined,
    proposalCode,
    proposalRevision: 1,
    queryId: primaryQuery?._id,
    sellingPrice: Math.max(args.sellingPrice ?? 0, 0),
    status: "Draft",
    taxRate: args.taxRate === undefined ? undefined : normalizeTaxRate(args.taxRate),
    visaCostPerPax,
    ...editorPatch(access, now),
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
  });
  await markListSearchDirty(ctx, "proposals", String(id));
  await scheduleCrmMetricSync(ctx, "proposals", String(id));
  await Promise.all([
    syncProposalQueryLinks(ctx, id, linkedQueries, access.authUserId ?? "unknown"),
    Promise.all(
      linkedQueries.flatMap((linkedQuery) =>
        movesToProposalInProgress(linkedQuery)
          ? [
              patchWithE2eOwnership(ctx, "queries", linkedQuery._id, {
                contractingStatus: "Proposal in progress",
                updatedAt: now,
                ...stageChangeStamps(
                  linkedQuery,
                  { contractingStatus: "Proposal in progress" },
                  now
                ),
              }),
            ]
          : []
      )
    ),
    createActivity(ctx, access, {
      action: "created",
      entityId: id,
      entityType: "proposal",
      message: `${proposalCode} created for ${clientName}`,
    }),
  ]);
  await Promise.all(
    linkedQueries.flatMap((linkedQuery) =>
      movesToProposalInProgress(linkedQuery)
        ? [scheduleCrmMetricSync(ctx, "queries", String(linkedQuery._id))]
        : []
    )
  );
  await Promise.all(
    linkedQueries.map((linkedQuery) => refreshProposalLinkProjections(ctx, linkedQuery._id))
  );
  await enqueueQueryCommercialProjections(
    ctx,
    linkedQueries.map((linkedQuery) => linkedQuery._id)
  );

  return { id, proposalCode };
}

export async function handleUpdateProposal(ctx: MutationCtx, args: UpdateProposalArgs) {
  const access = await requireStaff(ctx, PERMISSIONS.MANAGE_PROPOSALS);
  const proposalId = ctx.db.normalizeId("proposals", args.proposalId);
  if (!proposalId) {
    throw new ConvexError("Invalid proposal id");
  }
  const proposal = await ctx.db.get("proposals", proposalId);
  if (!proposal) {
    throw new ConvexError("Proposal not found");
  }
  const currentLinkedQueries = await linkedQueriesForProposal(ctx, proposal);
  if (!canSeeProposalRecord(access, proposal, currentLinkedQueries)) {
    throw new ConvexError("FORBIDDEN");
  }
  if (!canEditProposalRecord(access, proposal, currentLinkedQueries)) {
    throw new ConvexError(
      "Only assigned Contracting or Ticketing SPOC, collaborators, and heads can edit this proposal"
    );
  }
  assertStillAsSeen(args, seenProposalFields(access, proposal, currentLinkedQueries));

  const patch: RuntimeObject = editorPatch(access);
  const requestedQueryIds = requestedProposalQueryIds(args);
  let nextLinkedQueries: typeof currentLinkedQueries | null = null;
  let linkedClientName: string | undefined;
  if (requestedQueryIds !== null) {
    const requestedLinkedQueries = await resolveLinkedQueries(ctx, access, requestedQueryIds);
    const inaccessibleLinkedQueries = currentLinkedQueries.filter(
      (linkedQuery) => !canSeeQueryRecord(access, linkedQuery)
    );
    const mergedLinkedQueries = mergeProposalLinkedQueriesForUpdate(
      access,
      currentLinkedQueries,
      requestedLinkedQueries
    );
    const inaccessiblePrimaryQuery = inaccessibleLinkedQueries.find(
      (linkedQuery) => String(linkedQuery._id) === String(proposal.queryId)
    );
    const primaryQuery = inaccessiblePrimaryQuery ?? requestedLinkedQueries[0] ?? null;
    linkedClientName = primaryQuery?.clientName;
    if (
      primaryQuery?._id !== proposal.queryId ||
      !linksSameQueries(currentLinkedQueries, mergedLinkedQueries)
    ) {
      nextLinkedQueries = mergedLinkedQueries;
      patch.queryId = primaryQuery?._id;
      Object.assign(patch, proposalLinkedQuerySummary(mergedLinkedQueries));
    }
  }
  const changes = changedProposalFields(proposal, args, linkedClientName);
  if (nextLinkedQueries === null && Object.keys(changes).length === 0) {
    return { id: proposalId };
  }
  Object.assign(patch, changes);
  patch.proposalRevision = (proposal.proposalRevision ?? 1) + 1;
  if (proposal.status === "Sent") {
    patch.sentToSalesAt = undefined;
    patch.status = "Draft";
  }
  patch.listSearchText = buildProposalListSearchText({ ...proposal, ...patch });

  await patchWithE2eOwnership(ctx, "proposals", proposalId, patch);
  await markListSearchDirty(ctx, "proposals", String(proposalId));
  await scheduleCrmMetricSync(ctx, "proposals", String(proposalId));
  if (nextLinkedQueries !== null) {
    await syncProposalQueryLinks(
      ctx,
      proposalId,
      nextLinkedQueries,
      access.authUserId ?? "unknown"
    );
  }
  await createActivity(ctx, access, {
    action: "updated",
    entityId: proposalId,
    entityType: "proposal",
    message: `${proposal.proposalCode} updated`,
  });
  await notifySalesOfNewPrice(ctx, access, proposal, { ...proposal, ...patch });
  await enqueueQueryCommercialProjections(
    ctx,
    [...currentLinkedQueries, ...(nextLinkedQueries ?? [])].map((linkedQuery) => linkedQuery._id)
  );
  return { id: proposalId };
}
