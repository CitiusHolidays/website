/**
 * Stable public API entry for CRM finance.
 * Canonical implementations live in focused invoice*, expense*, and finance* modules.
 */

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  handleDecideExpenseFinance,
  handleDecideExpenseManager,
  handleSubmitExpenseForApproval,
  handleUpdateExpenseStatus,
} from "./expenseApprovalWorkflow";
import { handleCreateExpense, handleRemoveExpense, handleUpdateExpense } from "./expenseCommands";
import {
  hasMaterialExpenseChange as hasMaterialExpenseChangeImplementation,
  MATERIAL_EXPENSE_FIELDS as MATERIAL_EXPENSE_FIELDS_DEFINITION,
  splitTotal as splitTotalImplementation,
} from "./expenseMaterialIntegrity";
import { handleListExpenses, presentExpenseListRow } from "./expenseReads";
import { canApproveExpenseAsManager as canApproveExpenseAsManagerImplementation } from "./expenseScope";
import {
  handleGetFinanceOverview,
  handleListFinanceOutstanding,
  handleListFinancePnl,
} from "./financeOverviewReads";
import {
  expenseIdResultValidator,
  expenseListPageResultValidator,
  expenseListRowResultValidator,
  financeOutstandingPageResultValidator,
  financeOverviewResultValidator,
  financePnlPageResultValidator,
  invoiceIdResultValidator,
  invoiceListPageResultValidator,
  invoiceListRowResultValidator,
} from "./financeTicketingReturnContracts";
import { expenseCurrencyValidator, expenseDecisionValidator } from "./financeValidators";
import { handleCreateInvoice, handleRemoveInvoice, handleUpdateInvoice } from "./invoiceCommands";
import { handleGetInvoiceListRow, handleListInvoices } from "./invoiceReads";
import { PERMISSIONS, portalDateRangeValidator, requireStaff } from "./lib";
import { seenArgs } from "./seenValues";

export const canApproveExpenseAsManager = canApproveExpenseAsManagerImplementation;
export const hasMaterialExpenseChange = hasMaterialExpenseChangeImplementation;
export const MATERIAL_EXPENSE_FIELDS = MATERIAL_EXPENSE_FIELDS_DEFINITION;
export const splitTotal = splitTotalImplementation;

export const listInvoices = query({
  args: {
    createdAtFrom: v.optional(v.number()),
    createdAtTo: v.optional(v.number()),
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    /** The reader's own day, YYYY-MM-DD, which "overdue" is measured by. */
    referenceDate: v.optional(v.string()),
    show: v.optional(v.union(v.literal("overdue"), v.literal("unpaid"))),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => await handleListInvoices(ctx, args),
  returns: invoiceListPageResultValidator,
});

export const getInvoiceListRow = query({
  args: { invoiceId: v.string() },
  handler: handleGetInvoiceListRow,
  returns: invoiceListRowResultValidator,
});

export const createInvoice = mutation({
  args: {
    dueDate: v.optional(v.string()),
    expectedAmount: v.number(),
    invoiceNumber: v.string(),
    jobCardId: v.string(),
    receivedAmount: v.optional(v.number()),
  },
  handler: handleCreateInvoice,
  returns: invoiceIdResultValidator,
});

export const updateInvoice = mutation({
  args: {
    dueDate: v.optional(v.string()),
    expectedAmount: v.optional(v.number()),
    invoiceId: v.string(),
    invoiceNumber: v.optional(v.string()),
    receivedAmount: v.optional(v.number()),
    ...seenArgs,
  },
  handler: handleUpdateInvoice,
  returns: invoiceIdResultValidator,
});

export const removeInvoice = mutation({
  args: {
    invoiceId: v.string(),
  },
  handler: handleRemoveInvoice,
  returns: invoiceIdResultValidator,
});

export const listExpenses = query({
  args: {
    approvalStatus: v.optional(v.string()),
    category: v.optional(v.string()),
    jobCardId: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    reimbursementStatus: v.optional(v.string()),
  },
  handler: handleListExpenses,
  returns: expenseListPageResultValidator,
});

export const getExpenseListRow = query({
  args: { expenseId: v.string() },
  handler: async (ctx, args) => {
    const access = await requireStaff(ctx, PERMISSIONS.VIEW_EXPENSES);
    const expenseId = ctx.db.normalizeId("expenseEntries", args.expenseId);
    const expense = expenseId ? await ctx.db.get("expenseEntries", expenseId) : null;
    return expense ? await presentExpenseListRow(ctx, access, expense) : null;
  },
  returns: expenseListRowResultValidator,
});

export const createExpense = mutation({
  args: {
    amount: v.optional(v.number()),
    cardAmount: v.optional(v.number()),
    cashAmount: v.optional(v.number()),
    category: v.string(),
    clientRef: v.optional(v.string()),
    currency: v.optional(expenseCurrencyValidator),
    epayAmount: v.optional(v.number()),
    expenseDate: v.optional(v.string()),
    jobCardId: v.optional(v.string()),
    notes: v.optional(v.string()),
    paidBy: v.string(),
    particulars: v.optional(v.string()),
    tourManagerName: v.optional(v.string()),
  },
  handler: handleCreateExpense,
  returns: expenseIdResultValidator,
});

export const updateExpense = mutation({
  args: {
    amount: v.optional(v.number()),
    cardAmount: v.optional(v.number()),
    cashAmount: v.optional(v.number()),
    category: v.optional(v.string()),
    currency: v.optional(expenseCurrencyValidator),
    epayAmount: v.optional(v.number()),
    expenseDate: v.optional(v.string()),
    expenseId: v.string(),
    notes: v.optional(v.string()),
    paidBy: v.optional(v.string()),
    particulars: v.optional(v.string()),
    ...seenArgs,
    tourManagerName: v.optional(v.string()),
  },
  handler: (ctx, args) => handleUpdateExpense(ctx, args),
  returns: expenseIdResultValidator,
});

export const getFinanceOverview = query({
  args: {
    dateRange: portalDateRangeValidator,
  },
  handler: handleGetFinanceOverview,
  returns: financeOverviewResultValidator,
});

export const listFinancePnl = query({
  args: {
    dateRange: portalDateRangeValidator,
    paginationOpts: paginationOptsValidator,
  },
  handler: handleListFinancePnl,
  returns: financePnlPageResultValidator,
});

export const listFinanceOutstanding = query({
  args: {
    dateRange: portalDateRangeValidator,
    paginationOpts: paginationOptsValidator,
    referenceDate: v.string(),
  },
  handler: handleListFinanceOutstanding,
  returns: financeOutstandingPageResultValidator,
});

export const submitExpenseForApproval = mutation({
  args: {
    expenseId: v.string(),
  },
  handler: handleSubmitExpenseForApproval,
  returns: expenseIdResultValidator,
});

export const decideExpenseManager = mutation({
  args: {
    decisionNote: v.optional(v.string()),
    expenseId: v.string(),
    status: expenseDecisionValidator,
  },
  handler: handleDecideExpenseManager,
  returns: expenseIdResultValidator,
});

export const decideExpenseFinance = mutation({
  args: {
    decisionNote: v.optional(v.string()),
    expenseId: v.string(),
    reimbursementStatus: v.optional(
      v.union(v.literal("Not Submitted"), v.literal("Pending"), v.literal("Reimbursed"))
    ),
    status: expenseDecisionValidator,
  },
  handler: handleDecideExpenseFinance,
  returns: expenseIdResultValidator,
});

export const updateExpenseStatus = mutation({
  args: {
    approvalStatus: v.union(v.literal("Pending"), v.literal("Approved"), v.literal("Rejected")),
    expenseId: v.string(),
    reimbursementStatus: v.union(
      v.literal("Not Submitted"),
      v.literal("Pending"),
      v.literal("Reimbursed")
    ),
  },
  handler: handleUpdateExpenseStatus,
  returns: expenseIdResultValidator,
});

export const removeExpense = mutation({
  args: {
    expenseId: v.string(),
  },
  handler: handleRemoveExpense,
  returns: expenseIdResultValidator,
});
