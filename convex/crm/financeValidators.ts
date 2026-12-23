import { v } from "convex/values";

export const expenseCurrencyValidator = v.union(
  v.literal("INR"),
  v.literal("USD"),
  v.literal("AED"),
  v.literal("EUR"),
  v.literal("THB"),
  v.literal("SGD")
);

/** Every expense currency but INR. Finance totals keep each one apart; nothing is converted. */
export const OTHER_EXPENSE_CURRENCIES = ["USD", "AED", "EUR", "THB", "SGD"] as const;

export const currencyAmountsValidator = v.array(
  v.object({ amount: v.number(), currency: expenseCurrencyValidator })
);

export const expenseDecisionValidator = v.union(v.literal("Approved"), v.literal("Rejected"));
