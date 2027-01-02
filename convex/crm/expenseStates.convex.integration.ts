// biome-ignore-all lint/performance/noAwaitInLoops: each step acts on the expense the last one left.
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/**
 * Everything a person can do to an expense, in a random order that is the same each time. After each
 * step its fields must still mean one thing. `EXPENSE_WALKS` tries more of them. Synthetic data only.
 */
const WALKS = Number(process.env.EXPENSE_WALKS ?? 40);
const STEPS = 30;
const ISSUER = "https://expense-states.test";
const { approvals, finance } = api.crm;

/** The one state these fields say, or null when they contradict each other. */
function stateOf(e: Doc<"expenseEntries">) {
  const sent = Boolean(e.submittedForApprovalAt);
  const byManager = Boolean(e.managerReviewedBy);
  const byFinance = Boolean(e.financeReviewedBy);
  const why = Boolean(e.rejectionReason);
  const asked = Boolean(e.managerApproverStaffId);
  const kept = e.managerApprovedVersion !== undefined;
  const manager = e.managerReviewStatus;
  const states = {
    approved:
      e.approvalStatus === "Approved" &&
      e.reimbursementStatus !== "Not Submitted" &&
      e.financeReviewStatus === "Approved" &&
      manager === "Approved" &&
      sent &&
      byManager &&
      kept &&
      byFinance &&
      !why,
    draft:
      e.approvalStatus === "Pending" &&
      e.reimbursementStatus === "Not Submitted" &&
      !(sent || asked || byManager || kept || byFinance || why),
    rejectedByFinance:
      e.approvalStatus === "Rejected" &&
      e.reimbursementStatus === "Not Submitted" &&
      e.financeReviewStatus === "Rejected" &&
      manager === "Approved" &&
      sent &&
      byManager &&
      byFinance &&
      why,
    rejectedByManager:
      e.approvalStatus === "Rejected" &&
      e.reimbursementStatus === "Not Submitted" &&
      manager === "Rejected" &&
      sent &&
      byManager &&
      !byFinance &&
      why,
    withFinance:
      e.approvalStatus === "Pending" &&
      e.reimbursementStatus === "Pending" &&
      manager === "Approved" &&
      sent &&
      byManager &&
      kept &&
      !(byFinance || why),
    withManager:
      e.approvalStatus === "Pending" &&
      e.reimbursementStatus === "Pending" &&
      manager === "Pending" &&
      sent &&
      asked &&
      !(byManager || kept || byFinance || why),
  };
  return Object.entries(states).find(([, holds]) => holds)?.[0] ?? null;
}

function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

async function walk(seed: number) {
  const random = randomFrom(seed);
  const pick = <Item>(items: readonly Item[]) => items[Math.floor(random() * items.length)];
  const t = convexTest({ modules, schema });
  const person = (
    name: string,
    roles: Doc<"staffUsers">["roles"],
    reportingManagerStaffId?: Id<"staffUsers">
  ) =>
    t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${name}`,
        createdAt: 1,
        email: `${name}@expense-states.test`,
        emailNormalized: `${name}@expense-states.test`,
        name,
        reportingManagerStaffId,
        roles,
        updatedAt: 1,
      })
    );
  const as = (name: string) =>
    t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: `${ISSUER}|${name}` });
  const managerId = await person("manager", ["Sales Head"]);
  const isDirector = seed % 4 === 0;
  const claimantId = await person(
    "claimant",
    isDirector ? ["Directors"] : ["Sales"],
    isDirector ? undefined : managerId
  );
  await person("finance", ["Finance"]);
  await person("admin", ["Admin"]);
  const { id: expenseId } = await as("claimant").mutation(finance.createExpense, {
    amount: 100,
    category: "Hotel",
    paidBy: "Employee",
  });
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["receipt"])));
  const approvalId = async () =>
    (await t.run((ctx) => ctx.db.query("approvalRequests").order("desc").first()))?._id ?? "";
  const byFinance = (
    status: "Approved" | "Rejected",
    reimbursementStatus?: "Not Submitted" | "Pending" | "Reimbursed"
  ) =>
    as("finance").mutation(finance.decideExpenseFinance, {
      decisionNote: "Synthetic",
      expenseId,
      reimbursementStatus,
      status,
    });
  const onApprovals = async (status: "Approved" | "Needs Info" | "Rejected") =>
    as("finance").mutation(approvals.decide, {
      approvalId: await approvalId(),
      decisionNote: "Synthetic",
      status,
    });
  const byManager = (status: "Approved" | "Rejected") =>
    as("manager").mutation(finance.decideExpenseManager, {
      decisionNote: "Synthetic",
      expenseId,
      status,
    });
  const paidBack = (value: boolean) =>
    as("finance").mutation(finance.setExpensePaidBack, { expenseId, paidBack: value });
  const steps: Record<string, () => Promise<unknown>> = {
    amount: () =>
      as("claimant").mutation(finance.updateExpense, {
        amount: Math.ceil(random() * 900),
        expenseId,
      }),
    approvalsAsk: () => onApprovals("Needs Info"),
    approvalsDelete: async () =>
      as("admin").mutation(approvals.remove, { approvalId: await approvalId() }),
    approvalsNo: () => onApprovals("Rejected"),
    approvalsYes: () => onApprovals("Approved"),
    changeManager: () =>
      t.run((ctx) =>
        ctx.db.patch(
          "staffUsers",
          claimantId,
          random() < 0.5
            ? { reportingManagerStaffId: undefined, roles: ["Directors"] }
            : { reportingManagerStaffId: managerId, roles: ["Sales"] }
        )
      ),
    financeAny: () =>
      byFinance(pick(["Approved", "Rejected"]), pick(["Not Submitted", "Pending", "Reimbursed"])),
    financeNo: () => byFinance("Rejected"),
    financeYes: () => byFinance("Approved"),
    managerNo: () => byManager("Rejected"),
    managerYes: () => byManager("Approved"),
    note: () =>
      as("claimant").mutation(finance.updateExpense, { expenseId, notes: String(random()) }),
    notPaidBack: () => paidBack(false),
    paidBack: () => paidBack(true),
    receipt: () =>
      as("claimant").mutation(internal.crm.expenseAttachments.saveExpenseProof, {
        contentDigest: String(random()),
        createdBy: "claimant",
        expenseId,
        fileName: "receipt.pdf",
        mimeType: "application/pdf",
        storageId,
      }),
    submit: () => as("claimant").mutation(finance.submitExpenseForApproval, { expenseId }),
  };
  const seen: string[] = [];
  const path: string[] = [];
  for (let step = 0; step < STEPS; step += 1) {
    const name = pick(Object.keys(steps));
    const isDone = await steps[name]().then(
      () => true,
      () => false
    );
    if (isDone) {
      path.push(name);
      const expense = await t.run((ctx) => ctx.db.get("expenseEntries", expenseId));
      const state = expense && stateOf(expense);
      expect(state, `seed ${seed}: ${path.join(" > ")}`).not.toBeNull();
      seen.push(expense?.reimbursementStatus === "Reimbursed" ? `${state}, paid back` : `${state}`);
    }
  }
  return seen;
}

test("no order of steps gives an expense that contradicts itself", async () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= WALKS; seed += 1) {
    for (const state of await walk(seed)) {
      seen.add(state);
    }
  }
  expect([...seen].sort()).toEqual([
    "approved",
    "approved, paid back",
    "draft",
    "rejectedByFinance",
    "rejectedByManager",
    "withFinance",
    "withManager",
  ]);
}, 60_000);
