import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
const NOW = Date.parse("2026-12-01T06:00:00Z");
const ISSUER = "https://expense-submission.test";
type Role = Doc<"staffUsers">["roles"][number];

function office() {
  const t = convexTest({ modules, schema });
  const staff = async (key: string, role: Role, fields: Partial<Doc<"staffUsers">> = {}) => {
    const authUserId = `${ISSUER}|${key}`;
    const id = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email: `${key}@expense-submission.test`,
        emailNormalized: `${key}@expense-submission.test`,
        name: `Synthetic ${key}`,
        roles: [role],
        updatedAt: NOW,
        ...fields,
      })
    );
    return {
      actor: t.withIdentity({ issuer: ISSUER, subject: key, tokenIdentifier: authUserId }),
      authUserId,
      id,
    };
  };
  const claim = (createdBy: string, fields: Partial<Doc<"expenseEntries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("expenseEntries", {
        amount: 100,
        approvalStatus: "Pending",
        category: "Office",
        createdAt: NOW,
        createdBy,
        paidBy: "Employee",
        reimbursementStatus: "Not Submitted",
        updatedAt: NOW,
        ...fields,
      })
    );
  return { claim, staff, t };
}

test.each(["Admin", "Directors", "Director Cement"] as const)(
  "%s cannot approve or reject a claim that nobody submitted",
  async (role) => {
    const { claim, staff, t } = office();
    const [decider, claimant] = [await staff("decider", role), await staff("claimant", "Sales")];
    const expenseId = await claim(claimant.authUserId);
    for (const status of ["Approved", "Rejected"] as const) {
      await expect(
        decider.actor.mutation(api.crm.finance.decideExpenseManager, {
          decisionNote: "Synthetic",
          expenseId,
          status,
        })
      ).rejects.toThrow("not been submitted for approval");
    }
    const [expense, requests] = await t.run((ctx) =>
      Promise.all([
        ctx.db.get("expenseEntries", expenseId),
        ctx.db.query("approvalRequests").collect(),
      ])
    );
    expect(expense?.managerReviewStatus).toBeUndefined();
    expect(requests).toEqual([]);
  }
);

test("a claim says what is missing before it can be submitted, and offers Submit once it is there", async () => {
  const { claim, staff, t } = office();
  const [claimant, manager] = [
    await staff("claimant", "Sales"),
    await staff("manager", "Sales Head"),
  ];
  const expenseId = await claim(claimant.authUserId);
  const row = () => claimant.actor.query(api.crm.finance.getExpenseListRow, { expenseId });
  const submit = () =>
    claimant.actor.mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
  const missing = "Reporting manager is not configured for this expense submitter";
  expect(await row()).toMatchObject({ canSubmit: false, submitNeeds: missing });
  await expect(submit()).rejects.toThrow(missing);

  await t.run((ctx) =>
    ctx.db.patch("staffUsers", claimant.id, { reportingManagerStaffId: manager.id })
  );
  expect(await row()).toMatchObject({ canSubmit: true, submitNeeds: null });
  await submit();
  expect(await row()).toMatchObject({ canSubmit: false, submitNeeds: null });
});

test("an outside tour manager's claim without a trip says to ask Operations", async () => {
  const { claim, staff, t } = office();
  const email = "outside@expense-submission.test";
  const externalTourManagerProfileId = await t.run((ctx) =>
    ctx.db.insert("externalTourManagerProfiles", {
      active: true,
      createdAt: NOW,
      createdBy: "synthetic",
      destinations: [],
      email,
      emailNormalized: email,
      experienceSummary: "",
      experienceYears: null,
      name: "Synthetic outside",
      phone: "",
      phoneNormalized: "",
      reportedPastTours: null,
      reportedPastToursNote: "",
      reportedPastToursSource: "staff_recorded",
      updatedAt: NOW,
      updatedBy: "synthetic",
    })
  );
  const outside = await staff("outside", "Tour Manager", { externalTourManagerProfileId });
  const expenseId = await claim(outside.authUserId);
  const row = await outside.actor.query(api.crm.finance.getExpenseListRow, { expenseId });
  expect(row?.canSubmit).toBe(false);
  expect(row?.submitNeeds).toContain("Ask Operations");
  await expect(
    outside.actor.mutation(api.crm.finance.submitExpenseForApproval, { expenseId })
  ).rejects.toThrow("Ask Operations");
});
