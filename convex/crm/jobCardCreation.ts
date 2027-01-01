import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { loadConfirmedOfferForQuery } from "./confirmedOffer";
import { scheduleCrmMetricSync } from "./financeMetricSync";
import { materializeDefaultChecklistTasks } from "./jobCardChecklist";
import { DEFAULT_CHECKLIST } from "./jobCardConstants";
import {
  canCreateJobCardFromConfirmedQuery,
  notifyFinanceHeadsOnJobCardCreation,
  queryRequiresTicketingWork,
} from "./jobCardNotifications";
import { jobCardTourManagerLink } from "./jobCardVisibility";
import { fiscalYearForDate } from "./leavePolicy";
import {
  assertDateExists,
  assertDateRangeOrder,
  canSeeQueryRecord,
  createActivity,
  creatorInitials,
  nextCode,
  PERMISSIONS,
  paymentTermsFor,
  publishWorkflowNotification,
  requireStaff,
} from "./lib";
import { insertWithE2eOwnership, patchWithE2eOwnership } from "./lib/e2eOwnership";
import { tripEndMark } from "./lib/retentionSchedule";
import { buildJobCardListSearchText, markListSearchDirty } from "./listSearch";
import { wantTripFolder } from "./tripPassportFolders";

interface CreateJobCardArgs {
  clientName?: string;
  confirmedPax: number;
  destination?: string;
  proposalId?: string;
  queryId?: string;
  roomCount?: number;
  travelEndDate?: string;
  travelStartDate?: string;
}

function firstTruthy<Value>(...values: Array<Value | null | undefined | "">): Value | "" {
  return values.find(Boolean) ?? "";
}

async function loadJobCardCreationContext(ctx: MutationCtx, args: CreateJobCardArgs) {
  if (args.confirmedPax < 1) {
    throw new ConvexError("Confirmed pax must be greater than zero");
  }
  assertDateExists("Travel start date", args.travelStartDate);
  assertDateExists("Travel end date", args.travelEndDate);
  assertDateRangeOrder(
    args.travelStartDate,
    args.travelEndDate,
    "Travel start date",
    "Travel end date"
  );
  if (!args.queryId) {
    throw new ConvexError("Select a confirmed query before opening a Job Card");
  }
  const queryId = ctx.db.normalizeId("queries", args.queryId);
  const [access, linkedQuery] = await Promise.all([
    requireStaff(ctx, PERMISSIONS.MANAGE_JOB_CARDS),
    queryId ? ctx.db.get("queries", queryId) : null,
  ]);
  if (!(queryId && linkedQuery)) {
    throw new ConvexError("Linked query not found");
  }
  if (!canSeeQueryRecord(access, linkedQuery)) {
    throw new ConvexError("FORBIDDEN");
  }
  const staff = access.staffId ? await ctx.db.get("staffUsers", access.staffId) : null;
  if (!canCreateJobCardFromConfirmedQuery(access, staff)) {
    throw new ConvexError("Only Accounts can create Job Cards after order confirmation");
  }
  if (
    linkedQuery.salesStatus !== "Order Confirmed" &&
    linkedQuery.contractingStatus !== "Order Confirmed"
  ) {
    throw new ConvexError("Accounts can open a Job Card only after order confirmation");
  }
  const storedOffer = linkedQuery.confirmedOfferId
    ? await ctx.db.get("confirmedOffers", linkedQuery.confirmedOfferId)
    : null;
  const confirmedOffer = storedOffer ?? (await loadConfirmedOfferForQuery(ctx, queryId));
  if (!confirmedOffer) {
    throw new ConvexError("A Confirmed Offer is required before opening a Job Card");
  }
  const existing = await ctx.db
    .query("jobCards")
    .withIndex("by_queryId", (q) => q.eq("queryId", queryId))
    .first();
  if (existing) {
    throw new ConvexError("This query already has a linked Job Card");
  }
  const requestedProposalId = args.proposalId
    ? ctx.db.normalizeId("proposals", args.proposalId)
    : confirmedOffer.proposalId;
  if (!requestedProposalId) {
    throw new ConvexError("Invalid proposal id");
  }
  const proposal = await ctx.db.get("proposals", requestedProposalId);
  if (!proposal || proposal._id !== confirmedOffer.proposalId) {
    throw new ConvexError("Open the Job Card from the query's Confirmed Offer proposal");
  }
  return { access, confirmedOffer, linkedQuery, proposalId: requestedProposalId, queryId };
}

function ownerNotificationsForJobCard(
  ctx: MutationCtx,
  linkedQuery: Doc<"queries">,
  id: Id<"jobCards">,
  jobCode: string
) {
  const notifications: ReturnType<typeof publishWorkflowNotification>[] = [];
  const contractingStaffId = linkedQuery.contractingOwnerId
    ? ctx.db.normalizeId("staffUsers", linkedQuery.contractingOwnerId)
    : null;
  if (contractingStaffId) {
    notifications.push(
      publishWorkflowNotification(ctx, {
        bellTargets: { kind: "staff", staffIds: [contractingStaffId] },
        content: {
          body: `${jobCode} is ready. Continue contracting and coordinate operations deliverables.`,
          entityId: id,
          entityType: "jobCard",
          title: "Job Card opened on your query",
        },
        emailTargets: { kind: "staff", staffIds: [contractingStaffId] },
      })
    );
  }
  const ticketingStaffId = linkedQuery.ticketingOwnerId
    ? ctx.db.normalizeId("staffUsers", linkedQuery.ticketingOwnerId)
    : null;
  const needsTicketingWork = queryRequiresTicketingWork(linkedQuery);
  if (ticketingStaffId && needsTicketingWork) {
    notifications.push(
      publishWorkflowNotification(ctx, {
        bellTargets: { kind: "staff", staffIds: [ticketingStaffId] },
        content: {
          body: `${jobCode} is ready. Begin ticketing for this departure.`,
          entityId: id,
          entityType: "jobCard",
          title: "Job Card opened on your query",
        },
        emailTargets: { kind: "staff", staffIds: [ticketingStaffId] },
      })
    );
  }
  return { contractingStaffId, needsTicketingWork, notifications, ticketingStaffId };
}

function buildJobCardPayload({
  access,
  args,
  confirmedOffer,
  jobCode,
  linkedQuery,
  now,
  proposalId,
  queryId,
}: {
  access: Awaited<ReturnType<typeof requireStaff>>;
  args: CreateJobCardArgs;
  confirmedOffer: Doc<"confirmedOffers">;
  jobCode: string;
  linkedQuery: Doc<"queries">;
  now: number;
  proposalId: Id<"proposals">;
  queryId: Id<"queries">;
}) {
  const { queryType } = linkedQuery;
  const clientName = firstTruthy(linkedQuery.clientName, args.clientName?.trim());
  const destination = firstTruthy(
    linkedQuery.destination,
    confirmedOffer.destination,
    args.destination?.trim()
  );
  return {
    airfarePerPax: confirmedOffer.airfarePerPax,
    approxMargin: confirmedOffer.approxMargin,
    clientName,
    collaboratorStaffIds: [],
    confirmedOfferId: confirmedOffer._id,
    confirmedPax: args.confirmedPax,
    contractingOwnerId: linkedQuery.contractingOwnerId,
    contractingOwnerName: linkedQuery.contractingOwnerName ?? "",
    createdAt: now,
    createdBy: access.authUserId ?? "unknown",
    destination,
    jobCode,
    landCostPerPax: confirmedOffer.landCostPerPax,
    lastEditedAt: now,
    lastEditedBy: access.authUserId ?? access.email ?? "unknown",
    lastEditedByName: access.name,
    listSearchText: buildJobCardListSearchText({
      clientName,
      destination: firstTruthy(linkedQuery.destination, args.destination?.trim()),
      jobCode,
      queryType,
    }),
    paymentTerms: queryType ? paymentTermsFor(queryType) : null,
    preDepartureChecklist: DEFAULT_CHECKLIST,
    profitPerPax: confirmedOffer.profitPerPax,
    proposalId,
    queryId,
    queryType,
    roomCount: args.roomCount ?? 0,
    sellingPricePerPax: confirmedOffer.sellingPricePerPax,
    status: "Open" as const,
    ticketingOwnerId: linkedQuery.ticketingOwnerId,
    ticketingOwnerName: linkedQuery.ticketingOwnerName ?? "",
    ticketingRequired: queryRequiresTicketingWork(linkedQuery),
    ticketingScope: linkedQuery.ticketingScope ?? "",
    // A new Job Card has no Tour Manager assignment yet, so it has no named Tour Manager.
    ...jobCardTourManagerLink(null),
    travelBatchCount: 0,
    travelEndDate: firstTruthy(
      args.travelEndDate,
      confirmedOffer.travelEndDate,
      linkedQuery.travelEndDate
    ),
    travelStartDate: firstTruthy(
      args.travelStartDate,
      confirmedOffer.travelStartDate,
      linkedQuery.travelStartDate
    ),
    updatedAt: now,
    visaCostPerPax: confirmedOffer.visaCostPerPax,
  };
}

async function publishJobCardCreationNotifications(
  ctx: MutationCtx,
  {
    access,
    args,
    confirmedOffer,
    id,
    jobCode,
    linkedQuery,
  }: {
    access: Awaited<ReturnType<typeof requireStaff>>;
    args: CreateJobCardArgs;
    confirmedOffer: Doc<"confirmedOffers">;
    id: Id<"jobCards">;
    jobCode: string;
    linkedQuery: Doc<"queries">;
  }
) {
  const { needsTicketingWork, notifications: ownerNotifications } = ownerNotificationsForJobCard(
    ctx,
    linkedQuery,
    id,
    jobCode
  );
  const downstreamRoles = [
    "Contracting Head",
    "Operations Head",
    ...(needsTicketingWork ? ["Head of Ticketing"] : []),
  ];
  const downstreamEmailRoles = [
    "Contracting Head",
    "Operations Head",
    ...(needsTicketingWork ? ["Head of Ticketing"] : []),
  ];
  const travelStartDate = firstTruthy(
    args.travelStartDate,
    confirmedOffer.travelStartDate,
    linkedQuery.travelStartDate
  );

  await Promise.all([
    createActivity(ctx, access, {
      action: "created",
      entityId: id,
      entityType: "jobCard",
      message: `${jobCode} opened for ${linkedQuery.clientName || args.clientName || "client"}`,
      metadata: {
        confirmedOfferId: confirmedOffer._id,
        confirmedOfferPax: confirmedOffer.confirmedPax,
        confirmedOfferTravelEndDate: confirmedOffer.travelEndDate ?? "",
        confirmedOfferTravelStartDate: confirmedOffer.travelStartDate,
        jobCardPax: args.confirmedPax,
        jobCardTravelEndDate: firstTruthy(
          args.travelEndDate,
          confirmedOffer.travelEndDate,
          linkedQuery.travelEndDate
        ),
        jobCardTravelStartDate: travelStartDate,
      },
    }),
    publishWorkflowNotification(ctx, {
      bellTargets: { kind: "roles", roles: downstreamRoles },
      content: {
        body: `${jobCode} is live for ${linkedQuery.queryCode} (${linkedQuery.clientName}, ${linkedQuery.destination || confirmedOffer.destination || "destination TBD"}, ${args.confirmedPax} pax, ${travelStartDate || "dates TBD"}${linkedQuery.ticketingScope ? `, Ticketing Scope ${linkedQuery.ticketingScope}` : ""}, Contracting ${linkedQuery.contractingOwnerName || "unassigned"}, Ticketing ${linkedQuery.ticketingOwnerName || "unassigned"}). Begin traveller master, tickets, passport, visa, and tour manager work.`,
        entityId: id,
        entityType: "jobCard",
        title: "Job Card opened — start operations",
      },
      emailTargets: { kind: "roles", roles: downstreamEmailRoles },
    }),
    ...ownerNotifications,
    publishWorkflowNotification(ctx, {
      bellTargets: {
        kind: "matching",
        matches: (staff) =>
          staff.roles.includes("Sales Head") ||
          staff.authUserId === linkedQuery.salesOwnerId ||
          staff._id === linkedQuery.salesOwnerId,
      },
      content: {
        body: `${jobCode} has been created and is ready for operations.`,
        entityId: id,
        entityType: "jobCard",
        title: "Job Card opened",
      },
      emailTargets: {
        kind: "matching",
        matches: (staff) =>
          staff.roles.includes("Sales Head") ||
          staff.authUserId === linkedQuery.salesOwnerId ||
          staff._id === linkedQuery.salesOwnerId,
      },
    }),
    notifyFinanceHeadsOnJobCardCreation(ctx, jobCode, id),
  ]);
}

export async function handleCreateFromQuery(ctx: MutationCtx, args: CreateJobCardArgs) {
  const { access, confirmedOffer, linkedQuery, proposalId, queryId } =
    await loadJobCardCreationContext(ctx, args);

  const salesRepStaff = linkedQuery.salesOwnerId
    ? await ctx.db
        .query("staffUsers")
        .withIndex("by_authUserId", (q) => q.eq("authUserId", linkedQuery.salesOwnerId))
        .unique()
    : null;
  const jobCodeSuffixName =
    salesRepStaff?.name?.trim() || linkedQuery.salesOwnerName || access.name;
  const now = Date.now();
  const jobCode = await nextCode(ctx, "jobCards", "JC", {
    fiscalYear: fiscalYearForDate(
      new Date(now).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
    )
      .split("-")
      .map((year) => year.slice(-2))
      .join("-"),
    suffix: creatorInitials(jobCodeSuffixName),
  });
  const jobCardPayload = buildJobCardPayload({
    access,
    args,
    confirmedOffer,
    jobCode,
    linkedQuery,
    now,
    proposalId,
    queryId,
  });
  const id = await insertWithE2eOwnership(ctx, "jobCards", {
    ...jobCardPayload,
    ...tripEndMark(null, jobCardPayload, now),
  });
  await markListSearchDirty(ctx, "jobCards", String(id));
  await scheduleCrmMetricSync(ctx, "jobCards", String(id));
  await patchWithE2eOwnership(ctx, "queries", queryId, {
    jobCardPreview: { jobCardCode: jobCode, jobCardId: id },
  });
  await scheduleCrmMetricSync(ctx, "queries", String(queryId));
  await materializeDefaultChecklistTasks(
    ctx,
    id,
    DEFAULT_CHECKLIST,
    access.authUserId ?? "unknown",
    now
  );

  await wantTripFolder(ctx, id);

  await publishJobCardCreationNotifications(ctx, {
    access,
    args,
    confirmedOffer,
    id,
    jobCode,
    linkedQuery,
  });

  return { id, jobCode };
}
