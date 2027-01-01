import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://expense-handed-back.test";
const PAGE = { cursor: null, numItems: 10 };
type StaffKey = "admin" | "claimant" | "director" | "finance" | "manager" | "ops";

async function setup(options: { owner?: StaffKey; submit?: boolean } = {}) {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const person = (
    name: StaffKey,
    roles: Doc<"staffUsers">["roles"],
    reportsTo?: Id<"staffUsers">
  ) =>
    t.run(async (ctx) => {
      const email = `${name}@expense-handed-back.test`;
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${name}`,
        createdAt: NOW,
        legacyAuthUserId: name,
        status: "linked",
        updatedAt: NOW,
      });
      return await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: name,
        createdAt: NOW,
        email,
        emailNormalized: email,
        name: `Synthetic ${name}`,
        reportingManagerStaffId: reportsTo,
        roles,
        updatedAt: NOW,
      });
    });
  const [managerId, opsId, financeId, adminId, directorId] = await Promise.all([
    person("manager", ["Sales Head"]),
    person("ops", ["Operations"]),
    person("finance", ["Finance"]),
    person("admin", ["Admin"]),
    person("director", ["Directors"]),
  ]);
  const claimantId = await person("claimant", ["Sales"], managerId);
  const jobCardId = await t.run((ctx) =>
    ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
      collaboratorStaffIds: [claimantId, managerId, opsId, financeId, adminId, directorId],
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "synthetic",
      jobCode: "JC-HANDED-BACK-01",
      operationsOwnerId: opsId,
      status: "Open",
      updatedAt: NOW,
    })
  );
  const as = (name: StaffKey) => t.withIdentity({ issuer: ISSUER, subject: name });
  const owner = options.owner ?? "claimant";
  const { id: expenseId } = await as(owner).mutation(api.crm.finance.createExpense, {
    amount: 1250,
    category: "Hotel",
    currency: "INR",
    expenseDate: "2026-11-30",
    jobCardId,
    notes: "Synthetic hotel",
    paidBy: "Employee",
  });
  const submit = () => as(owner).mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
  const manager = (status: "Approved" | "Rejected") =>
    as("manager").mutation(api.crm.finance.decideExpenseManager, {
      decisionNote: "Synthetic reason",
      expenseId,
      status,
    });
  const finance = (status: "Approved" | "Rejected") =>
    as("finance").mutation(api.crm.finance.decideExpenseFinance, {
      decisionNote: "Synthetic reason",
      expenseId,
      reimbursementStatus: status === "Approved" ? "Pending" : "Not Submitted",
      status,
    });
  if (options.submit !== false) {
    await submit();
  }
  return {
    edit: (change: { expenseDate?: string; notes?: string }) =>
      as("claimant").mutation(api.crm.finance.updateExpense, { expenseId, ...change }),
    expenseId,
    finance,
    /** The whole way again: the claimant submits, the manager and Finance approve. */
    goThrough: async () => {
      await submit();
      await manager("Approved");
      await finance("Approved");
    },
    manager,
    requestDetails: async () => {
      const { page } = await as("finance").query(api.crm.approvals.list, { paginationOpts: PAGE });
      const [open] = page.filter((approval) => approval.status === "Pending");
      await as("finance").mutation(api.crm.approvals.decide, {
        approvalId: open?.id ?? "",
        decisionNote: "Which hotel?",
        status: "Needs Info",
      });
    },
    row: (name: StaffKey) => as(name).query(api.crm.finance.getExpenseListRow, { expenseId }),
    stored: () => t.run((ctx) => ctx.db.get("expenseEntries", expenseId)),
    submit,
    t,
  };
}

function expectReviewCleared(expense: Doc<"expenseEntries"> | null) {
  expect(expense?.financeReviewedAt).toBeUndefined();
  expect(expense?.financeReviewedBy).toBeUndefined();
  expect(expense?.financeReviewedByName).toBeUndefined();
  expect(expense?.managerReviewedAt).toBeUndefined();
  expect(expense?.managerReviewedBy).toBeUndefined();
  expect(expense?.managerReviewedByName).toBeUndefined();
}

describe("An expense that comes back to the claimant can be submitted again", () => {
  test("Request Details hands it back, and an answer in the notes is enough", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.requestDetails();
    expect((await lab.row("claimant"))?.submittedForApprovalAt).toBeFalsy();
    expect((await lab.row("finance"))?.canApproveFinance).toBe(false);
    await lab.edit({ notes: "Synthetic hotel in Bali" });
    await lab.goThrough();
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a rejection is cleared by correcting only the date", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.finance("Rejected");
    expect(await lab.row("claimant")).toMatchObject({
      approvalStatus: "Rejected",
      rejectionReason: "Synthetic reason",
    });
    await lab.edit({ expenseDate: "2026-11-29" });
    const row = await lab.row("claimant");
    expect(row).toMatchObject({ approvalStatus: "Pending", rejectionReason: "" });
    expect(row?.submittedForApprovalAt).toBeFalsy();
    await lab.goThrough();
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a manager's rejection too, and saving with nothing changed clears nothing", async () => {
    const lab = await setup();
    await lab.manager("Rejected");
    await lab.edit({ notes: "Synthetic hotel" });
    expect(await lab.row("claimant")).toMatchObject({ approvalStatus: "Rejected" });
    await lab.edit({ notes: "Synthetic hotel, corrected" });
    expect(await lab.row("claimant")).toMatchObject({ approvalStatus: "Pending" });
    await lab.goThrough();
  });

  test("an expense stuck before this rule is freed by any edit", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.t.run(async (ctx) => {
      const [request] = await ctx.db.query("approvalRequests").collect();
      if (request) {
        await ctx.db.patch("approvalRequests", request._id, { status: "Needs Info" });
      }
    });
    await expect(lab.finance("Approved")).rejects.toThrow(
      "what was sent to Finance is out of date"
    );
    await lab.edit({ notes: "Synthetic answer" });
    const freed = await lab.row("claimant");
    expect(freed?.submittedForApprovalAt).toBeFalsy();
    expect(freed?.managerReviewStatus).toBe("Pending");
    const stored = await lab.stored();
    expect(stored?.submittedForApprovalAt).toBeUndefined();
    expect(stored?.approvalVersion).toBe(2);
    await lab.goThrough();
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a note on an expense that is still with the manager or Finance keeps its place", async () => {
    const lab = await setup();
    await lab.edit({ notes: "Synthetic note one" });
    await lab.manager("Approved");
    await lab.edit({ notes: "Synthetic note two" });
    await lab.finance("Approved");
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("only the claimant is offered Submit for approval on a rejected expense", async () => {
    const lab = await setup();
    await lab.manager("Rejected");
    expect(await lab.row("claimant")).toMatchObject({
      approvalStatus: "Rejected",
      canSubmit: true,
    });
    for (const viewer of ["manager", "ops", "finance", "admin", "director"] as const) {
      expect([viewer, await lab.row(viewer)]).toMatchObject([
        viewer,
        { approvalStatus: "Rejected", canSubmit: false },
      ]);
    }
  });

  test("a draft is offered Submit for approval to its claimant only", async () => {
    const lab = await setup({ submit: false });
    expect(await lab.row("claimant")).toMatchObject({ canSubmit: true });
    expect(await lab.row("manager")).toMatchObject({ canSubmit: false });
    expect(await lab.row("ops")).toMatchObject({ canSubmit: false });
  });

  test("submitting again after a manager rejects clears the old manager review and needs the manager again", async () => {
    const lab = await setup();
    await lab.manager("Rejected");
    expect(await lab.stored()).toMatchObject({
      approvalStatus: "Rejected",
      managerReviewedByName: "Synthetic manager",
      managerReviewStatus: "Rejected",
    });
    await lab.submit();
    const resubmitted = await lab.stored();
    expect(resubmitted).toMatchObject({
      approvalStatus: "Pending",
      managerReviewStatus: "Pending",
    });
    expect(resubmitted?.submittedForApprovalAt).toBeTruthy();
    expect(resubmitted?.managerReviewedAt).toBeUndefined();
    expect(resubmitted?.managerReviewedBy).toBeUndefined();
    expect(resubmitted?.managerReviewedByName).toBeUndefined();
    expect(await lab.row("manager")).toMatchObject({ canApproveManager: true });
    await expect(lab.finance("Approved")).rejects.toThrow("Manager approval is required");
    await lab.manager("Approved");
    await lab.finance("Approved");
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("submitting again after Finance rejects clears both old reviewer names and dates", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.finance("Rejected");
    expect(await lab.stored()).toMatchObject({
      approvalStatus: "Rejected",
      financeReviewedByName: "Synthetic finance",
      managerReviewedByName: "Synthetic manager",
    });
    await lab.submit();
    const resubmitted = await lab.stored();
    expect(resubmitted).toMatchObject({
      approvalStatus: "Pending",
      managerReviewStatus: "Pending",
    });
    expect(resubmitted?.submittedForApprovalAt).toBeTruthy();
    expectReviewCleared(resubmitted);
    expect(await lab.row("claimant")).toMatchObject({
      approvalStatus: "Pending",
      financeReviewedAt: null,
      financeReviewedByName: "",
      financeReviewStatus: "Pending",
      managerReviewedAt: null,
      managerReviewedByName: "",
      managerReviewStatus: "Pending",
    });
    expect(await lab.row("manager")).toMatchObject({ canApproveManager: true });
    await expect(lab.finance("Approved")).rejects.toThrow("Manager approval is required");
    await lab.manager("Approved");
    expect(await lab.row("finance")).toMatchObject({
      canApproveFinance: true,
      financeReviewedAt: null,
      financeReviewedByName: "",
      financeReviewStatus: "Pending",
    });
    await lab.finance("Approved");
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("a submitter with no reporting manager is still auto-approved at the manager step", async () => {
    const lab = await setup({ owner: "director", submit: false });
    await lab.submit();
    const first = await lab.stored();
    expect(first).toMatchObject({
      approvalStatus: "Pending",
      financeReviewStatus: "Pending",
      managerReviewedByName: "Synthetic director",
      managerReviewStatus: "Approved",
    });
    expect(first?.managerReviewedAt).toEqual(expect.any(Number));
    expect(first?.managerReviewedBy).toBe(`${ISSUER}|director`);
    await lab.finance("Rejected");
    await lab.submit();
    const resubmitted = await lab.stored();
    expect(resubmitted).toMatchObject({
      approvalStatus: "Pending",
      financeReviewStatus: "Pending",
      managerReviewedByName: "Synthetic director",
      managerReviewStatus: "Approved",
    });
    expect(resubmitted?.managerReviewedBy).toBe(`${ISSUER}|director`);
    expect(resubmitted?.managerReviewedAt).toEqual(expect.any(Number));
    expect(resubmitted?.financeReviewedAt).toBeUndefined();
    expect(resubmitted?.financeReviewedBy).toBeUndefined();
    expect(resubmitted?.financeReviewedByName).toBeUndefined();
    await lab.finance("Approved");
    expect(await lab.row("finance")).toMatchObject({ approvalStatus: "Approved" });
  });

  test("an approved or reimbursed expense cannot be submitted again", async () => {
    const lab = await setup();
    await lab.manager("Approved");
    await lab.finance("Approved");
    await expect(lab.submit()).rejects.toThrow(
      "Approved or reimbursed expenses cannot be submitted again"
    );
    expect(await lab.stored()).toMatchObject({
      approvalStatus: "Approved",
      financeReviewStatus: "Approved",
      managerReviewStatus: "Approved",
      reimbursementStatus: "Pending",
    });
    await lab.t.run((ctx) =>
      ctx.db.patch("expenseEntries", lab.expenseId, { reimbursementStatus: "Reimbursed" })
    );
    await expect(lab.submit()).rejects.toThrow(
      "Approved or reimbursed expenses cannot be submitted again"
    );
    expect(await lab.stored()).toMatchObject({
      approvalStatus: "Approved",
      financeReviewStatus: "Approved",
      managerReviewStatus: "Approved",
      reimbursementStatus: "Reimbursed",
    });
  });
});
