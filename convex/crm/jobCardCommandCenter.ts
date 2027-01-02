import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { planTextWithGroups } from "../lib/dayPlan";
import { latestPublishedPlan, publicPlan } from "../lib/publishedPlan";
import { tripCover } from "../lib/tripCover";
import { type AppSurface, requireAppPilotForSurface } from "./appPilot";
import { loadCommercialChainFilesForEntryPoint } from "./commercialRecordChainReads";
import { jobCardHolderFlags } from "./jobCardActions";
import { getChecklistTasksWithFallback } from "./jobCardChecklist";
import { isExternalTourManagerAccess, PERMISSIONS, publicJobCard, requireStaff } from "./lib";
import { hotelTextsAmong } from "./lib/hotelText";
import { writtenRoom } from "./lib/roomText";
import { isTravelling } from "./lib/travellerCounting";
import { officeAnnouncementsFor } from "./officeAnnouncementReads";
import { publicProposalAttachment } from "./proposalAttachments";
import {
  resolveTravellerGroupScope,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";
import { tripContactsOf } from "./tripContactReads";

type ChecklistTaskFields = Pick<
  Doc<"checklistTasks">,
  "category" | "completed" | "dueDate" | "title"
>;
type CommandCenterChecklistTask =
  | (ChecklistTaskFields & Pick<Doc<"checklistTasks">, "_id">)
  | (ChecklistTaskFields & { legacyKey: string });

function publicOperationalProposalSummary(
  proposal: Doc<"proposals">,
  attachments: Doc<"proposalAttachments">[] = []
) {
  return {
    attachments: attachments
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(publicProposalAttachment),
    clientName: proposal.clientName ?? "",
    finalizedPdf: proposal.finalizedPdfStorageId
      ? {
          fileName: proposal.finalizedPdfFileName ?? "proposal.pdf",
          uploadedAt: proposal.finalizedPdfUploadedAt
            ? new Date(proposal.finalizedPdfUploadedAt).toISOString()
            : null,
        }
      : null,
    id: proposal._id,
    itinerarySummary: proposal.itinerarySummary ?? "",
    proposalCode: proposal.proposalCode,
    status: proposal.status,
  };
}

/** How many of `people` travel and have a room, as the trip page counts them. `everybody`: of the trip. */
function countWithRoom(
  people: readonly Doc<"travellers">[],
  everybody: readonly Doc<"travellers">[],
  hotels: readonly Pick<Doc<"hotels">, "name">[]
) {
  const isHotelText = hotelTextsAmong(everybody.filter(isTravelling), hotels);
  return people.filter((one) => isTravelling(one) && writtenRoom(one) !== null && !isHotelText(one))
    .length;
}

/** Published plans within the caller's groups: the trip's first, then each Travel Batch's own. */
async function publishedPlans(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  scope: TravellerGroupScope
) {
  const batches = await ctx.db
    .query("travelBatches")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  const targets = [
    undefined,
    ...batches.filter((batch) => travellerInGroupScope(scope, { travelBatchId: batch._id })),
  ];
  const plans = await Promise.all(
    targets.map(async (batch) => {
      const row = await latestPublishedPlan(ctx, jobCardId, batch?._id);
      return row
        ? [
            {
              ...publicPlan(row),
              groupCode: batch?.batchCode ?? null,
              travelBatchId: batch?._id ?? null,
            },
          ]
        : [];
    })
  );
  return plans.flat();
}

/**
 * The plan an installed Citius Connect reads: it knows one text for the Job Card, the proposal's.
 * A tour manager of one group gets that group's own plan. Everyone else gets the trip's, or what
 * was sold until it has one, with every group in their scope named where its own plan differs.
 */
function connectPlanText(
  plans: Awaited<ReturnType<typeof publishedPlans>>,
  scope: TravellerGroupScope,
  soldText: string
) {
  const [onlyGroup, ...otherGroups] = scope.kind === "batches" ? scope.travelBatchIds : [];
  const own = otherGroups.length === 0 && plans.find((plan) => plan.travelBatchId === onlyGroup);
  if (own) {
    return own.content;
  }
  return planTextWithGroups(
    plans.find((plan) => plan.travelBatchId === null) ?? { content: soldText },
    plans.flatMap((plan) => (plan.groupCode === null ? [] : [{ ...plan, code: plan.groupCode }]))
  );
}

/** A tour manager of one group sees that group's photo, as its travellers do. */
async function connectCover(ctx: QueryCtx, job: Doc<"jobCards">, scope: TravellerGroupScope) {
  const [onlyGroup, ...others] = scope.kind === "batches" ? scope.travelBatchIds : [];
  const batchId =
    onlyGroup && others.length === 0 ? ctx.db.normalizeId("travelBatches", onlyGroup) : null;
  return await tripCover(ctx, job, batchId && (await ctx.db.get("travelBatches", batchId)));
}

export async function handleGetCommandCenter(
  ctx: QueryCtx,
  args: {
    jobCardId: string;
    surface?: AppSurface;
  }
) {
  const access = await requireStaff(ctx, PERMISSIONS.VIEW_JOB_CARDS);
  const jobCardId = ctx.db.normalizeId("jobCards", args.jobCardId);
  if (!jobCardId) {
    throw new ConvexError("Invalid Job Card id");
  }
  const job = await ctx.db.get("jobCards", jobCardId);
  if (!job) {
    throw new ConvexError("Job Card not found");
  }
  const linkedQuery = job.queryId ? await ctx.db.get("queries", job.queryId) : null;
  const travellerScope = await resolveTravellerGroupScope(ctx, access, job, linkedQuery);
  if (!travellerScope) {
    throw new ConvexError("FORBIDDEN");
  }
  requireAppPilotForSurface(job, args.surface);
  const flags = await jobCardHolderFlags(ctx, access, job, linkedQuery);
  const linkedProposalId = job.proposalId;
  const [
    proposal,
    travellers,
    visaRecords,
    tickets,
    hotels,
    rooming,
    invoices,
    checklistTasks,
    proposalAttachments,
    commercialFiles,
    plans,
    localContacts,
    cover,
  ] = await Promise.all([
    linkedProposalId ? ctx.db.get("proposals", linkedProposalId) : null,
    ctx.db
      .query("travellers")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("visaRecords")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("tickets")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("hotels")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("roomingListEntries")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    ctx.db
      .query("invoices")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
      .collect(),
    getChecklistTasksWithFallback(ctx, job),
    linkedProposalId
      ? ctx.db
          .query("proposalAttachments")
          .withIndex("by_proposalId", (q) => q.eq("proposalId", linkedProposalId))
          .collect()
      : Promise.resolve([]),
    loadCommercialChainFilesForEntryPoint(ctx, "jobCard", String(jobCardId)),
    publishedPlans(ctx, jobCardId, travellerScope),
    tripContactsOf(ctx, jobCardId),
    // Citius Connect shows the trip on the same photo as the customer app.
    connectCover(ctx, job, travellerScope),
  ]);
  const office =
    args.surface === "connect"
      ? await officeAnnouncementsFor(ctx, jobCardId, travellers, travellerScope)
      : null;
  const connectText =
    args.surface === "connect" &&
    connectPlanText(plans, travellerScope, proposal?.itinerarySummary ?? "");
  const itinerary = connectText ? { itinerarySummary: connectText } : {};
  if (isExternalTourManagerAccess(access)) {
    // An external tour manager gets the trip, not the commercial chain: the itinerary and its
    // own group's visa and ticket statuses stay; invoices, the linked query, proposal files and
    // commercial files do not.
    const groupTravellers = travellers.filter((traveller) =>
      travellerInGroupScope(travellerScope, traveller)
    );
    const inGroup = new Set(groupTravellers.map((traveller) => String(traveller._id)));
    const wholeJobCard = travellerScope.kind === "jobCard";
    return {
      checklistTasks: [],
      commercialFiles: [],
      destinationCover: cover,
      hotels: [],
      invoices: [],
      jobCard: { ...publicJobCard(job), ...flags },
      localContacts,
      officeAnnouncements: office?.announcements,
      officeAnnouncementsMore: office?.more || undefined,
      plans,
      proposal: proposal
        ? {
            ...publicOperationalProposalSummary(proposal),
            ...itinerary,
            finalizedPdf: null,
          }
        : null,
      query: null,
      rooming: [],
      tickets: tickets
        .filter((ticket) =>
          ticket.travellerId ? inGroup.has(String(ticket.travellerId)) : wholeJobCard
        )
        .map((ticket) => ({ ticketStatus: ticket.ticketStatus })),
      travellers: groupTravellers.map((traveller) => ({
        passportStatus: traveller.passportStatus ?? "",
      })),
      visaRecords: visaRecords
        .filter((visa) => inGroup.has(String(visa.travellerId)))
        .map((visa) => ({ status: visa.status })),
    };
  }
  const people = travellers.filter((traveller) => travellerInGroupScope(travellerScope, traveller));
  return {
    checklistTasks: checklistTasks.map((task: CommandCenterChecklistTask) => {
      const fields = {
        category: task.category,
        completed: task.completed,
        dueDate: task.dueDate,
        title: task.title,
      };
      if ("legacyKey" in task) {
        return { ...fields, legacyKey: task.legacyKey };
      }
      return { ...fields, _id: task._id };
    }),
    commercialFiles,
    destinationCover: cover,
    hotels: hotels.map((hotel) => ({ id: hotel._id })),
    invoices: invoices.map((invoice) => ({
      balanceAmount: invoice.balanceAmount,
      id: invoice._id,
    })),
    jobCard: { ...publicJobCard(job), ...flags },
    localContacts,
    officeAnnouncements: office?.announcements,
    officeAnnouncementsMore: office?.more || undefined,
    plans,
    proposal: proposal
      ? { ...publicOperationalProposalSummary(proposal, proposalAttachments), ...itinerary }
      : null,
    query: linkedQuery
      ? {
          clientName: linkedQuery.clientName,
          contractingStatus: linkedQuery.contractingStatus,
          destination: linkedQuery.destination ?? "",
          id: linkedQuery._id,
          queryCode: linkedQuery.queryCode,
          salesStatus: linkedQuery.salesStatus,
        }
      : null,
    // Somebody staff keep out of the rooms has a row without one.
    rooming: rooming
      .filter((entry) => entry.roomNumber || !entry.placedBy)
      .map((entry) => ({ id: entry._id })),
    tickets: tickets.map((ticket) => ({ ticketStatus: ticket.ticketStatus })),
    travellers: people.map((traveller) => ({
      passportStatus: traveller.passportStatus ?? "",
    })),
    visaRecords: visaRecords.map((visa) => ({ status: visa.status })),
    wholeTrip: args.surface === "connect" ? undefined : travellerScope.kind === "jobCard",
    withRoom: countWithRoom(people, travellers, hotels),
  };
}
