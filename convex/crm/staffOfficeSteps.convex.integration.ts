import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { outcome } from "./groupWrites.fixture";

// Synthetic data only. Steps taken in the office, each followed to what it leaves behind.

const NOW = Date.parse("2026-12-21T06:00:00Z");
const ISSUER = "https://office-steps.test";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const staff = async (
    key: string,
    roles: Doc<"staffUsers">["roles"],
    fields: Partial<Doc<"staffUsers">> = {}
  ) => {
    const email = `${key}@office-steps.test`;
    const authUserId = `${ISSUER}|${key}`;
    const id = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${key}`,
        roles,
        updatedAt: NOW,
        ...fields,
      })
    );
    return {
      actor: t.withIdentity({ email, issuer: ISSUER, subject: key, tokenIdentifier: authUserId }),
      authUserId,
      id,
    };
  };
  const order = (fields: Partial<Doc<"queries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Proposal sent",
        createdAt: NOW,
        createdBy: "someone",
        paxCount: 10,
        queryCode: "Q-1",
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: NOW,
        ...fields,
      })
    );
  const proposal = (fields: Partial<Doc<"proposals">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("proposals", {
        clientName: "Acme",
        createdAt: NOW,
        createdBy: "someone",
        preparedBy: "Synthetic writer",
        proposalCode: "P-1",
        status: "Draft",
        updatedAt: NOW,
        ...fields,
      })
    );
  const bellOf = async (staffId: Id<"staffUsers">) =>
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("notifications").collect();
      return rows.filter((row) => row.recipientStaffId === staffId).map(({ title }) => title);
    });
  return { bellOf, order, proposal, staff, t };
}

describe("who makes the Job Card", () => {
  const CONFIRMED = {
    contractingStatus: "Order Confirmed",
    salesStatus: "Order Confirmed",
  } as const;

  test("Accounts Head gives a confirmed order to an accountant, who is told", async () => {
    const { bellOf, order, staff, t } = setup();
    const head = await staff("head", ["Accounts Head"]);
    const accountant = await staff("accountant", ["Accounts"]);
    const queryId = await order(CONFIRMED);
    await head.actor.mutation(api.crm.queries.assignJobCardCreator, {
      queryId,
      staffId: accountant.id,
    });
    expect(await t.run((ctx) => ctx.db.get("queries", queryId))).toMatchObject({
      jobCardCreatorName: "Synthetic accountant",
      jobCardCreatorStaffId: accountant.id,
      ...CONFIRMED,
    });
    expect(await bellOf(accountant.id)).toEqual(["Job Card assigned"]);
    expect(await bellOf(head.id)).toEqual([]);
  });

  test("an order that is not confirmed waits", async () => {
    const { order, staff, t } = setup();
    const head = await staff("head", ["Accounts Head"]);
    const accountant = await staff("accountant", ["Accounts"]);
    const queryId = await order();
    expect(
      await outcome(
        head.actor.mutation(api.crm.queries.assignJobCardCreator, {
          queryId,
          staffId: accountant.id,
        })
      )
    ).toBe("Assign a Job Card creator only after order confirmation");
    const after = await t.run((ctx) => ctx.db.get("queries", queryId));
    expect(after?.jobCardCreatorStaffId).toBeUndefined();
  });

  test("only someone active in Accounts can be chosen, and only a head chooses", async () => {
    const { order, staff } = setup();
    const head = await staff("head", ["Accounts Head"]);
    const accountant = await staff("accountant", ["Accounts"]);
    const seller = await staff("seller", ["Sales"]);
    const leaver = await staff("leaver", ["Accounts"], { active: false });
    const queryId = await order(CONFIRMED);
    const choose = (by: typeof head, staffId: Id<"staffUsers">) =>
      outcome(by.actor.mutation(api.crm.queries.assignJobCardCreator, { queryId, staffId }));
    expect(await choose(head, seller.id)).toBe("Selected staff member is not in Accounts");
    expect(await choose(head, leaver.id)).toBe("Staff member not found");
    expect(await choose(accountant, accountant.id)).toBe("FORBIDDEN");
  });

  test("the right to make Job Cards is switched on and off by the same heads", async () => {
    const { staff, t } = setup();
    const head = await staff("head", ["Accounts Head"]);
    const accountant = await staff("accountant", ["Accounts"]);
    const seller = await staff("seller", ["Sales"]);
    const set = (by: typeof head, staffId: Id<"staffUsers">, on: boolean) =>
      outcome(by.actor.mutation(api.crm.staff.setJobCardCreatorAccess, { enabled: on, staffId }));
    const enabled = async () =>
      (await t.run((ctx) => ctx.db.get("staffUsers", accountant.id)))?.jobCardCreatorEnabled;
    expect(await set(head, accountant.id, true)).toBe("saved");
    expect(await enabled()).toBe(true);
    expect(await set(accountant, accountant.id, false)).toBe("FORBIDDEN");
    expect(await enabled()).toBe(true);
    expect(await set(head, accountant.id, false)).toBe("saved");
    expect(await enabled()).toBe(false);
    expect(await set(head, seller.id, true)).toBe("Selected staff member is not in Accounts");
  });
});

describe("deleting an order", () => {
  test("a director deletes it with its Contracting assignment, and no other order", async () => {
    const { order, staff, t } = setup();
    const director = await staff("director", ["Directors"]);
    const [queryId, otherId] = [await order(), await order({ queryCode: "Q-2" })];
    await t.run(async (ctx) => {
      await Promise.all(
        [queryId, otherId].map((id) =>
          ctx.db.insert("contractingAssignments", {
            createdAt: NOW,
            createdBy: "someone",
            ownerName: "Synthetic buyer",
            queryId: id,
            status: "Query Received",
            updatedAt: NOW,
          })
        )
      );
    });
    await director.actor.mutation(api.crm.queries.remove, { queryId });
    const left = await t.run(async (ctx) => ({
      assignments: (await ctx.db.query("contractingAssignments").collect()).map((r) => r.queryId),
      queries: (await ctx.db.query("queries").collect()).map((r) => r._id),
    }));
    expect(left).toEqual({ assignments: [otherId], queries: [otherId] });
  });

  test("an order with a proposal or a Job Card stays", async () => {
    const { order, proposal, staff, t } = setup();
    const director = await staff("director", ["Directors"]);
    const queryId = await order();
    await proposal({ queryId });
    const remove = () => outcome(director.actor.mutation(api.crm.queries.remove, { queryId }));
    expect(await remove()).toBe(
      "Cannot delete Q-1 because it has linked proposals. Delete or unlink those records first."
    );
    await t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 10,
        createdAt: NOW,
        createdBy: "someone",
        jobCode: "JC-1",
        queryId,
        queryType: "MICE",
        status: "Open",
        updatedAt: NOW,
      })
    );
    expect(await remove()).toBe(
      "Cannot delete Q-1 because it has linked proposals and job cards. Delete or unlink those records first."
    );
    expect(await t.run((ctx) => ctx.db.get("queries", queryId))).not.toBeNull();
  });

  test("Sales cannot delete one, their own included", async () => {
    const { order, staff } = setup();
    const seller = await staff("seller", ["Sales Head"]);
    const queryId = await order({ createdBy: seller.authUserId, salesOwnerId: seller.id });
    expect(await outcome(seller.actor.mutation(api.crm.queries.remove, { queryId }))).toBe(
      "Only Admin or Directors can delete queries"
    );
  });
});

describe("sharing a proposal", () => {
  test("a colleague is added once and told, and can be taken off again", async () => {
    const { bellOf, proposal, staff, t } = setup();
    const admin = await staff("admin", ["Admin"]);
    const first = await staff("first", ["Contracting"]);
    const second = await staff("second", ["Contracting"]);
    const proposalId = await proposal({ collaboratorStaffIds: [first.id] });
    const sharedWith = async () =>
      (await t.run((ctx) => ctx.db.get("proposals", proposalId)))?.collaboratorStaffIds;
    const add = () =>
      admin.actor.mutation(api.crm.proposals.addCollaborator, { proposalId, staffId: second.id });
    await add();
    expect(await sharedWith()).toEqual([first.id, second.id]);
    expect(await bellOf(second.id)).toEqual(["Proposal access shared"]);
    expect(await bellOf(first.id)).toEqual([]);
    await add();
    expect(await sharedWith()).toEqual([first.id, second.id]);
    await admin.actor.mutation(api.crm.proposals.removeCollaborator, {
      proposalId,
      staffId: first.id,
    });
    expect(await sharedWith()).toEqual([second.id]);
  });

  test("adding the same colleague again later does not tell them twice", async () => {
    const { bellOf, proposal, staff } = setup();
    const admin = await staff("admin", ["Admin"]);
    const colleague = await staff("colleague", ["Contracting"]);
    const proposalId = await proposal();
    const add = () =>
      admin.actor.mutation(api.crm.proposals.addCollaborator, {
        proposalId,
        staffId: colleague.id,
      });
    await add();
    vi.setSystemTime(NOW + 1000);
    await add();
    expect(await bellOf(colleague.id)).toEqual(["Proposal access shared"]);
  });

  test("sharing a Job Card again with the same colleague does not tell them twice", async () => {
    const { bellOf, staff, t } = setup();
    const admin = await staff("admin", ["Admin"]);
    const colleague = await staff("colleague", ["Operations"]);
    const jobCardId = await t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 10,
        createdAt: NOW,
        createdBy: "someone",
        jobCode: "JC-1",
        status: "Open",
        updatedAt: NOW,
      })
    );
    const add = () =>
      admin.actor.mutation(api.crm.jobCards.addCollaborator, { jobCardId, staffId: colleague.id });
    await add();
    vi.setSystemTime(NOW + 1000);
    await add();
    expect(await bellOf(colleague.id)).toEqual(["Job Card access shared"]);
  });

  test("someone without a hand in the proposal cannot add or remove collaborators", async () => {
    const { proposal, staff, t } = setup();
    const first = await staff("first", ["Contracting"]);
    const colleague = await staff("colleague", ["Contracting"]);
    const seller = await staff("seller", ["Sales"]);
    const outsider = await staff("outsider", ["Contracting"]);
    const proposalId = await proposal({ collaboratorStaffIds: [first.id] });
    const sharedWith = async () =>
      (await t.run((ctx) => ctx.db.get("proposals", proposalId)))?.collaboratorStaffIds;
    const add = (by: typeof seller, staffId: Id<"staffUsers">) =>
      outcome(by.actor.mutation(api.crm.proposals.addCollaborator, { proposalId, staffId }));
    const remove = (by: typeof seller, staffId: Id<"staffUsers">) =>
      outcome(by.actor.mutation(api.crm.proposals.removeCollaborator, { proposalId, staffId }));
    expect(await add(seller, colleague.id)).toBe("FORBIDDEN");
    expect(await add(outsider, colleague.id)).toBe("FORBIDDEN");
    expect(await sharedWith()).toEqual([first.id]);
    expect(await remove(seller, first.id)).toBe("FORBIDDEN");
    expect(await remove(outsider, first.id)).toBe("FORBIDDEN");
    expect(await sharedWith()).toEqual([first.id]);
  });

  test("a colleague who left cannot be added", async () => {
    const { proposal, staff } = setup();
    const admin = await staff("admin", ["Admin"]);
    const leaver = await staff("leaver", ["Contracting"], { active: false });
    const proposalId = await proposal();
    expect(
      await outcome(
        admin.actor.mutation(api.crm.proposals.addCollaborator, { proposalId, staffId: leaver.id })
      )
    ).toBe("Staff member not found");
  });
});

describe("deciding an expense", () => {
  async function submitted() {
    const h = setup();
    const manager = await h.staff("manager", ["Sales Head"]);
    const finance = await h.staff("finance", ["Finance"]);
    const seller = await h.staff("seller", ["Sales"], { reportingManagerStaffId: manager.id });
    const { id: expenseId } = await seller.actor.mutation(api.crm.finance.createExpense, {
      amount: 900,
      category: "Meals",
      expenseDate: "2026-12-20",
      paidBy: "Employee",
    });
    await seller.actor.mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
    const state = () =>
      h.t.run(async (ctx) => ({
        expense: await ctx.db.get("expenseEntries", expenseId),
        requests: await ctx.db.query("approvalRequests").collect(),
      }));
    const setStatus = (
      approvalStatus: "Approved" | "Rejected",
      reimbursementStatus: "Not Submitted" | "Pending" | "Reimbursed"
    ) =>
      outcome(
        finance.actor.mutation(api.crm.finance.updateExpenseStatus, {
          approvalStatus,
          expenseId,
          reimbursementStatus,
        })
      );
    const managerApproves = () =>
      manager.actor.mutation(api.crm.finance.decideExpenseManager, {
        expenseId,
        status: "Approved",
      });
    return { ...h, expenseId, finance, managerApproves, setStatus, state };
  }

  test("Finance waits for the manager", async () => {
    const { setStatus, state } = await submitted();
    expect(await setStatus("Approved", "Pending")).toBe(
      "Manager approval is required before Finance approval"
    );
    expect((await state()).expense?.approvalStatus).toBe("Pending");
  });

  test("Finance's approval closes the request with it", async () => {
    const { finance, managerApproves, setStatus, state } = await submitted();
    await managerApproves();
    expect(await setStatus("Approved", "Pending")).toBe("saved");
    const { expense, requests } = await state();
    expect(expense).toMatchObject({
      approvalStatus: "Approved",
      financeReviewedBy: finance.authUserId,
      financeReviewStatus: "Approved",
      reimbursementStatus: "Pending",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ decidedBy: finance.authUserId, status: "Approved" });
  });

  test("a rejected expense cannot be paid back", async () => {
    const { managerApproves, setStatus, state } = await submitted();
    await managerApproves();
    expect(await setStatus("Rejected", "Reimbursed")).toBe(
      "Invalid expense lifecycle: Rejected expenses cannot be Reimbursed"
    );
    expect((await state()).expense?.approvalStatus).toBe("Pending");
  });

  test("deleting a decided request leaves the expense as decided", async () => {
    const { finance, managerApproves, setStatus, state } = await submitted();
    await managerApproves();
    await setStatus("Approved", "Pending");
    const before = await state();
    await finance.actor.mutation(api.crm.approvals.remove, {
      approvalId: String(before.requests[0]?._id),
    });
    const after = await state();
    expect(after.requests).toEqual([]);
    expect(after.expense).toEqual(before.expense);
  });

  test("someone who cannot approve cannot delete a request", async () => {
    const { managerApproves, staff, state } = await submitted();
    await managerApproves();
    const other = await staff("other", ["Operations"]);
    const approvalId = String((await state()).requests[0]?._id);
    expect(await outcome(other.actor.mutation(api.crm.approvals.remove, { approvalId }))).toBe(
      "FORBIDDEN"
    );
    expect((await state()).requests).toHaveLength(1);
  });
});

describe("offices", () => {
  test("a new office is tidied, open and on the record", async () => {
    const { staff, t } = setup();
    const admin = await staff("admin", ["Admin"]);
    const officeId = await admin.actor.mutation(api.crm.officeCheckInAdmin.createOffice, {
      city: " Delhi ",
      code: " del-1 ",
      name: " Delhi office ",
    });
    const { audit, office } = await t.run(async (ctx) => ({
      audit: await ctx.db.query("officeCheckInAudit").collect(),
      office: await ctx.db.get("offices", officeId),
    }));
    expect(office).toMatchObject({
      active: true,
      city: "Delhi",
      code: "DEL-1",
      name: "Delhi office",
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      actorName: "Synthetic admin",
      kind: "office_created",
      officeId,
    });
  });

  test("a code is used once, whatever its capitals, and must be a code", async () => {
    const { staff, t } = setup();
    const admin = await staff("admin", ["Admin"]);
    const seller = await staff("seller", ["Sales"]);
    const create = (by: typeof admin, code: string, name = "An office") =>
      outcome(by.actor.mutation(api.crm.officeCheckInAdmin.createOffice, { code, name }));
    const badCode = "Use a 2-12 character code (letters, digits, dashes) and a name.";
    expect(await create(admin, "DEL")).toBe("saved");
    expect(await create(admin, "del")).toBe("An office with this code already exists.");
    expect(await create(admin, "D")).toBe(badCode);
    expect(await create(admin, "DEL 2")).toBe(badCode);
    expect(await create(admin, "BOM", " ")).toBe(badCode);
    expect(await create(seller, "BOM")).toBe("FORBIDDEN");
    expect(await t.run((ctx) => ctx.db.query("offices").collect())).toHaveLength(1);
  });
});

describe("saved views", () => {
  const VIEW = {
    filterState: { status: "Open" },
    name: " My open orders ",
    pathname: "/portal/queries",
    view: "queries",
  };
  const { create, listForPortal, remove, update } = api.crm.savedViews;
  type Member = Awaited<ReturnType<ReturnType<typeof setup>["staff"]>>;
  const namesFor = async (who: Member) =>
    (await who.actor.query(listForPortal, {})).map(({ name }) => name);

  test("a private view is its owner's alone", async () => {
    const { staff } = setup();
    const owner = await staff("owner", ["Sales"]);
    const colleague = await staff("colleague", ["Sales"]);
    const { id } = await owner.actor.mutation(create, VIEW);
    expect(await namesFor(owner)).toEqual(["My open orders"]);
    expect(await namesFor(colleague)).toEqual([]);
    const change = { name: "Taken", savedViewId: id };
    expect(await outcome(colleague.actor.mutation(update, change))).toBe("FORBIDDEN");
    expect(await outcome(colleague.actor.mutation(remove, { savedViewId: id }))).toBe("FORBIDDEN");
    await owner.actor.mutation(update, { isFavorite: true, name: "Renamed", savedViewId: id });
    expect(await owner.actor.query(listForPortal, {})).toMatchObject([
      { canMutate: true, filterState: VIEW.filterState, isFavorite: true, name: "Renamed" },
    ]);
    await owner.actor.mutation(remove, { savedViewId: id });
    expect(await namesFor(owner)).toEqual([]);
  });

  test("a shared view reaches that role, and only a manager of staff changes it", async () => {
    const { staff } = setup();
    const admin = await staff("admin", ["Admin"]);
    const seller = await staff("seller", ["Sales"]);
    const buyer = await staff("buyer", ["Contracting"]);
    const shared = { ...VIEW, sharedRole: "Sales" };
    expect(await outcome(seller.actor.mutation(create, shared))).toBe("FORBIDDEN");
    const { id } = await admin.actor.mutation(create, shared);
    expect(await namesFor(seller)).toEqual(["My open orders"]);
    expect(await namesFor(buyer)).toEqual([]);
    expect(await seller.actor.query(listForPortal, {})).toMatchObject([{ canMutate: false }]);
    expect(await outcome(seller.actor.mutation(remove, { savedViewId: id }))).toBe("FORBIDDEN");
    await admin.actor.mutation(update, { savedViewId: id, sharedRole: null });
    expect(await namesFor(seller)).toEqual([]);
    expect(await namesFor(admin)).toEqual(["My open orders"]);
  });

  test("a view opens a page of the portal and nothing else", async () => {
    const { staff } = setup();
    const owner = await staff("owner", ["Sales"]);
    const save = (pathname: string) => outcome(owner.actor.mutation(create, { ...VIEW, pathname }));
    const refused = [
      "https://example.invalid/portal",
      "//example.invalid",
      "/portalish",
      "/portal/../admin",
      "/portal/%2e%2e/admin",
      "/portal?next=elsewhere",
      "/portal\\elsewhere",
      "",
    ];
    const answers = await Promise.all(refused.map(save));
    expect(new Set(answers)).toEqual(new Set(["Saved view must point to an internal portal path"]));
    expect(await namesFor(owner)).toEqual([]);
    expect(await save("/portal")).toBe("saved");
  });

  test("a view needs a name of up to 80 characters", async () => {
    const { staff } = setup();
    const owner = await staff("owner", ["Sales"]);
    const save = (name: string) => outcome(owner.actor.mutation(create, { ...VIEW, name }));
    expect(await save("  ")).toBe("Saved view name is required");
    expect(await save("x".repeat(81))).toBe("Saved view name must be 80 characters or fewer");
    expect(await save("x".repeat(80))).toBe("saved");
  });
});
