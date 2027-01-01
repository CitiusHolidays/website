import type { Doc, Id, TableNames } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import { ALL_ROLES, type StaffRole } from "@convex/crm/lib/rolePolicy";
import {
  proposalLinkedQuerySummary,
  proposalLinkProjection,
} from "@convex/crm/proposalLinkProjection";

/**
 * The people and records the action checks run on: one person per role, and for each of them every
 * way to hold a record crossed with every state a record can be in. Add a state here when a rule
 * starts to depend on it.
 */
export const ISSUER = "https://action-parity.test";
export const NOW = Date.parse("2026-12-21T06:00:00Z");
export const RECORD_KINDS = ["approval", "invoice", "jobCard", "leave", "query"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

type NewRow<Table extends TableNames> = Omit<Doc<Table>, "_creationTime" | "_id">;

export interface Person {
  authUserId: string;
  id: Id<"staffUsers">;
  label: string;
  name: string;
  subject: string;
}

export interface MadeRecord {
  id: string;
  kind: RecordKind;
  /** How the record is held and where it stands, for the message when a check fails. */
  state: string;
}

const EXTERNAL = "External tour manager";
export const PEOPLE = [...ALL_ROLES, EXTERNAL] as const;

const rolesOf = (label: string): StaffRole[] =>
  label === EXTERNAL ? ["Tour Manager"] : ALL_ROLES.filter((role) => role === label);

export async function insertPerson(
  ctx: MutationCtx,
  label: string,
  fields: Partial<NewRow<"staffUsers">> = {},
  roles: StaffRole[] = rolesOf(label)
): Promise<Person> {
  const subject = `auth-${label.replaceAll(" ", "-").toLowerCase()}`;
  const authUserId = `${ISSUER}|${subject}`;
  await ctx.db.insert("authIdentityLinks", {
    canonicalAuthUserId: authUserId,
    createdAt: NOW,
    legacyAuthUserId: subject,
    status: "linked",
    updatedAt: NOW,
  });
  const externalTourManagerProfileId =
    label === EXTERNAL
      ? await ctx.db.insert("externalTourManagerProfiles", {
          active: true,
          createdAt: NOW,
          createdBy: "auth-setup",
          destinations: [],
          email: "guide@example.invalid",
          emailNormalized: "guide@example.invalid",
          experienceSummary: "",
          experienceYears: null,
          name: "Outside Guide",
          phone: "",
          phoneNormalized: "",
          reportedPastTours: null,
          reportedPastToursNote: "",
          reportedPastToursSource: "staff_recorded",
          updatedAt: NOW,
          updatedBy: "auth-setup",
        })
      : undefined;
  const name = `Person ${label}`;
  const id = await ctx.db.insert("staffUsers", {
    active: true,
    authUserId: subject,
    createdAt: NOW,
    email: `${subject}@example.invalid`,
    emailNormalized: `${subject}@example.invalid`,
    employmentStatus: "Confirmed",
    externalTourManagerProfileId,
    joiningDate: "2020-01-01",
    name,
    roles,
    updatedAt: NOW,
    ...fields,
  });
  return { authUserId, id, label, name, subject };
}

export interface Colleagues {
  contracting: Person;
  manager: Person;
  operations: Person;
  someone: Person;
  ticketing: Person;
}

/** Staff the records name when they are not the person's own, and whom the forms can pick. */
export async function insertColleagues(ctx: MutationCtx): Promise<Colleagues> {
  const manager = await insertPerson(ctx, "their manager", {}, ["Directors"]);
  const contracting = await insertPerson(ctx, "a contracting colleague", {}, ["Contracting"]);
  const operations = await insertPerson(ctx, "an operations colleague", {}, ["Operations"]);
  const ticketing = await insertPerson(ctx, "a ticketing colleague", {}, ["Ticketing"]);
  const someone = await insertPerson(ctx, "someone else", { reportingManagerStaffId: manager.id }, [
    "HR",
  ]);
  return { contracting, manager, operations, someone, ticketing };
}

let serial = 0;
const nextNumber = () => {
  serial += 1;
  return String(serial).padStart(5, "0");
};
const stamps = { createdAt: NOW - 86_400_000, updatedAt: NOW - 86_400_000 };

// SAFETY: every table of states is written out in this file, so its keys are the ones of its type.
const keysOf = <States extends object>(states: States) => Object.keys(states) as (keyof States)[];

interface World {
  colleagues: Colleagues;
  ctx: MutationCtx;
  person: Person;
}

const QUERY_STATES = {
  confirmed: {
    contractingStatus: "Order Confirmed",
    salesStatus: "Order Confirmed",
    submittedToContractingAt: NOW,
  },
  "contracting says confirmed": {
    contractingStatus: "Order Confirmed",
    salesStatus: "Proposal in discussion",
    submittedToContractingAt: NOW,
  },
  lost: {
    contractingStatus: "Order Lost",
    leadStage: "Lost",
    salesStatus: "Order Lost",
    submittedToContractingAt: NOW,
  },
  new: { contractingStatus: "Query Received", salesStatus: "Proposal in discussion" },
  "proposal sent": {
    contractingStatus: "Proposal sent",
    salesStatus: "Proposal in discussion",
    submittedToContractingAt: NOW,
  },
  submitted: {
    contractingStatus: "Query Received",
    salesStatus: "Proposal in discussion",
    submittedToContractingAt: NOW,
  },
} as const satisfies Record<string, Partial<NewRow<"queries">>>;
type QueryState = keyof typeof QUERY_STATES;

type QueryHolder = "contracting" | "nobody" | "sales" | "ticketing";

function queryHeldBy(holder: QueryHolder, { colleagues, person }: World) {
  const contracting = holder === "contracting" ? person : colleagues.contracting;
  return {
    contractingOwnerId: holder === "contracting" ? contracting.id : undefined,
    contractingOwnerName: holder === "contracting" ? contracting.name : undefined,
    createdBy: holder === "sales" ? person.authUserId : colleagues.someone.authUserId,
    salesOwnerId: holder === "sales" ? person.authUserId : colleagues.someone.authUserId,
    salesOwnerName: holder === "sales" ? person.name : colleagues.someone.name,
    ticketingOwnerId: holder === "ticketing" ? person.id : undefined,
    ticketingScope: holder === "ticketing" ? ("Domestic" as const) : undefined,
  };
}

async function insertQuery(
  world: World,
  state: QueryState,
  holder: QueryHolder,
  queryType: Doc<"queries">["queryType"]
) {
  const { ctx } = world;
  return await ctx.db.insert("queries", {
    clientName: "Acme",
    destination: "Bali",
    paxCount: 4,
    queryCode: `Q-${nextNumber()}`,
    queryType,
    travelStartDate: "2027-02-01",
    travelType: "Domestic Travel",
    ...queryHeldBy(holder, world),
    ...QUERY_STATES[state],
    ...stamps,
  });
}

const QUERY_HOLDERS: QueryHolder[] = ["nobody", "sales", "contracting", "ticketing"];

async function queryRecords(world: World): Promise<MadeRecord[]> {
  const add = async (
    state: QueryState,
    holder: QueryHolder,
    type: Doc<"queries">["queryType"] = "MICE"
  ) => {
    const id = await insertQuery(world, state, holder, type);
    return { id, kind: "query" as const, state: `${type} query, ${state}, held by ${holder}` };
  };
  const [withProposal, withJob, ...others] = await Promise.all([
    add("submitted", "sales"),
    add("confirmed", "sales"),
    add("new", "sales", "Cement"),
    add("submitted", "contracting", "Cement"),
    add("confirmed", "nobody", "Cement"),
    ...keysOf(QUERY_STATES).flatMap((state) => QUERY_HOLDERS.map((holder) => add(state, holder))),
  ]);
  await insertProposal(world, withProposal.id);
  await insertJobCard(world, "nobody", "Open", withJob.id);
  return [
    { ...withProposal, state: `${withProposal.state}, with a proposal` },
    { ...withJob, state: `${withJob.state}, with a Job Card` },
    ...others,
  ];
}

async function insertProposal({ colleagues, ctx }: World, queryId: Id<"queries">) {
  const query = await ctx.db.get("queries", queryId);
  if (!query) {
    throw new Error("The query of a proposal comes first");
  }
  const proposalId = await ctx.db.insert("proposals", {
    clientName: "Acme",
    createdBy: colleagues.someone.authUserId,
    preparedBy: colleagues.someone.name,
    proposalCode: `P-${nextNumber()}`,
    queryId,
    ...proposalLinkedQuerySummary([query]),
    status: "Draft",
    ...stamps,
  });
  await ctx.db.insert("proposalQueryLinks", {
    ...proposalLinkProjection(query),
    createdAt: NOW,
    createdBy: "auth-setup",
    proposalId,
    queryId,
  });
}

const JOB_HOLDERS = [
  "nobody",
  "creator",
  "operations",
  "contracting",
  "ticketing",
  "collaborator",
  "tour manager",
  "tour manager of one group",
] as const;
type JobHolder = (typeof JOB_HOLDERS)[number];

async function insertJobCard(
  { colleagues, ctx, person }: World,
  holder: JobHolder,
  status: Doc<"jobCards">["status"],
  queryId?: Id<"queries">,
  queryType: Doc<"queries">["queryType"] = "MICE"
) {
  const guides = holder.startsWith("tour manager");
  const external = person.label === EXTERNAL;
  const jobCardId = await ctx.db.insert("jobCards", {
    assignedTourManagerStaffIds: guides && !external ? [person.id] : [],
    clientName: "Acme",
    collaboratorStaffIds: holder === "collaborator" ? [person.id] : [],
    confirmedPax: 4,
    contractingOwnerId: holder === "contracting" ? person.id : undefined,
    createdBy: holder === "creator" ? person.authUserId : colleagues.someone.authUserId,
    externalTourManagerStaffIds: guides && external ? [person.id] : [],
    jobCode: `JC-${nextNumber()}`,
    legacyTourManagerNames: [],
    operationsOwnerId: holder === "operations" ? person.id : colleagues.operations.id,
    queryId,
    queryType,
    status,
    ticketingOwnerId: holder === "ticketing" ? person.id : undefined,
    travelStartDate: "2027-02-01",
    ...stamps,
  });
  if (guides) {
    const travelBatchId =
      holder === "tour manager of one group"
        ? await ctx.db.insert("travelBatches", {
            batchCode: "A",
            batchReference: `G-${nextNumber()}`,
            confirmedPax: 2,
            createdBy: "auth-setup",
            jobCardId,
            status: "Open",
            ...stamps,
          })
        : undefined;
    await ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdBy: "auth-setup",
      jobCardId,
      name: person.name,
      staffId: person.id,
      status: "Assigned",
      travelBatchId,
      ...stamps,
    });
  }
  return jobCardId;
}

type LinkStatus = Doc<"paymentLinks">["status"];

async function insertPaymentLink(
  { ctx }: World,
  jobCardId: Id<"jobCards">,
  invoiceId: Id<"invoices">,
  status: LinkStatus
) {
  const code = nextNumber();
  await ctx.db.insert("paymentLinks", {
    amountMinor: 10_000,
    clientRequestId: `request-${code}`,
    createAttempts: 1,
    createdByName: "Someone",
    customerName: "Acme",
    expiresAt: NOW + 86_400_000,
    idempotencyKey: `key-${code}`,
    invoiceId,
    jobCardId,
    lastAttemptAt: NOW,
    linkId: `link-${code}`,
    notifyEmail: false,
    notifySms: false,
    phoneEnding: "0000",
    purpose: "Trip",
    receivedMinor: 0,
    refundedMinor: 0,
    status,
    ...stamps,
  });
}

async function insertInvoice({ ctx }: World, jobCardId: Id<"jobCards">) {
  return await ctx.db.insert("invoices", {
    balanceAmount: 100,
    createdBy: "auth-setup",
    expectedAmount: 100,
    hasOutstandingBalance: true,
    invoiceNumber: `INV-${nextNumber()}`,
    jobCardId,
    receivedAmount: 0,
    status: "Generated",
    ...stamps,
  });
}

const LINK_STATUSES = ["active", "paid"] as const;

async function jobCardRecords(world: World): Promise<MadeRecord[]> {
  const add = async (
    state: string,
    holder: JobHolder,
    status: Doc<"jobCards">["status"] = "Open",
    ...query: [Id<"queries">?, Doc<"queries">["queryType"]?]
  ) => {
    const id = await insertJobCard(world, holder, status, ...query);
    return { id, kind: "jobCard" as const, state };
  };
  const ownQuery = await insertQuery(world, "confirmed", "sales", "MICE");
  const plain = await Promise.all([
    ...JOB_HOLDERS.map((holder) => add(`open Job Card, ${holder}`, holder)),
    ...(["In Operations", "Ready for Departure", "On Tour", "Closed"] as const).map((status) =>
      add(`${status} Job Card, operations`, "operations", status)
    ),
    add("open Cement Job Card", "nobody", "Open", undefined, "Cement"),
    add("Job Card of the person's own query", "nobody", "Open", ownQuery),
  ]);
  const paid = await Promise.all(
    LINK_STATUSES.map(async (status) => {
      const made = await add(`Job Card with a payment link that is ${status}`, "operations");
      await insertPaymentLink(world, made.id, await insertInvoice(world, made.id), status);
      return made;
    })
  );
  return [...plain, ...paid];
}

async function invoiceRecords(world: World): Promise<MadeRecord[]> {
  const add = async (state: string, jobCardId: Id<"jobCards">, link?: LinkStatus) => {
    const id = await insertInvoice(world, jobCardId);
    if (link) {
      await insertPaymentLink(world, jobCardId, id, link);
    }
    return { id, kind: "invoice" as const, state };
  };
  const holders = ["nobody", "operations", "tour manager", "tour manager of one group"] as const;
  const cement = await insertJobCard(world, "nobody", "Open", undefined, "Cement");
  return await Promise.all([
    ...holders.map(async (holder) =>
      add(`invoice of a Job Card, ${holder}`, await insertJobCard(world, holder, "Open"))
    ),
    ...LINK_STATUSES.map(async (status) =>
      add(
        `invoice with a payment link that is ${status}`,
        await insertJobCard(world, "nobody", "Open"),
        status
      )
    ),
    add("invoice of a Cement Job Card", cement),
  ]);
}

const LEAVE_STATES = {
  approved: {
    finalReviewStatus: "Approved",
    headReviewStatus: "Approved",
    hrReviewStatus: "Approved",
    status: "Approved",
  },
  "final authority's turn": {
    finalReviewStatus: "Pending",
    headReviewStatus: "Approved",
    status: "Pending",
  },
  "HR's turn": { finalReviewStatus: "Approved", headReviewStatus: "Approved", status: "Pending" },
  new: { headReviewStatus: "Pending", status: "Pending" },
  rejected: { headReviewStatus: "Rejected", status: "Rejected" },
} as const satisfies Record<string, Partial<NewRow<"staffLeaveRecords">>>;

/** Every leave has its own days: two requests for one day are refused for another reason. */
function leaveDay(index: number) {
  return new Date(Date.UTC(2027, 0, 4 + index * 3)).toISOString().slice(0, 10);
}

async function leaveRecords({ colleagues, ctx, person }: World): Promise<MadeRecord[]> {
  const { manager, operations, someone } = colleagues;
  const holders: { final?: Person; head: Person; of: Person; whose: string }[] = [
    { head: person, of: someone, whose: "a colleague's, the person approves first" },
    { final: person, head: manager, of: someone, whose: "a colleague's, the person approves last" },
    { final: operations, head: manager, of: someone, whose: "a colleague's, others approve" },
    { head: manager, of: person, whose: "their own" },
    { head: person, of: person, whose: "their own, they approve first" },
  ];
  const wanted = holders.flatMap((holder) =>
    keysOf(LEAVE_STATES).map((state) => ({ ...holder, state }))
  );
  return await Promise.all(
    wanted.map(async ({ final, head, of, state, whose }, index) => {
      const day = leaveDay(index);
      const id = await ctx.db.insert("staffLeaveRecords", {
        createdBy: of.authUserId,
        endDate: day,
        finalAuthorityStaffId: final?.id,
        headApproverStaffId: head.id,
        hrReviewStatus: "Pending",
        leaveType: "Leave Without Pay",
        reason: "Family",
        staffId: of.id,
        startDate: day,
        ...LEAVE_STATES[state],
        ...stamps,
      });
      return { id, kind: "leave" as const, state: `${state} leave, ${whose}` };
    })
  );
}

/** An expense the manager approved, and the request that asks Finance about it. */
async function insertApproval(
  { colleagues, ctx }: World,
  status: "Approved" | "Pending" | "Rejected",
  { creator, jobCardId }: { creator: Person; jobCardId?: Id<"jobCards"> }
) {
  const expenseId = await ctx.db.insert("expenseEntries", {
    amount: 100,
    approvalStatus: status,
    approvalVersion: 1,
    category: "Meals",
    createdBy: creator.authUserId,
    expenseDate: "2026-12-20",
    financeReviewStatus: status,
    jobCardId,
    managerApprovedProofDigest: "",
    managerApprovedVersion: 1,
    managerApproverStaffId: colleagues.manager.id,
    managerReviewStatus: "Approved",
    paidBy: "Cash",
    proofDigest: "",
    reimbursementStatus: status === "Rejected" ? "Not Submitted" : "Pending",
    submittedForApprovalAt: NOW,
    ...stamps,
  });
  return await ctx.db.insert("approvalRequests", {
    amount: 100,
    entityId: expenseId,
    entityType: "expense",
    expenseVersion: 1,
    proofDigest: "",
    requestCode: `APR-${nextNumber()}`,
    requestedBy: creator.authUserId,
    status,
    summary: "Meals",
    type: "Expense",
    ...stamps,
  });
}

async function approvalRecords(world: World): Promise<MadeRecord[]> {
  const { colleagues, person } = world;
  const { someone } = colleagues;
  const add = async (
    state: string,
    status: Parameters<typeof insertApproval>[1],
    asked: Parameters<typeof insertApproval>[2]
  ) => ({
    id: await insertApproval(world, status, asked),
    kind: "approval" as const,
    state,
  });
  const jobCardId = await insertJobCard(world, "tour manager of one group", "On Tour");
  return await Promise.all([
    add("open request", "Pending", { creator: someone }),
    add("their own open request", "Pending", { creator: person }),
    add("open request for a trip they guide one group of", "Pending", {
      creator: someone,
      jobCardId,
    }),
    add("approved request", "Approved", { creator: someone }),
    add("rejected request", "Rejected", { creator: someone }),
  ]);
}

const MAKERS = {
  approval: approvalRecords,
  invoice: invoiceRecords,
  jobCard: jobCardRecords,
  leave: leaveRecords,
  query: queryRecords,
} satisfies Record<RecordKind, (world: World) => Promise<MadeRecord[]>>;

export async function insertRecords(kind: RecordKind, world: World) {
  return await MAKERS[kind](world);
}
