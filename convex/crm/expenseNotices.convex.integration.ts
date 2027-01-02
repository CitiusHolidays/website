import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/**
 * Who hears of Finance's decision, and in which words, for each of the two pages it is made on. The
 * lists were written by the website as it was on 1 January 2027, before both pages shared one module.
 * A difference needs the owner first. Synthetic data only.
 */
const ISSUER = "https://expense-notices.test";
type Status = "Approved" | "Needs Info" | "Rejected";

beforeEach(() => {
  // Nothing scheduled runs, so the email queue keeps what each step put there.
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2027-01-01T06:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function withFinance() {
  const t = convexTest({ modules, schema });
  const person = (
    name: string,
    role: Doc<"staffUsers">["roles"][number],
    fields: Partial<Doc<"staffUsers">> = {}
  ) =>
    t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${name}`,
        createdAt: 1,
        email: `${name}@example.invalid`,
        emailAlertRoles: [role],
        emailNormalized: `${name}@example.invalid`,
        name,
        roles: [role],
        updatedAt: 1,
        ...fields,
      })
    );
  const managerId: Id<"staffUsers"> = await person("manager", "Sales Head");
  await person("claimant", "Sales", { reportingManagerStaffId: managerId });
  await person("finance", "Finance");
  await person("director", "Directors");
  const as = (name: string) =>
    t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: `${ISSUER}|${name}` });
  const { finance } = api.crm;
  const { id: expenseId } = await as("claimant").mutation(finance.createExpense, {
    amount: 1250,
    category: "Hotel",
    paidBy: "Employee",
  });
  await as("claimant").mutation(finance.submitExpenseForApproval, { expenseId });
  await as("manager").mutation(finance.decideExpenseManager, { expenseId, status: "Approved" });
  const told = () =>
    t.run(async (ctx) => {
      const [people, bells, emails, history] = await Promise.all([
        ctx.db.query("staffUsers").collect(),
        ctx.db.query("notifications").collect(),
        ctx.db.query("notificationEmailOutbox").collect(),
        ctx.db.query("activityLogs").collect(),
      ]);
      const staff = new Map(people.map(({ _id, name }) => [String(_id), name]));
      return {
        bells: bells.map(({ body, entityType, recipientRole, recipientStaffId, title }) =>
          [staff.get(String(recipientStaffId)) ?? recipientRole, entityType, title, body].join(
            " | "
          )
        ),
        emails: emails.map(({ body, entityType, recipient, title }) =>
          [recipient, entityType, title, body].join(" | ")
        ),
        history: history.map(({ action, actorName, entityType, message }) =>
          [actorName, entityType, action, message].join(" | ")
        ),
      };
    });
  /** The request as it is closed, and the records whose figures are counted again. */
  const closed = () =>
    t.run(async (ctx) => {
      const [requests, jobs] = await Promise.all([
        ctx.db.query("approvalRequests").collect(),
        ctx.db.system.query("_scheduled_functions").collect(),
      ]);
      return {
        counted: jobs.flatMap(({ args, name }) =>
          name.endsWith("enqueueDirtySources") ? [String(args[0].sourceType)] : []
        ),
        requests: requests.map(({ decidedByName, decisionNote, status }) =>
          [decidedByName, status, decisionNote].join(" | ")
        ),
      };
    });
  return { as, closed, expenseId, t, told };
}

/** What the decision adds to what was there before it. */
async function after(from: "Approvals" | "Expenses", status: Status) {
  const { as, closed, expenseId, t, told } = await withFinance();
  const before = await told();
  const countedBefore = (await closed()).counted.length;
  const decisionNote = status === "Approved" ? undefined : " Which hotel? ";
  if (from === "Approvals") {
    const request = await t.run((ctx) => ctx.db.query("approvalRequests").first());
    await as("finance").mutation(api.crm.approvals.decide, {
      approvalId: request?._id ?? "",
      decisionNote,
      status,
    });
  } else if (status !== "Needs Info") {
    await as("finance").mutation(api.crm.finance.decideExpenseFinance, {
      decisionNote,
      expenseId,
      status,
    });
  }
  const [now, { counted, requests }] = await Promise.all([told(), closed()]);
  return {
    bells: now.bells.slice(before.bells.length),
    counted: counted.slice(countedBefore).sort(),
    emails: now.emails.slice(before.emails.length),
    history: now.history.slice(before.history.length),
    requests,
  };
}

const EXPECTED = [
  {
    from: "Expenses",
    history: "expense | finance_approved | Expense finance review approved",
    said: "expense | Expense approved | Hotel expense was approved by Finance.",
    status: "Approved",
  },
  {
    from: "Expenses",
    history: "expense | finance_rejected | Expense finance review rejected",
    said: "expense | Expense rejected | Hotel expense was rejected by Finance. Reason: Which hotel?",
    status: "Rejected",
  },
  {
    from: "Approvals",
    history: "approval | approved | APR-0001 approved",
    said: "approval | Approval Approved | APR-0001: Hotel expense for INR 1,250",
    status: "Approved",
  },
  {
    from: "Approvals",
    history: "approval | rejected | APR-0001 rejected",
    said: "approval | Approval Rejected | APR-0001: Hotel expense for INR 1,250. Reason: Which hotel?",
    status: "Rejected",
  },
  {
    from: "Approvals",
    history: "approval | needs_info | APR-0001 needs info",
    said: "approval | Approval Needs Info | APR-0001: Hotel expense for INR 1,250. Note: Which hotel?",
    status: "Needs Info",
  },
] as const;

test.each(EXPECTED)(
  "$from, $status: the claimant alone is told, in the words of that page",
  async ({ from, history, said, status }) => {
    expect(await after(from, status)).toEqual({
      bells: [`claimant | ${said}`],
      counted: ["approvalRequests", "expenseEntries"],
      emails: [`claimant@example.invalid | ${said}`],
      history: [`finance | ${history}`],
      requests: [`finance | ${status} | ${status === "Approved" ? "" : "Which hotel?"}`],
    });
  }
);
