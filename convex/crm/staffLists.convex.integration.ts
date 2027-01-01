import { fromAny } from "@total-typescript/shoehorn";
import type { PaginationResult } from "convex/server";
import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { isRuntimeFunction } from "../lib/runtimeValues";
import schema from "../schema";
import { modules } from "../test.setup";
import {
  INVOICE_OUTSTANDING_PROJECTION_KEY,
  INVOICE_OUTSTANDING_PROJECTION_VERSION,
} from "./invoiceOutstandingPolicy";
import { ALL_ROLES, type StaffRole } from "./lib/rolePolicy";
import { METRIC_VERSION } from "./metricAggregates";
import { proposalLinkProjection } from "./proposalLinkProjection";
import { NO_COUNTS } from "./tripPassportState";

/**
 * Every paged list, opened by every staff role, over records that belong to somebody else. A list
 * answers, or refuses in so many words. Anything else is a page that cannot be loaded.
 * Synthetic data only.
 */
const ISSUER = "https://staff-lists.test";
const NOW = Date.parse("2026-12-21T06:00:00Z");
const TODAY = "2026-12-21";
const paginationOpts = { cursor: null, numItems: 50 };
const QUERY_TYPES = ["MICE", "FIT", "Cement", "Cement Bidding"] as const;
/** An external tour manager's login: the role Tour Manager with a narrower reach. */
const EXTERNAL = "external Tour Manager";
type PersonKey = StaffRole | typeof EXTERNAL;
const PEOPLE: PersonKey[] = [...ALL_ROLES, EXTERNAL];

const stamp = { createdAt: NOW, createdBy: "auth-someone", updatedAt: NOW };
const target = { targetDeployment: "test", targetEnvironment: "test", targetRevision: "test" };

async function addPerson(ctx: MutationCtx, key: string, roles: StaffRole[], external: boolean) {
  const email = `${key.replaceAll(" ", "-").toLowerCase()}@example.invalid`;
  const profileId = external
    ? await ctx.db.insert("externalTourManagerProfiles", {
        ...stamp,
        active: true,
        destinations: [],
        email,
        emailNormalized: email,
        experienceSummary: "",
        experienceYears: null,
        name: key,
        phone: "",
        phoneNormalized: "",
        reportedPastTours: null,
        reportedPastToursNote: "",
        reportedPastToursSource: "staff_recorded",
        updatedBy: "auth-someone",
      })
    : undefined;
  await ctx.db.insert("authIdentityLinks", {
    canonicalAuthUserId: `${ISSUER}|${key}`,
    createdAt: NOW,
    legacyAuthUserId: key,
    status: "linked",
    updatedAt: NOW,
  });
  return await ctx.db.insert("staffUsers", {
    active: true,
    authUserId: key,
    createdAt: NOW,
    email,
    emailNormalized: email,
    externalTourManagerProfileId: profileId,
    name: `Person ${key}`,
    roles,
    updatedAt: NOW,
  });
}

/** One query of the given type with everything that can hang on it, none of it anybody's in PEOPLE. */
async function addWork(
  ctx: MutationCtx,
  queryType: (typeof QUERY_TYPES)[number],
  someone: Id<"staffUsers">
) {
  const queryId = await ctx.db.insert("queries", {
    ...stamp,
    clientName: "Acme",
    contractingStatus: "Order Confirmed",
    paxCount: 2,
    queryCode: `Q-${queryType}`,
    queryType,
    salesOwnerId: "auth-someone",
    salesOwnerName: "Someone Else",
    salesStatus: "Order Confirmed",
    travelType: "Domestic Travel",
  });
  const query = await ctx.db.get("queries", queryId);
  const proposalId = await ctx.db.insert("proposals", {
    ...stamp,
    clientName: "Acme",
    preparedBy: "Someone Else",
    proposalCode: `P-${queryType}`,
    status: "Draft",
  });
  if (query) {
    await ctx.db.insert("proposalQueryLinks", {
      createdAt: NOW,
      createdBy: "auth-someone",
      proposalId,
      queryId,
      ...proposalLinkProjection(query),
    });
  }
  const storageId = await ctx.storage.store(new Blob(["synthetic"]));
  const jobCardId = await ctx.db.insert("jobCards", {
    ...stamp,
    clientName: "Acme",
    confirmedPax: 2,
    jobCode: `JC-${queryType}`,
    queryId,
    queryType,
    status: "Open",
  });
  const of = { ...stamp, jobCardId };
  const travelBatchId = await ctx.db.insert("travelBatches", {
    ...of,
    batchCode: "B1",
    batchReference: "Batch one",
    confirmedPax: 2,
    status: "Open",
  });
  const travellerId = await ctx.db.insert("travellers", {
    ...of,
    callingStatus: "Pending",
    foodPreference: "Veg",
    fullName: "Asha Rao",
    guestType: "Employee",
    paymentType: "Company Paid",
    roomType: "Twin",
    ticketStatus: "Pending Issue",
    travelBatchId,
    visaRequired: true,
    visaStatus: "Not Started",
  });
  const flightGroupId = await ctx.db.insert("flightGroups", {
    ...of,
    airline: "IndiGo",
    departureDate: "2026-12-28",
    flightNumber: "6E 1",
    name: "Out",
    route: "DEL - BOM",
    totalSeats: 2,
  });
  const expenseId = await ctx.db.insert("expenseEntries", {
    ...of,
    amount: 100,
    approvalStatus: "Pending",
    category: "Meals",
    paidBy: "Someone Else",
    reimbursementStatus: "Not Submitted",
  });
  const dropId = await ctx.db.insert("tripPassportDrops", {
    arrived: 1,
    counts: NO_COUNTS,
    createdAt: NOW,
    expected: 1,
    jobCardId,
    lastActivityAt: NOW,
  });
  await ctx.db.insert("tripPassportFiles", {
    attempts: 0,
    claim: 0,
    createdAt: NOW,
    dropId,
    inDrive: true,
    jobCardId,
    mimeType: "image/jpeg",
    outcome: "created",
    revision: 1,
    size: 1,
    status: "done",
    travellerId,
    updatedAt: NOW,
  });
  const requestId = await ctx.db.insert("travelerFeedbackRequests", {
    createdAt: NOW,
    createdBy: "auth-someone",
    expiresAt: NOW + 1000,
    jobCardId,
    publicTripLabel: "Trip",
    responseCount: 1,
    tokenHash: `hash-${queryType}`,
  });
  await Promise.all([
    ctx.db.insert("queryAttachments", {
      createdAt: NOW,
      createdBy: "auth-someone",
      fileName: "brief.pdf",
      fileSize: 9,
      mimeType: "application/pdf",
      queryId,
      storageId,
    }),
    ctx.db.insert("flightSegments", {
      ...of,
      airline: "IndiGo",
      dateLabel: "2026-12-28",
      destination: "BOM",
      flightGroupId,
      flightNumber: "6E 1",
      importKey: `leg-${queryType}`,
      origin: "DEL",
      segmentIndex: 0,
      sourceGroupIndex: 0,
      sourceSheet: "synthetic",
    }),
    ctx.db.insert("pnrs", {
      ...of,
      airline: "IndiGo",
      issuedSeats: 0,
      pnrCode: "ABC123",
      route: "DEL - BOM",
      totalSeats: 2,
    }),
    ctx.db.insert("tickets", {
      ...of,
      paymentType: "Company Paid",
      ticketStatus: "Pending Issue",
      travellerId,
    }),
    ctx.db.insert("seatAllocations", { ...of, seatNumber: "1A", status: "Held", travellerId }),
    ctx.db.insert("visaRecords", {
      createdAt: NOW,
      jobCardId,
      status: "Not Started",
      travellerId,
      updatedAt: NOW,
      updatedBy: "auth-someone",
    }),
    ctx.db.insert("hotels", { ...of, name: "Hotel" }),
    ctx.db.insert("tourManagerAssignments", {
      ...of,
      callingStatus: "Pending",
      name: "Someone Else",
      staffId: someone,
      status: "Assigned",
    }),
    ctx.db.insert("invoices", {
      ...of,
      balanceAmount: 500,
      expectedAmount: 500,
      hasOutstandingBalance: true,
      invoiceNumber: `INV-${queryType}`,
      receivedAmount: 0,
      status: "Generated",
    }),
    ...(
      [
        ["expense", expenseId, "Expense"],
        ["proposal", proposalId, "Discount"],
      ] as const
    ).map(([entityType, entityId, type]) =>
      ctx.db.insert("approvalRequests", {
        createdAt: NOW,
        entityId,
        entityType,
        requestCode: `A-${entityType}-${queryType}`,
        requestedBy: "auth-someone",
        status: "Pending",
        summary: "Needs a decision",
        type,
        updatedAt: NOW,
      })
    ),
    ctx.db.insert("travelerFeedbackResponses", {
      comments: {
        food: "",
        hotel: "",
        improvements: "",
        itinerary: "",
        overall: "Lovely",
        whatWentWell: "",
      },
      createdAt: NOW,
      jobCardId,
      payloadHash: `payload-${queryType}`,
      photoCount: 0,
      requestId,
      respondentEmail: "",
      respondentName: "Guest",
      responseTokenHash: `token-${queryType}`,
    }),
    ctx.db.insert("postTourFeedback", {
      authorAuthUserId: "auth-someone",
      authorName: "Someone Else",
      authorStaffId: someone,
      category: "overall",
      comment: "Went well",
      createdAt: NOW,
      jobCardId,
      updatedAt: NOW,
      vendorName: "",
      vendorRating: null,
    }),
    ctx.db.insert("fieldPassportAccessAudit", {
      accessedAt: NOW,
      actorAuthUserId: "auth-someone",
      actorName: "Someone Else",
      actorStaffId: someone,
      jobCardId,
      travellerId,
    }),
    ctx.db.insert("fieldAnnouncements", {
      authorName: "Someone Else",
      authorStaffId: someone,
      body: "Lobby at nine",
      clientAnnouncementId: `note-${queryType}`,
      createdAt: NOW,
      jobCardId,
      recipientTravellerIds: [travellerId],
      seenByTravellerIds: [],
      sharedAt: NOW,
      updatedAt: NOW,
    }),
    ctx.db.insert("crmMetricBuckets", {
      periodKey: "2026-12",
      periodType: "month",
      scope: `job:${jobCardId}`,
      updatedAt: NOW,
      values: { "expenseEntries.approved": 100, "invoices.expected": 500 },
    }),
    ctx.db.insert("travellerChecklists", {
      ...of,
      draft: [],
      published: [
        { dueDate: null, id: "item", kind: "traveller", note: null, title: "Pack a coat" },
      ],
      revision: 1,
      updatedByName: "Someone Else",
    }),
  ]);
  return { jobCardId, proposalId, queryId };
}

/** What belongs to the company and not to one trip. */
async function addCompanyRecords(
  ctx: MutationCtx,
  someone: Id<"staffUsers">,
  profileId: Id<"externalTourManagerProfiles">,
  work: Awaited<ReturnType<typeof addWork>>
) {
  await ctx.db.insert("invoiceOutstandingProjectionReadiness", {
    cursor: null,
    generation: 1,
    key: INVOICE_OUTSTANDING_PROJECTION_KEY,
    processed: 4,
    ready: true,
    residuals: 0,
    stage: "complete",
    startedAt: NOW,
    status: "complete",
    updatedAt: NOW,
    version: INVOICE_OUTSTANDING_PROJECTION_VERSION,
  });
  await ctx.db.insert("crmMetricPublications", {
    generation: 1,
    key: "global",
    metricVersion: METRIC_VERSION,
    publishedAt: NOW,
  });
  const auditEventId = await ctx.db.insert("operationalControlAuditEvents", {
    action: "global_set",
    actorId: "auth-someone",
    actorName: "Someone Else",
    commandId: "audit",
    createdAt: NOW,
    reason: "Synthetic",
  });
  await Promise.all([
    ctx.db.insert("tourManagerAssignments", {
      ...stamp,
      callingStatus: "Pending",
      externalProfileId: profileId,
      jobCardId: work.jobCardId,
      name: "External",
      status: "Assigned",
    }),
    ctx.db.insert("activityLogs", {
      action: "query.created",
      actorId: "auth-someone",
      actorName: "Someone Else",
      createdAt: NOW,
      entityType: "query",
      message: "Synthetic",
    }),
    ctx.db.insert("inboundQueryIntents", {
      clientName: "Acme",
      consentAt: NOW,
      createdAt: NOW,
      source: "Website",
      status: "pending",
    }),
    ctx.db.insert("staffLeaveRecords", {
      ...stamp,
      endDate: "2026-12-24",
      reason: "Rest",
      staffId: someone,
      startDate: "2026-12-23",
      status: "Pending",
    }),
    ctx.db.insert("staffTravelPlans", {
      ...stamp,
      destination: "Jaipur",
      endDate: "2026-12-24",
      jobCardId: work.jobCardId,
      staffId: someone,
      startDate: "2026-12-23",
      status: "planned",
      updatedBy: "auth-someone",
    }),
    ctx.db.insert("userProfiles", {
      authUserId: `${ISSUER}|customer`,
      createdAt: NOW,
      email: "customer@example.invalid",
      name: "Customer",
      updatedAt: NOW,
    }),
    ctx.db.insert("operationalControlChangeSets", {
      appliedAt: NOW,
      appliedBy: "auth-someone",
      appliedByName: "Someone Else",
      auditEventId,
      changes: [],
      commandId: "change",
      reason: "Synthetic",
      status: "applied",
      ...target,
    }),
    ctx.db.insert("operationalEffectReceipts", {
      controlKey: "synthetic",
      createdAt: NOW,
      disposition: "created",
      effectId: "effect",
      reason: "configured_default",
    }),
    ctx.db.insert("productionTestRuns", {
      actorId: "auth-someone",
      actorName: "Someone Else",
      commandId: "run",
      completedAt: NOW,
      recipeIds: [],
      startedAt: NOW,
      status: "passed",
      ...target,
    }),
  ]);
}

/** A failed email to an Admin, and daily reminders that stopped. */
async function addStuckWork(ctx: MutationCtx) {
  const eventId = await ctx.db.insert("notifications", {
    body: "Synthetic",
    createdAt: NOW,
    recipientRole: "Admin",
    title: "Synthetic update",
  });
  await Promise.all([
    ctx.db.insert("notificationEmailOutbox", {
      attempts: 1,
      body: "Synthetic",
      createdAt: NOW,
      eventId,
      failureCode: "provider_error",
      idempotencyKey: `crm-notification/${eventId}/synthetic`,
      nextAttemptAt: 0,
      status: "failed",
      title: "Synthetic update",
      updatedAt: NOW,
    }),
    ctx.db.insert("notificationEmailEventSummaries", {
      eventId,
      exhausted: 1,
      queued: 0,
      retrying: 0,
      sending: 0,
      sent: 0,
      skipped: 0,
      total: 1,
      updatedAt: NOW,
    }),
    ctx.db.insert("portalWorkflowNudgeRuns", {
      checked: 1,
      cursor: null,
      key: "scheduled",
      referenceNow: NOW,
      sent: 0,
      stage: "tickets",
      startedAt: NOW,
      status: "failed",
      updatedAt: NOW,
    }),
  ]);
}

async function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const { people, someone } = await t.run(async (ctx) => ({
    people: Object.fromEntries(
      await Promise.all(
        PEOPLE.map(async (key) => {
          const roles: StaffRole[] = key === EXTERNAL ? ["Tour Manager"] : [key];
          return [key, await addPerson(ctx, key, roles, key === EXTERNAL)] as const;
        })
      )
    ),
    someone: await addPerson(ctx, "someone", ["Sales"], false),
  }));
  const works: Awaited<ReturnType<typeof addWork>>[] = [];
  for (const queryType of QUERY_TYPES) {
    works.push(await t.run((ctx) => addWork(ctx, queryType, someone)));
  }
  const profileId = await t.run(async (ctx) => {
    const external = await ctx.db.get("staffUsers", people[EXTERNAL]);
    if (!external?.externalTourManagerProfileId) {
      throw new Error("The external login has no profile");
    }
    await addCompanyRecords(ctx, someone, external.externalTourManagerProfileId, works[0]);
    await addStuckWork(ctx);
    return external.externalTourManagerProfileId;
  });
  const actor = (key: PersonKey) =>
    t.withIdentity({
      email: `${key.replaceAll(" ", "-").toLowerCase()}@example.invalid`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { actor, profileId, works };
}

type Setup = Awaited<ReturnType<typeof setup>>;
type Actor = ReturnType<Setup["actor"]>;
type Work = Setup["works"][number];
type Page = PaginationResult<unknown>;

const { crm, customerConfirmedTrips, eventPhotoBooth } = api;

/** Lists over the whole company. */
const COMPANY_LISTS = {
  "crm/activity:listActivity": (actor) =>
    actor.query(crm.activity.listActivity, { paginationOpts }),
  "crm/approvals:list": (actor) => actor.query(crm.approvals.list, { paginationOpts }),
  "crm/emailRetry:listFailed": (actor) =>
    actor.query(crm.emailRetry.listFailed, { paginationOpts, referenceNow: NOW }),
  "crm/externalTourManagerProfiles:list": (actor) =>
    actor.query(crm.externalTourManagerProfiles.list, { paginationOpts }),
  "crm/externalTourManagerProfiles:listAssignments": (actor, { profileId }) =>
    actor.query(crm.externalTourManagerProfiles.listAssignments, { paginationOpts, profileId }),
  "crm/finance:listExpenses": (actor) => actor.query(crm.finance.listExpenses, { paginationOpts }),
  "crm/finance:listFinanceOutstanding": (actor) =>
    actor.query(crm.finance.listFinanceOutstanding, { paginationOpts, referenceDate: TODAY }),
  "crm/finance:listFinancePnl": (actor) =>
    actor.query(crm.finance.listFinancePnl, { paginationOpts }),
  "crm/finance:listInvoices": (actor) => actor.query(crm.finance.listInvoices, { paginationOpts }),
  "crm/imports:listFlightItinerary": (actor) =>
    actor.query(crm.imports.listFlightItinerary, { paginationOpts }),
  "crm/inboundQueryIntents:list": (actor) =>
    actor.query(crm.inboundQueryIntents.list, { paginationOpts }),
  "crm/jobCards:listPage": (actor) => actor.query(crm.jobCards.listPage, { paginationOpts }),
  "crm/leave:list": (actor) => actor.query(crm.leave.list, { paginationOpts }),
  "crm/ops:listHotels": (actor) => actor.query(crm.ops.listHotels, { paginationOpts }),
  "crm/ops:listTourManagers": (actor) => actor.query(crm.ops.listTourManagers, { paginationOpts }),
  "crm/postTourFeedback:list": (actor) =>
    actor.query(crm.postTourFeedback.list, { paginationOpts }),
  "crm/postTourFeedback:listJobs": (actor) =>
    actor.query(crm.postTourFeedback.listJobs, { paginationOpts }),
  "crm/productionTestLab:listRuns": (actor) =>
    actor.query(crm.productionTestLab.listRuns, { paginationOpts }),
  "crm/proposals:listPage": (actor) => actor.query(crm.proposals.listPage, { paginationOpts }),
  "crm/queries:listPage": (actor) => actor.query(crm.queries.listPage, { paginationOpts }),
  "crm/recovery:list": (actor) =>
    actor.query(crm.recovery.list, { kind: "reminders", paginationOpts, referenceNow: NOW }),
  "crm/settings:listOperationalChangeSets": (actor) =>
    actor.query(crm.settings.listOperationalChangeSets, { paginationOpts }),
  "crm/settings:listOperationalControlAudit": (actor) =>
    actor.query(crm.settings.listOperationalControlAudit, { paginationOpts }),
  "crm/settings:listOperationalEffectReceipts": (actor) =>
    actor.query(crm.settings.listOperationalEffectReceipts, { paginationOpts }),
  "crm/staff:listDirectory": (actor) => actor.query(crm.staff.listDirectory, { paginationOpts }),
  "crm/staff:listStaff": (actor) => actor.query(crm.staff.listStaff, { paginationOpts }),
  "crm/staffTravel:list": (actor) =>
    actor.query(crm.staffTravel.list, { paginationOpts, referenceDate: TODAY }),
  "crm/staffTravel:listJobOptions": (actor) =>
    actor.query(crm.staffTravel.listJobOptions, { paginationOpts }),
  "crm/staffTravel:listPeople": (actor) =>
    actor.query(crm.staffTravel.listPeople, { paginationOpts }),
  "crm/ticketing:listPnrs": (actor) => actor.query(crm.ticketing.listPnrs, { paginationOpts }),
  "crm/ticketing:listSeatAllocations": (actor) =>
    actor.query(crm.ticketing.listSeatAllocations, { paginationOpts }),
  "crm/ticketing:listTickets": (actor) =>
    actor.query(crm.ticketing.listTickets, { paginationOpts }),
  "crm/travelerFeedback:listResponses": (actor) =>
    actor.query(crm.travelerFeedback.listResponses, { paginationOpts }),
  "crm/travellers:listPage": (actor) => actor.query(crm.travellers.listPage, { paginationOpts }),
  "crm/visa:list": (actor) => actor.query(crm.visa.list, { paginationOpts }),
  "customerConfirmedTrips:listAccountHolderOptions": (actor) =>
    actor.query(customerConfirmedTrips.listAccountHolderOptions, { paginationOpts }),
  "eventPhotoBooth:listAssignableStaff": (actor) =>
    actor.query(eventPhotoBooth.listAssignableStaff, { paginationOpts }),
} satisfies Record<string, (actor: Actor, setup: Setup) => Promise<Page>>;

/** Lists inside one record, opened for a record of each query type. */
const RECORD_LISTS = {
  "crm/fieldPassports:listFieldPassportAccess": (actor, { jobCardId }) =>
    actor.query(crm.fieldPassports.listFieldPassportAccess, { jobCardId, paginationOpts }),
  "crm/fieldSync:listAnnouncements": (actor, { jobCardId }) =>
    actor.query(crm.fieldSync.listAnnouncements, { jobCardId, paginationOpts }),
  "crm/jobCards:listTravelBatches": (actor, { jobCardId }) =>
    actor.query(crm.jobCards.listTravelBatches, { jobCardId, paginationOpts }),
  "crm/proposals:listLinkedQueriesPage": (actor, { proposalId }) =>
    actor.query(crm.proposals.listLinkedQueriesPage, { paginationOpts, proposalId }),
  "crm/queryAttachments:listForQuery": (actor, { queryId }) =>
    actor.query(crm.queryAttachments.listForQuery, { paginationOpts, queryId }),
  "crm/travelerFeedback:listRequests": (actor, { jobCardId }) =>
    actor.query(crm.travelerFeedback.listRequests, { jobCardId, paginationOpts }),
  "crm/travellerChecklists:grid": (actor, { jobCardId }) =>
    actor.query(crm.travellerChecklists.grid, { jobCardId, paginationOpts, today: TODAY }),
  "crm/tripPassports:listFiles": (actor, { jobCardId }) =>
    actor.query(crm.tripPassports.listFiles, { jobCardId, paginationOpts }),
} satisfies Record<string, (actor: Actor, work: Work) => Promise<Page>>;

/** Lists of the person's own records, empty here for everybody. */
const OWN_LISTS = {
  "crm/jobCards:listMyAssignedPage": (actor) =>
    actor.query(crm.jobCards.listMyAssignedPage, { paginationOpts }),
  "crm/staffTravel:listMine": (actor) =>
    actor.query(crm.staffTravel.listMine, { paginationOpts, referenceDate: TODAY }),
  "customerConfirmedTrips:getMyConfirmedTripPackets": (actor) =>
    actor.query(customerConfirmedTrips.getMyConfirmedTripPackets, { paginationOpts }),
} satisfies Record<string, (actor: Actor) => Promise<Page>>;

/** Said to somebody who may not open the list, or this record. */
const REFUSALS = ["FORBIDDEN", "Job Card not found or not assigned to you"];

/** The rows a list gives, "refused", or what it broke on. */
async function outcome(answer: Promise<Page>) {
  try {
    return (await answer).page.length;
  } catch (error) {
    return error instanceof ConvexError && REFUSALS.includes(error.data)
      ? "refused"
      : `broke: ${String(error)}`;
  }
}

/** Generated code, and files that set up the deployment instead of holding functions. */
const SKIPPED_MODULES = /_generated|betterAuth|convex\.config|\.fixture|test\.setup/;

/** What Convex adds to a registered function; its types leave these out. */
type Registered = Partial<{ exportArgs: () => string; isPublic: boolean; isQuery: boolean }>;

const isPagedPublicQuery = ({ exportArgs, isPublic, isQuery }: Registered) =>
  Boolean(isPublic && isQuery) &&
  isRuntimeFunction(exportArgs) &&
  exportArgs().includes('"paginationOpts"');

const isBroken = (result: number | string) => String(result).startsWith("broke");

describe("Paged lists", () => {
  test("none is left out here", async () => {
    const found = await Promise.all(
      Object.entries(modules)
        .filter(([path]) => !SKIPPED_MODULES.test(path))
        .map(async ([path, load]) =>
          Object.entries(fromAny<Record<string, Registered>, unknown>(await load()))
            .filter(([, value]) => isPagedPublicQuery(value))
            .map(([name]) => `${path.slice(2, -3)}:${name}`)
        )
    );
    expect(found.flat().sort()).toEqual(
      [COMPANY_LISTS, RECORD_LISTS, OWN_LISTS].flatMap((lists) => Object.keys(lists)).sort()
    );
  });

  test("every one has records here, which Admin sees", async () => {
    const f = await setup();
    const admin = f.actor("Admin");
    const empty: string[] = [];
    for (const [name, open] of Object.entries(COMPANY_LISTS)) {
      const rows = await outcome(open(admin, f));
      if (!(Number(rows) > 0)) {
        empty.push(`${name}: ${rows}`);
      }
    }
    for (const [name, open] of Object.entries(RECORD_LISTS)) {
      const rows = await outcome(open(admin, f.works[0]));
      if (!(Number(rows) > 0)) {
        empty.push(`${name}: ${rows}`);
      }
    }
    expect(empty).toEqual([]);
  });

  test.each(PEOPLE)("%s: each one answers or refuses, and none breaks", async (key) => {
    const f = await setup();
    const actor = f.actor(key);
    const broken: string[] = [];
    const check = async (name: string, answer: Promise<Page>) => {
      const result = await outcome(answer);
      if (isBroken(result)) {
        broken.push(`${name} ${result}`);
      }
    };
    for (const [name, open] of Object.entries(COMPANY_LISTS)) {
      await check(name, open(actor, f));
    }
    for (const [name, open] of Object.entries(OWN_LISTS)) {
      await check(name, open(actor));
    }
    for (const [name, open] of Object.entries(RECORD_LISTS)) {
      for (const [index, work] of f.works.entries()) {
        await check(`${name} (${QUERY_TYPES[index]})`, open(actor, work));
      }
    }
    expect(broken).toEqual([]);
  });
});
