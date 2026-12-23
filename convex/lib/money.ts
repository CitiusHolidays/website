/** Format an amount in major units with its currency code, e.g. `USD 1,25,000`. */
export function formatMoney(
  value: number | string | null | undefined,
  currency: string | null | undefined = "INR"
) {
  return `${currency || "INR"} ${Number(value || 0).toLocaleString("en-IN")}`;
}

export interface CurrencyAmount {
  amount: number;
  currency: string;
}

/** An INR total and other currencies, e.g. `INR 40,000 + USD 500`. A line breaks only between them. */
export function formatMoneyByCurrency(
  inr: number | null | undefined,
  others: readonly CurrencyAmount[] = []
) {
  const parts = others.map(({ amount, currency }) => formatMoney(amount, currency));
  const amounts = inr || parts.length === 0 ? [formatMoney(inr), ...parts] : parts;
  return amounts.map((amount) => amount.replace(" ", "\u00a0")).join(" +\u00a0");
}
