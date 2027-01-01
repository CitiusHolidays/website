import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { ALL_ROLES } from "../../../convex/crm/lib/rolePolicy";
import schema from "../../../convex/schema";
import { modules } from "../../../convex/test.setup";
import { jobCardActionVisibility, jobCardHolderActions } from "./jobCardActions";
import { canDecideApprovals, canOpenApprovals, getPermissionsForRoles } from "./permissions";
import { canDeleteQuery } from "./queryDeletionAccess";

// Synthetic data only. The screens show an action to exactly the people the server takes it from.
const ISSUER = "https://shown-as-accepted.test";
type Role = Doc<"staffUsers">["roles"][number];

async function person(role: Role) {
  const t = convexTest({ modules, schema });
  const authUserId = `${ISSUER}|person`;
  const staffId = await t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId,
      createdAt: 1,
      email: "person@shown.test",
      emailNormalized: "person@shown.test",
      name: "Synthetic person",
      roles: [role],
      updatedAt: 1,
    })
  );
  const permissions = getPermissionsForRoles([role]);
  return {
    access: { permissions, roles: [role] },
    actor: t.withIdentity({ issuer: ISSUER, subject: "person", tokenIdentifier: authUserId }),
    has: (permission: string) => permissions.includes(permission),
    query: (queryType: "Cement" | "MICE" = "MICE") =>
      t.run((ctx) =>
        ctx.db.insert("queries", {
          clientName: "Made-up client",
          contractingStatus: "Query Received",
          createdAt: 1,
          createdBy: "someone",
          destination: "Baku",
          leadStage: "Inquiry",
          paxCount: 4,
          queryCode: "Q-1",
          queryType,
          salesStatus: "Proposal in discussion",
          travelType: "International Travel",
          updatedAt: 1,
        })
      ),
    staffId,
    t,
  };
}
type Person = Awaited<ReturnType<typeof person>>;
const taken = (save: Promise<object>) =>
  save.then(
    () => true,
    () => false
  );

const HOLDS = {
  collaborator: (id) => ({ collaboratorStaffIds: [id] }),
  contracting: (id) => ({ contractingOwnerId: id }),
  nobody: () => ({}),
  operations: (id) => ({ operationsOwnerId: id }),
  ticketing: (id) => ({ ticketingOwnerId: id }),
} satisfies Record<string, (id: Id<"staffUsers">) => Partial<Doc<"jobCards">>>;

async function jobCard(
  p: Person,
  fields: Partial<Doc<"jobCards">>,
  queryType: "Cement" | "MICE" = "MICE"
) {
  return await p.t.run((ctx) =>
    ctx.db.insert("jobCards", {
      clientName: "Made-up client",
      confirmedPax: 4,
      createdAt: 1,
      createdBy: "someone",
      jobCode: "JC-1",
      queryType,
      status: "Open",
      updatedAt: 1,
      ...fields,
    })
  );
}

/** The row as the list shows it to this person. Undefined for who has no list, or not this row. */
async function listedRow(p: Person, jobCardId: Id<"jobCards">) {
  const { page } = await p.actor
    .query(api.crm.jobCards.listPage, { paginationOpts: { cursor: null, numItems: 5 } })
    .catch(() => ({ page: [] }));
  return page.find(({ id }) => id === jobCardId);
}

/** Saves both, after the row was read, and holds the answers against what the row offered. */
async function expectAccepted(
  p: Person,
  jobCardId: Id<"jobCards">,
  { edit, moveOn, ...names }: { edit: boolean; moveOn: boolean; part: string; queryType: string }
) {
  const accepted = await Promise.all([
    taken(p.actor.mutation(api.crm.jobCards.update, { destination: "Rome", jobCardId })),
    taken(p.actor.mutation(api.crm.jobCards.updateStatus, { jobCardId, status: "In Operations" })),
  ]);
  expect({ ...names, offered: [edit, moveOn] }).toEqual({ ...names, offered: accepted });
}

describe("Edit and the next step of a Job Card", () => {
  test.each(ALL_ROLES)("%s is shown them where the server takes them", async (role) => {
    const cases = Object.entries(HOLDS).flatMap(([part, fields]) =>
      (["MICE", "Cement"] as const).map((queryType) => ({ fields, part, queryType }))
    );
    // A world each, so they do not meet.
    await Promise.all(
      cases.map(async ({ fields, part, queryType }) => {
        const p = await person(role);
        const jobCardId = await jobCard(p, fields(p.staffId), queryType);
        const row = await listedRow(p, jobCardId);
        const visibility = jobCardActionVisibility(p.access);
        const shown = row ? jobCardHolderActions(row, visibility) : { edit: false, moveOn: false };
        await expectAccepted(p, jobCardId, { part, queryType, ...shown });
        if (row) {
          const { jobCard: opened } = await p.actor.query(api.crm.jobCards.getCommandCenter, {
            jobCardId,
          });
          expect(jobCardHolderActions(opened, visibility)).toEqual(shown);
        }
      })
    );
  });

  test("Operations staff get both on the Job Card they hold, and on no other", async () => {
    const p = await person("Operations");
    await jobCard(p, { jobCode: "JC-MINE", operationsOwnerId: p.staffId });
    await jobCard(p, { jobCode: "JC-LEFT", ticketingOwnerId: p.staffId });
    const { page } = await p.actor.query(api.crm.jobCards.listPage, {
      paginationOpts: { cursor: null, numItems: 5 },
    });
    expect(page.map((row) => [row.jobCode, row.canEdit, row.canMoveOn]).sort()).toEqual([
      ["JC-LEFT", false, false],
      ["JC-MINE", true, true],
    ]);
  });
});

const TAKEN = { editSeries: true, unshare: true };
const REFUSED = { editSeries: false, unshare: false };
const ACCOUNTS_IS_TAKEN = {
  collaborator: TAKEN,
  contracting: TAKEN,
  nobody: REFUSED,
  operations: TAKEN,
  ticketing: REFUSED,
};

/** A Job Card with one series, shared with a colleague. Accounts Head sees it through its order. */
async function sharedSeries(p: Person, fields: Partial<Doc<"jobCards">>) {
  const queryId = await p.query();
  const jobCardId = await jobCard(p, { ...fields, queryId });
  return await p.t.run(async (ctx) => {
    const colleagueId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|colleague`,
      createdAt: 1,
      email: "colleague@shown.test",
      emailNormalized: "colleague@shown.test",
      name: "Synthetic colleague",
      roles: ["Operations"],
      updatedAt: 1,
    });
    await ctx.db.patch("jobCards", jobCardId, {
      collaboratorStaffIds: [...(fields.collaboratorStaffIds ?? []), colleagueId],
    });
    const travelBatchId = await ctx.db.insert("travelBatches", {
      batchCode: "B01",
      batchReference: "JC-1-B01",
      confirmedPax: 2,
      createdAt: 1,
      createdBy: "someone",
      jobCardId,
      status: "Open",
      updatedAt: 1,
    });
    return { colleagueId, jobCardId, travelBatchId };
  });
}

/** Saves both, after the row was read. */
async function seriesAndSharing(p: Person, ids: Awaited<ReturnType<typeof sharedSeries>>) {
  const { colleagueId: staffId, jobCardId, travelBatchId } = ids;
  const { jobCards } = api.crm;
  const [editSeries, unshare] = await Promise.all([
    taken(p.actor.mutation(jobCards.updateTravelBatch, { roomCount: 3, travelBatchId })),
    taken(p.actor.mutation(jobCards.removeCollaborator, { jobCardId, staffId })),
  ]);
  return { editSeries, unshare };
}

describe("Unshare and Edit on a series, for Accounts", () => {
  test.each(["Accounts", "Accounts Head"] as const)(
    "%s is shown them on the Job Cards where the server takes them",
    async (role) => {
      const answers = await Promise.all(
        Object.entries(HOLDS).map(async ([part, fields]) => {
          const p = await person(role);
          const shared = await sharedSeries(p, fields(p.staffId));
          const row = await listedRow(p, shared.jobCardId);
          if (!row) {
            throw new Error(`${role} does not see the Job Card held as ${part}`);
          }
          const may = jobCardHolderActions(row, jobCardActionVisibility(p.access));
          const accepted = await seriesAndSharing(p, shared);
          expect({
            part,
            shown: { editSeries: may.editSeries, unshare: may.unshare },
          }).toEqual({ part, shown: accepted });
          return [part, accepted];
        })
      );
      // Written out: what the server itself answers, so a change there shows here.
      expect(Object.fromEntries(answers)).toEqual(ACCOUNTS_IS_TAKEN);
    }
  );
});

describe("The Finance decision on the Approvals page", () => {
  test.each(ALL_ROLES)("%s is shown it where the server takes it", async (role) => {
    await Promise.all(
      (["office", "trip"] as const).map(async (kind) => {
        const p = await person(role);
        const queryId = await p.query();
        const jobCardId = kind === "trip" ? await jobCard(p, { queryId }) : undefined;
        const approvalId = await p.t.run(async (ctx) => {
          const expenseId = await ctx.db.insert("expenseEntries", {
            amount: 100,
            approvalStatus: "Pending",
            approvalVersion: 1,
            category: "Office",
            createdAt: 1,
            createdBy: "claimant",
            jobCardId,
            managerApprovedProofDigest: "",
            managerApprovedVersion: 1,
            managerReviewStatus: "Approved",
            paidBy: "Employee",
            reimbursementStatus: "Pending",
            submittedForApprovalAt: 1,
            updatedAt: 1,
          });
          return await ctx.db.insert("approvalRequests", {
            createdAt: 1,
            entityId: expenseId,
            entityType: "expense",
            expenseVersion: 1,
            proofDigest: "",
            requestCode: "APR-1",
            requestedBy: "claimant",
            status: "Pending",
            summary: "Office expense",
            type: "Expense",
            updatedAt: 1,
          });
        });
        const { page } = canOpenApprovals(p.has)
          ? await p.actor.query(api.crm.approvals.list, {
              paginationOpts: { cursor: null, numItems: 5 },
            })
          : { page: [] };
        const shown = canDecideApprovals(p.has) && page[0]?.canDecide === true;
        const accepted = await taken(
          p.actor.mutation(api.crm.approvals.decide, { approvalId, status: "Approved" })
        );
        expect({ kind, shown }).toEqual({ kind, shown: accepted });
      })
    );
  });

  test("only Accounts gain the page", () => {
    const readers = ALL_ROLES.filter((role) => {
      const permissions = getPermissionsForRoles([role]);
      return canOpenApprovals((permission: string) => permissions.includes(permission));
    });
    expect([...readers].sort()).toEqual([
      "Accounts",
      "Accounts Head",
      "Admin",
      "Director Cement",
      "Directors",
      "Finance",
      "HR",
    ]);
  });
});

test.each(ALL_ROLES)("%s is shown Delete on a query where the server takes it", async (role) => {
  const p = await person(role);
  const queryId = await p.query("Cement");
  const accepted = await taken(p.actor.mutation(api.crm.queries.remove, { queryId }));
  expect(canDeleteQuery(p.access)).toBe(accepted);
});

test("the proposal list names the Job Cards opened from it, and none where there is none", async () => {
  const p = await person("Contracting Head");
  const queryId = await p.query();
  const make = (clientName: string) =>
    p.actor.mutation(api.crm.proposals.create, { clientName, queryIds: [queryId] });
  const { id: proposalId } = await make("Opened");
  await make("Not opened");
  await jobCard(p, { proposalId, queryId });
  const { page } = await p.actor.query(api.crm.proposals.listPage, {
    paginationOpts: { cursor: null, numItems: 5 },
  });
  expect(page.map((row) => row.jobCodes).sort()).toEqual([[], ["JC-1"]]);
});
