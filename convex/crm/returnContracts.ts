import { paginationResultValidator } from "convex/server";
import { type Infer, v } from "convex/values";
import { destinationCoverValidator } from "../lib/customerAppCovers";
import { publishedPlanFields } from "../lib/publishedPlan";
import { jobCardActionFlagsValidator } from "./jobCardActions";
import { JOB_CARD_STATUS } from "./jobCardConstants";
import { leaveTypeValidator } from "./leavePolicy";
import { officeAnnouncementValidator } from "./officeAnnouncementReads";
import { leaveOutputValidator } from "./peopleWorkflowReturnContracts";
import { queryActionFlagsValidator } from "./queryActions";
import {
  contractingStatusValidator,
  leadStageValidator,
  querySourceValidator,
  queryTypeValidator,
  salesStatusValidator,
  ticketingScopeValidator,
  travelTypeValidator,
} from "./queryValidators";
import { tripContactValidator } from "./tripContactReads";

const isoDateTimeStringValidator = v.string();
const nullableIsoDateTimeValidator = v.union(isoDateTimeStringValidator, v.null());
const emptyOrQuerySourceValidator = v.union(querySourceValidator, v.literal(""));
const emptyOrTicketingScopeValidator = v.union(ticketingScopeValidator, v.literal(""));

export const paymentTermsOutputValidator = v.union(
  v.null(),
  v.object({
    label: v.string(),
    maxAdvancePercent: v.number(),
    minAdvancePercent: v.number(),
  })
);

export const preDepartureChecklistItemOutputValidator = v.object({
  category: v.optional(v.string()),
  completed: v.optional(v.boolean()),
  done: v.optional(v.boolean()),
  dueDate: v.optional(v.string()),
  key: v.optional(v.string()),
  label: v.optional(v.string()),
  owner: v.optional(v.string()),
  status: v.optional(v.string()),
  title: v.optional(v.string()),
});

export const preDepartureChecklistOutputValidator = v.union(
  v.null(),
  v.array(preDepartureChecklistItemOutputValidator)
);

export const queryListAttachmentValidator = v.object({
  createdAt: isoDateTimeStringValidator,
  fileName: v.string(),
  fileSize: v.number(),
  id: v.id("queryAttachments"),
  mimeType: v.string(),
});

export const queryProposalDocumentValidator = v.union(
  v.null(),
  v.object({
    fileName: v.string(),
    proposalId: v.id("proposals"),
    uploadedAt: nullableIsoDateTimeValidator,
  })
);

export const queryProposalPreviewValidator = v.union(
  v.null(),
  v.object({
    costPrice: v.number(),
    handedOffRevision: v.union(v.null(), v.number()),
    proposalCode: v.string(),
    proposalId: v.id("proposals"),
    proposalRevision: v.number(),
    status: v.string(),
    updatedAt: v.number(),
  })
);

const commercialProjectionStateValidator = v.union(v.literal("preparing"), v.literal("ready"));

export const queryDetailRowValidator = v.object({
  acceptedProposalId: v.union(v.null(), v.id("proposals")),
  approxMargin: v.union(v.null(), v.number()),
  attachmentCount: v.number(),
  attachments: v.array(queryListAttachmentValidator),
  batchingNotes: v.string(),
  budgetAmount: v.number(),
  clientName: v.string(),
  commercialProjectionState: commercialProjectionStateValidator,
  confirmedAt: nullableIsoDateTimeValidator,
  confirmedOffer: v.union(
    v.null(),
    v.object({
      airfarePerPax: v.number(),
      approxMargin: v.union(v.null(), v.number()),
      confirmedPax: v.number(),
      destination: v.string(),
      landCostPerPax: v.number(),
      profitPerPax: v.number(),
      proposalId: v.id("proposals"),
      sellingPricePerPax: v.number(),
      travelEndDate: v.string(),
      travelStartDate: v.string(),
      visaCostPerPax: v.number(),
    })
  ),
  contactMobile: v.string(),
  contactPerson: v.string(),
  contractingAirlinesCost: v.number(),
  contractingLandCost: v.number(),
  contractingOwnerId: v.string(),
  contractingOwnerName: v.string(),
  contractingStatus: contractingStatusValidator,
  contractingVisaCost: v.number(),
  createdAt: isoDateTimeStringValidator,
  destination: v.string(),
  id: v.id("queries"),
  jobCardCode: v.union(v.null(), v.string()),
  jobCardCreatorName: v.string(),
  jobCardCreatorStaffId: v.string(),
  jobCardId: v.union(v.null(), v.id("jobCards")),
  leadStage: v.string(),
  lostReason: v.string(),
  notes: v.string(),
  paxCount: v.number(),
  proposalDocument: queryProposalDocumentValidator,
  proposalPreview: queryProposalPreviewValidator,
  queryCode: v.string(),
  queryType: queryTypeValidator,
  salesOwnerName: v.string(),
  salesStatus: salesStatusValidator,
  source: emptyOrQuerySourceValidator,
  submittedToContractingAt: nullableIsoDateTimeValidator,
  ticketingOwnerId: v.string(),
  ticketingOwnerName: v.string(),
  ticketingScope: emptyOrTicketingScopeValidator,
  travelEndDate: v.string(),
  travelInBatches: v.boolean(),
  travelStartDate: v.string(),
  travelType: travelTypeValidator,
  updatedAt: isoDateTimeStringValidator,
});

export const queryListRowValidator = v.object({
  acceptedProposalId: v.union(v.null(), v.id("proposals")),
  approxMargin: v.union(v.null(), v.number()),
  attachmentCount: v.number(),
  attachments: v.array(queryListAttachmentValidator),
  batchingNotes: v.string(),
  budgetAmount: v.number(),
  clientName: v.string(),
  commercialProjectionState: commercialProjectionStateValidator,
  confirmedAt: nullableIsoDateTimeValidator,
  contractingAirlinesCost: v.number(),
  contractingLandCost: v.number(),
  contractingOwnerId: v.string(),
  contractingOwnerName: v.string(),
  contractingStageChangedAt: nullableIsoDateTimeValidator,
  contractingStatus: contractingStatusValidator,
  contractingVisaCost: v.number(),
  createdAt: isoDateTimeStringValidator,
  destination: v.string(),
  id: v.id("queries"),
  jobCardCode: v.union(v.null(), v.string()),
  jobCardId: v.union(v.null(), v.id("jobCards")),
  leadStage: v.string(),
  lostReason: v.string(),
  notes: v.string(),
  paxCount: v.number(),
  proposalDocument: queryProposalDocumentValidator,
  proposalPreview: queryProposalPreviewValidator,
  queryCode: v.string(),
  queryType: queryTypeValidator,
  salesOwnerName: v.string(),
  salesStageChangedAt: nullableIsoDateTimeValidator,
  salesStatus: salesStatusValidator,
  submittedToContractingAt: nullableIsoDateTimeValidator,
  ticketingOwnerId: v.string(),
  ticketingOwnerName: v.string(),
  ticketingScope: emptyOrTicketingScopeValidator,
  travelEndDate: v.string(),
  travelInBatches: v.boolean(),
  travelStartDate: v.string(),
  travelType: travelTypeValidator,
});

export const queryTravelCalendarResultValidator = v.object({
  moreExist: v.boolean(),
  rows: v.array(
    queryListRowValidator
      .pick(
        "clientName",
        "contractingStatus",
        "destination",
        "id",
        "leadStage",
        "paxCount",
        "queryCode",
        "queryType",
        "salesOwnerName",
        "salesStatus"
      )
      .extend({ firstDay: v.string(), lastDay: v.string() })
  ),
  unreadable: v.number(),
});
export const queryTravelUndatedResultValidator = v.object({
  count: v.number(),
  moreExist: v.boolean(),
});
export const queryListPageResultValidator = paginationResultValidator(
  queryListRowValidator.extend(queryActionFlagsValidator.fields)
);
const stageTotalValidator = v.union(
  v.object({ count: v.number(), status: v.literal("available") }),
  v.object({
    reason: v.union(
      v.literal("countsCatchingUp"),
      v.literal("countsNotReady"),
      v.literal("notCountedForScope"),
      v.literal("notTracked"),
      v.literal("tooManyRows")
    ),
    status: v.literal("notAvailable"),
  })
);
const stageTotalsScopeValidator = v.union(v.literal("all"), v.literal("own"));
export type StageTotal = Infer<typeof stageTotalValidator>;
export const queryStageTotalsResultValidator = v.union(
  v.object({
    pipeline: v.literal("contracting"),
    scope: stageTotalsScopeValidator,
    stages: v.array(v.object({ stage: contractingStatusValidator, total: stageTotalValidator })),
  }),
  v.object({
    pipeline: v.literal("sales"),
    scope: stageTotalsScopeValidator,
    stages: v.array(v.object({ stage: leadStageValidator, total: stageTotalValidator })),
  })
);
export const queryGetListRowResultValidator = v.union(
  queryDetailRowValidator.extend(queryActionFlagsValidator.fields),
  v.null()
);
export const queryIdResultValidator = v.object({ id: v.id("queries") });
export const salesPipelineMoveResultValidator = v.object({
  fromStage: v.string(),
  id: v.id("queries"),
  toStage: v.string(),
});
export const contractingPipelineMoveResultValidator = v.object({
  fromStage: v.string(),
  id: v.id("queries"),
  proposalId: v.id("proposals"),
  toStage: v.string(),
});
export const queryCreateResultValidator = v.object({
  id: v.id("queries"),
  queryCode: v.string(),
});

export const jobCardDetailRowValidator = v.object({
  clientName: v.string(),
  collaboratorStaffIds: v.array(v.string()),
  confirmedPax: v.number(),
  contractingOwnerId: v.string(),
  contractingOwnerName: v.string(),
  createdAt: isoDateTimeStringValidator,
  destination: v.string(),
  id: v.id("jobCards"),
  jobCode: v.string(),
  lastEditedAt: nullableIsoDateTimeValidator,
  lastEditedByName: v.string(),
  operationsOwnerId: v.string(),
  operationsOwnerName: v.string(),
  paymentTerms: paymentTermsOutputValidator,
  preDepartureChecklist: preDepartureChecklistOutputValidator,
  proposalId: v.union(v.null(), v.id("proposals")),
  /** The linked Query's code, only for a caller who can see that Query. */
  queryCode: v.optional(v.string()),
  queryId: v.union(v.null(), v.id("queries")),
  queryType: v.string(),
  roomCount: v.number(),
  status: JOB_CARD_STATUS,
  ticketingOwnerId: v.string(),
  ticketingOwnerName: v.string(),
  ticketingRequired: v.boolean(),
  ticketingScope: v.string(),
  tourManagerName: v.string(),
  travelBatchCount: v.number(),
  travelEndDate: v.string(),
  travelStartDate: v.string(),
  updatedAt: isoDateTimeStringValidator,
});

export const jobCardListRowValidator = v.object({
  clientName: v.string(),
  confirmedPax: v.number(),
  contractingOwnerId: v.string(),
  contractingOwnerName: v.string(),
  createdAt: isoDateTimeStringValidator,
  destination: v.string(),
  hasCollaborators: v.boolean(),
  id: v.id("jobCards"),
  jobCode: v.string(),
  lastEditedAt: nullableIsoDateTimeValidator,
  lastEditedByName: v.string(),
  operationsOwnerId: v.string(),
  operationsOwnerName: v.string(),
  proposalId: v.union(v.null(), v.id("proposals")),
  queryId: v.union(v.null(), v.id("queries")),
  queryType: v.string(),
  roomCount: v.number(),
  status: JOB_CARD_STATUS,
  ticketingOwnerId: v.string(),
  ticketingOwnerName: v.string(),
  ticketingRequired: v.boolean(),
  ticketingScope: v.string(),
  tourManagerName: v.string(),
  travelBatchCount: v.number(),
  travelEndDate: v.string(),
  travelStartDate: v.string(),
  updatedAt: isoDateTimeStringValidator,
});

export const jobCardListPageResultValidator = paginationResultValidator(
  jobCardListRowValidator.extend(jobCardActionFlagsValidator.fields)
);
export const assignedJobCardsPageResultValidator =
  paginationResultValidator(jobCardListRowValidator);
export const jobCardGetListRowResultValidator = v.union(jobCardDetailRowValidator, v.null());
export const jobCardIdResultValidator = v.object({ id: v.id("jobCards") });
export const jobCardDeletionStatusValidator = v.union(
  v.literal("running"),
  v.literal("complete"),
  v.literal("failed")
);
export const jobCardDeletionResultValidator = v.object({
  id: v.id("jobCards"),
  operationId: v.id("jobCardDeletionOperations"),
  status: jobCardDeletionStatusValidator,
});
export const jobCardDeletionOperationValidator = v.object({
  completedAt: v.optional(v.number()),
  deletedCount: v.number(),
  failedAt: v.optional(v.number()),
  failureSummary: v.optional(v.string()),
  id: v.id("jobCardDeletionOperations"),
  jobCardId: v.string(),
  jobCode: v.string(),
  lastProgressAt: v.number(),
  stage: v.string(),
  stageCounts: v.array(v.object({ count: v.number(), stage: v.string() })),
  stalled: v.boolean(),
  startedAt: v.number(),
  status: jobCardDeletionStatusValidator,
});
export const jobCardDeletionOperationListValidator = v.array(jobCardDeletionOperationValidator);
export const jobCardCreateResultValidator = v.object({
  id: v.id("jobCards"),
  jobCode: v.string(),
});

export const travelBatchListRowValidator = v.object({
  batchCode: v.string(),
  batchReference: v.string(),
  confirmedPax: v.number(),
  contractingOwnerId: v.string(),
  contractingOwnerName: v.string(),
  createdAt: isoDateTimeStringValidator,
  destination: v.string(),
  id: v.id("travelBatches"),
  jobCardId: v.id("jobCards"),
  lastEditedAt: nullableIsoDateTimeValidator,
  lastEditedByName: v.string(),
  operationsOwnerId: v.string(),
  operationsOwnerName: v.string(),
  paymentTerms: paymentTermsOutputValidator,
  preDepartureChecklist: preDepartureChecklistOutputValidator,
  queryType: v.string(),
  roomCount: v.number(),
  status: v.string(),
  ticketingOwnerId: v.string(),
  ticketingOwnerName: v.string(),
  tourManagerName: v.string(),
  travelEndDate: v.string(),
  travelStartDate: v.string(),
  updatedAt: isoDateTimeStringValidator,
});

export const travelBatchListPageResultValidator = paginationResultValidator(
  travelBatchListRowValidator
);
export const travelBatchCreateResultValidator = v.object({
  batchCode: v.string(),
  batchReference: v.string(),
  id: v.id("travelBatches"),
});
export const travelBatchIdResultValidator = v.object({ id: v.id("travelBatches") });
export const checklistTaskIdResultValidator = v.object({ id: v.id("checklistTasks") });

const checklistTaskOutputFields = {
  category: v.string(),
  completed: v.boolean(),
  dueDate: v.optional(v.string()),
  title: v.string(),
};

const checklistTaskOutputValidator = v.union(
  v.object({
    ...checklistTaskOutputFields,
    _id: v.id("checklistTasks"),
  }),
  v.object({
    ...checklistTaskOutputFields,
    legacyKey: v.string(),
  })
);

const operationalProposalAttachmentValidator = v.object({
  createdAt: isoDateTimeStringValidator,
  fileName: v.string(),
  fileSize: v.number(),
  id: v.id("proposalAttachments"),
  mimeType: v.string(),
});

const commercialChainFileValidator = v.object({
  attachmentId: v.string(),
  createdAt: v.number(),
  fileKind: v.union(v.literal("attachment"), v.literal("proposalDoc")),
  fileName: v.string(),
  fileSize: v.number(),
  mimeType: v.string(),
  readOnly: v.boolean(),
  sourceCode: v.string(),
  sourceId: v.string(),
  sourceLabel: v.string(),
  sourceType: v.union(v.literal("query"), v.literal("proposal")),
  storageId: v.string(),
});

export const jobCardCommandCenterResultValidator = v.object({
  checklistTasks: v.array(checklistTaskOutputValidator),
  commercialFiles: v.array(commercialChainFileValidator),
  /** The trip's destination photo (website path and BlurHash), or null when none matches. */
  destinationCover: destinationCoverValidator,
  hotels: v.array(v.object({ id: v.id("hotels") })),
  invoices: v.array(v.object({ balanceAmount: v.number(), id: v.id("invoices") })),
  jobCard: jobCardDetailRowValidator.extend(jobCardActionFlagsValidator.fields),
  /** Others to call on this trip, and which of them travellers see. */
  localContacts: v.optional(v.array(tripContactValidator)),
  /** For Citius Connect: what Operations sent to travellers in the caller's groups. */
  officeAnnouncements: v.optional(v.array(officeAnnouncementValidator)),
  /** Older ones for the caller's groups may be missing from `officeAnnouncements`. */
  officeAnnouncementsMore: v.optional(v.boolean()),
  /** Published day plans the caller may read: the trip's first, then its Travel Batches'. */
  plans: v.optional(
    v.array(
      v.object({
        ...publishedPlanFields,
        groupCode: v.union(v.string(), v.null()),
        travelBatchId: v.union(v.id("travelBatches"), v.null()),
      })
    )
  ),
  proposal: v.union(
    v.null(),
    v.object({
      attachments: v.array(operationalProposalAttachmentValidator),
      clientName: v.string(),
      finalizedPdf: v.union(
        v.null(),
        v.object({
          fileName: v.string(),
          uploadedAt: nullableIsoDateTimeValidator,
        })
      ),
      id: v.id("proposals"),
      itinerarySummary: v.string(),
      proposalCode: v.string(),
      status: v.union(
        v.literal("Draft"),
        v.literal("Sent"),
        v.literal("Accepted"),
        v.literal("Rejected")
      ),
    })
  ),
  query: v.union(
    v.null(),
    v.object({
      clientName: v.string(),
      contractingStatus: contractingStatusValidator,
      destination: v.string(),
      id: v.id("queries"),
      queryCode: v.string(),
      salesStatus: salesStatusValidator,
    })
  ),
  rooming: v.array(v.object({ id: v.id("roomingListEntries") })),
  tickets: v.array(v.object({ ticketStatus: v.string() })),
  travellers: v.array(v.object({ passportStatus: v.string() })),
  visaRecords: v.array(v.object({ status: v.string() })),
  /** For the CRM's page: false for a tour manager's grant that covers only some groups. */
  wholeTrip: v.optional(v.boolean()),
});

const metricTrendDirectionValidator = v.union(
  v.literal("up"),
  v.literal("down"),
  v.literal("flat")
);

const metricTrendValidator = v.object({
  delta: v.number(),
  direction: metricTrendDirectionValidator,
});

const progressSliceValidator = v.object({
  done: v.number(),
  percent: v.number(),
  total: v.number(),
});

const queryTypeCountValidator = v.object({
  count: v.number(),
  type: queryTypeValidator,
});

const pipelineStageSnapshotValidator = v.object({
  count: v.number(),
  stage: leadStageValidator,
  value: v.number(),
  weighted: v.number(),
});

export const aggregateCoverageValidator = v.object({
  bucketCount: v.number(),
  complete: v.boolean(),
  completedSources: v.array(v.string()),
  detailRowLimit: v.number(),
  dirty: v.object({
    hasPending: v.boolean(),
    oldestUpdatedAt: nullableIsoDateTimeValidator,
  }),
  errorSummary: v.union(v.null(), v.string()),
  freshnessMinutes: v.number(),
  generation: v.number(),
  lastCompletedAt: nullableIsoDateTimeValidator,
  state: v.union(
    v.literal("ready"),
    v.literal("stale"),
    v.literal("reconciling"),
    v.literal("pending")
  ),
  updatedAt: nullableIsoDateTimeValidator,
  version: v.union(v.null(), v.number()),
});

const activeTourValidator = v.object({
  clientName: v.string(),
  contractingOwnerName: v.string(),
  destination: v.string(),
  id: v.id("jobCards"),
  jobCode: v.string(),
  pax: v.number(),
  queryCode: v.string(),
  status: JOB_CARD_STATUS,
  ticketingOwnerName: v.string(),
  ticketProgress: v.number(),
  travelStartDate: v.string(),
  visaProgress: v.number(),
});

const capacityRowValidator = v.object({
  averageLoad: v.number(),
  load: v.number(),
  role: v.string(),
  severity: v.union(v.literal("overloaded"), v.literal("busy"), v.literal("normal")),
  staffCount: v.number(),
});

const departmentWorkflowValidator = v.object({
  label: v.string(),
  percent: v.number(),
  value: v.number(),
});

const dashboardMetricsValidator = v.object({
  activeQueries: v.number(),
  confirmedJobs: v.number(),
  departures30d: v.number(),
  jobCardsOpen: v.number(),
  /** Confirmed orders without a Job Card, for those who open them. */
  jobCardsPending: v.number(),
  outstandingAmount: v.number(),
  paymentPending: v.number(),
  pendingApprovals: v.number(),
  proposalsSent: v.number(),
  revenuePipeline: v.number(),
  ticketsIssued: v.number(),
  ticketsPending: v.number(),
  visaPending: v.number(),
});

const teamMemberValidator = v.object({
  department: v.string(),
  email: v.string(),
  function: v.string(),
  id: v.id("staffUsers"),
  location: v.string(),
  name: v.string(),
});

const overdueInvoiceValidator = v.object({
  balanceAmount: v.number(),
  clientName: v.string(),
  dueDate: v.string(),
  id: v.id("invoices"),
  invoiceNumber: v.string(),
});

const recentActivityValidator = v.object({
  action: v.string(),
  actorName: v.string(),
  createdAt: isoDateTimeStringValidator,
  entityId: v.string(),
  entityType: v.string(),
  id: v.id("activityLogs"),
  message: v.string(),
});

export const portalDashboardCapacityResultValidator = v.object({
  capacity: v.array(capacityRowValidator),
  /** Set when only this many of the newest queries and of the newest Job Cards were counted. */
  fromNewest: v.optional(v.number()),
  myTeam: v.array(teamMemberValidator),
});

export const portalDashboardActivityResultValidator = v.array(recentActivityValidator);

const ticketAttentionValidator = v.object({
  id: v.id("tickets"),
  ticketNumber: v.string(),
  ticketStatus: v.string(),
});

const ticketingStatsValidator = v.object({
  cancelReq: v.number(),
  onHold: v.number(),
  reissue: v.number(),
  upcomingDep: v.number(),
});

const upcomingDepartureValidator = v.object({
  clientName: v.string(),
  contractingOwnerName: v.string(),
  destination: v.string(),
  id: v.id("jobCards"),
  jobCode: v.string(),
  pax: v.number(),
  queryCode: v.string(),
  readiness: v.union(v.literal("Ready"), v.literal("Docs pending"), v.literal("Ticketing")),
  ticketingOwnerName: v.string(),
  tourManagerName: v.string(),
  travelStartDate: v.string(),
});

const urgentActionValidator = v.object({
  createdAt: v.optional(isoDateTimeStringValidator),
  entityId: v.string(),
  entityType: v.string(),
  href: v.string(),
  id: v.string(),
  label: v.string(),
  type: v.union(
    v.literal("approvals"),
    v.literal("finance"),
    v.literal("accounts"),
    v.literal("ticketing")
  ),
});

const ownedWorkSlaItemValidator = v.object({
  count: v.number(),
  entityId: v.optional(v.string()),
  entityType: v.optional(v.string()),
  href: v.string(),
  label: v.string(),
  oldestDays: v.union(v.number(), v.null()),
});

const ownedWorkSlaValidator = v.object({
  items: v.array(ownedWorkSlaItemValidator),
  oldestDays: v.union(v.number(), v.null()),
  totalOpen: v.number(),
});

export const portalSummaryResultValidator = v.object({
  activeTours: v.array(activeTourValidator),
  aggregateCoverage: aggregateCoverageValidator,
  capacity: v.array(capacityRowValidator),
  closedQueriesByType: v.array(queryTypeCountValidator),
  confirmedQueriesByType: v.array(queryTypeCountValidator),
  departmentWorkflow: v.array(departmentWorkflowValidator),
  generatedAt: isoDateTimeStringValidator,
  metrics: dashboardMetricsValidator,
  metricTrends: v.object({
    activeQueries: metricTrendValidator,
    confirmedJobs: metricTrendValidator,
    departures30d: metricTrendValidator,
    jobCardsOpen: metricTrendValidator,
    proposalsSent: metricTrendValidator,
  }),
  myTeam: v.array(teamMemberValidator),
  overdueInvoices: v.array(overdueInvoiceValidator),
  ownedWorkSla: ownedWorkSlaValidator,
  /** The totals that may miss older rows. Every other total counts all the reader's rows. */
  partialTotals: v.array(
    v.union(
      v.literal("activeQueries"),
      v.literal("confirmedJobs"),
      v.literal("departures30d"),
      v.literal("jobCardsOpen"),
      v.literal("jobCardsPending"),
      v.literal("outstandingAmount"),
      v.literal("paymentPending"),
      v.literal("pendingApprovals"),
      v.literal("proposalsSent"),
      v.literal("proposalsWithContracting"),
      v.literal("revenuePipeline"),
      v.literal("ticketsPending"),
      v.literal("travellers"),
      v.literal("visaPending")
    )
  ),
  pipelineSnapshot: v.array(pipelineStageSnapshotValidator),
  progress: v.object({
    guestData: progressSliceValidator,
    passport: progressSliceValidator,
    payment: progressSliceValidator,
    rooming: progressSliceValidator,
    tickets: progressSliceValidator,
    tourManager: progressSliceValidator,
    visas: progressSliceValidator,
  }),
  queriesByType: v.array(queryTypeCountValidator),
  recentActivity: v.array(recentActivityValidator),
  ticketAttentionQueue: v.array(ticketAttentionValidator),
  ticketingStats: ticketingStatsValidator,
  /** How many of the newest rows the totals named in `partialTotals` counted, if any are. */
  totalsFromNewest: v.union(v.number(), v.null()),
  upcomingDepartures: v.array(upcomingDepartureValidator),
  urgentActions: v.array(urgentActionValidator),
});

const homeCountsValidator = v.array(v.object({ count: v.number(), name: v.string() }));

export const homeDecisionsResultValidator = v.object({
  complete: v.boolean(),
  rows: v.array(
    v.object({
      amount: v.union(v.null(), v.number()),
      createdAt: isoDateTimeStringValidator,
      currency: v.union(v.null(), v.string()),
      id: v.id("approvalRequests"),
      jobCard: v.optional(v.object({ code: v.string(), id: v.optional(v.id("jobCards")) })),
      requestCode: v.string(),
      requestedByName: v.string(),
      summary: v.string(),
      type: v.string(),
    })
  ),
  total: v.number(),
});

export const homeQueriesResultValidator = v.object({
  breakdown: v.union(
    v.null(),
    v.object({
      source: homeCountsValidator,
      status: homeCountsValidator,
      type: homeCountsValidator,
    })
  ),
  complete: v.boolean(),
  needs: v.array(
    v.object({
      query: queryListRowValidator,
      reason: v.union(
        v.literal("costing"),
        v.literal("dates"),
        v.literal("decision"),
        v.literal("destination"),
        v.literal("handoff"),
        v.literal("revision"),
        v.literal("send")
      ),
      since: nullableIsoDateTimeValidator,
    })
  ),
  needsTotal: v.number(),
  openTotal: v.number(),
});

export const homeTrendResultValidator = v.union(
  v.null(),
  v.object({
    complete: v.boolean(),
    measure: v.literal("confirmed"),
    points: v.array(v.object({ confirmed: v.number(), month: v.string() })),
    undated: v.number(),
  }),
  v.object({
    complete: v.boolean(),
    measure: v.literal("invoices"),
    points: v.array(v.object({ month: v.string(), outstanding: v.number(), received: v.number() })),
    undated: v.number(),
  })
);

export const homeLeaveResultValidator = v.object({
  away: v.object({
    complete: v.boolean(),
    rows: v.array(
      v.object({
        endDate: v.string(),
        id: v.id("staffLeaveRecords"),
        leaveType: leaveTypeValidator,
        staffId: v.id("staffUsers"),
        staffName: v.string(),
        startDate: v.string(),
      })
    ),
    /** People, not leave records. */
    total: v.number(),
    weekEnd: v.string(),
    weekStart: v.string(),
  }),
  pending: v.object({
    complete: v.boolean(),
    decidable: v.number(),
    rows: v.array(leaveOutputValidator),
    total: v.number(),
  }),
});

export const homeDeparturesResultValidator = v.object({
  complete: v.boolean(),
  rows: v.array(
    v.object({
      clientName: v.string(),
      destination: v.string(),
      id: v.id("jobCards"),
      jobCode: v.string(),
      pax: v.number(),
      progress: v.union(
        v.null(),
        v.object({
          complete: v.boolean(),
          rooming: v.number(),
          tickets: v.number(),
          travellers: v.number(),
          visas: v.number(),
        })
      ),
      tourManagerName: v.string(),
      travelStartDate: v.string(),
    })
  ),
  total: v.number(),
});

export const homeOverdueResultValidator = v.object({
  amount: v.number(),
  complete: v.boolean(),
  rows: v.array(
    v.object({
      balanceAmount: v.number(),
      clientName: v.string(),
      dueDate: v.string(),
      id: v.id("invoices"),
      invoiceNumber: v.string(),
      jobCode: v.string(),
    })
  ),
  total: v.number(),
});
