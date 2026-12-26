import { convexTest } from "convex-test";
import { vi } from "vitest";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only.
export const NOW = Date.parse("2026-12-15T06:00:00Z");
const ISSUER = "https://metric.test";

export function metricHarness() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  let sequence = 0;
  const next = (prefix: string) => {
    sequence += 1;
    return `${prefix}-${String(sequence).padStart(4, "0")}`;
  };
  const admin = async () => {
    const email = "admin@metric.test";
    await t.run(async (ctx) => {
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|admin`,
        createdAt: 1000,
        legacyAuthUserId: "admin",
        status: "linked",
        updatedAt: 1000,
      });
      await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: "admin",
        createdAt: 1000,
        email,
        emailNormalized: email,
        name: "Synthetic Admin",
        roles: ["Admin"],
        updatedAt: 1000,
      });
    });
    return t.withIdentity({
      email,
      issuer: ISSUER,
      subject: "admin",
      tokenIdentifier: `${ISSUER}|admin`,
    });
  };
  const enquiry = (fields: Partial<Doc<"queries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Query Received",
        createdAt: NOW,
        createdBy: "admin",
        destination: "Bali",
        paxCount: 2,
        queryCode: next("Q"),
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: NOW,
        ...fields,
      })
    );
  const job = (fields: Partial<Doc<"jobCards">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "admin",
        jobCode: next("JC"),
        status: "Open",
        updatedAt: NOW,
        ...fields,
      })
    );
  const invoice = (jobCardId: Id<"jobCards">, fields: Partial<Doc<"invoices">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("invoices", {
        balanceAmount: 500,
        createdAt: NOW,
        createdBy: "admin",
        expectedAmount: 500,
        hasOutstandingBalance: true,
        invoiceNumber: next("INV"),
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
        updatedAt: NOW,
        ...fields,
      })
    );
  const expense = (fields: Partial<Doc<"expenseEntries">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("expenseEntries", {
        amount: 500,
        approvalStatus: "Approved",
        category: "Hotel",
        createdAt: NOW,
        createdBy: "admin",
        currency: "INR",
        paidBy: "Employee",
        reimbursementStatus: "Pending",
        updatedAt: NOW,
        ...fields,
      })
    );
  /** Runs everything that is scheduled, and what that schedules, to the end. */
  const settle = () => t.finishAllScheduledFunctions(() => vi.runAllTimers(), 1000);
  const recount = async (args: { force?: boolean } = {}) => {
    const answer = await t.mutation(internal.crm.metricAggregates.reconcileAll, args);
    await settle();
    return answer;
  };
  const audit = () => t.action(internal.crm.metricAudit.compareStoredTotals, {});
  return { admin, audit, enquiry, expense, invoice, job, recount, settle, t };
}

export type MetricHarness = ReturnType<typeof metricHarness>;
