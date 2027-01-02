/**
 * What an expense must have before it is saved. The form reads these rules to mark its fields, and
 * the server reads them again when it saves, so both say the same in the same words.
 */
const WORDS = {
  category: "Select Category.",
  expenseDate: "Enter Expense Date.",
  paidBy: "Enter Paid By.",
} as const;
const PARTS = {
  cardAmount: "Card Amount",
  cashAmount: "Cash Amount",
  epayAmount: "E-Pay Amount",
} as const;
const NO_AMOUNT = "Enter at least one expense amount greater than zero.";

type WordField = keyof typeof WORDS;
type PartField = keyof typeof PARTS;
export type ExpenseFormField = PartField | WordField;
/** A form gives text, the server numbers. An empty part of the amount is none. */
export type ExpenseFormValues = Partial<
  Record<ExpenseFormField | "amount", null | number | string | undefined>
>;
interface ExpenseProblem {
  field: ExpenseFormField;
  message: string;
}

// SAFETY: these are the keys written out above.
const WORD_FIELDS = Object.keys(WORDS) as WordField[];
// SAFETY: these too.
const PART_FIELDS = Object.keys(PARTS) as PartField[];

/**
 * What is wrong with the amount. `amount` counts only where no part says more: an older expense, or
 * one from an app, can have a total without its parts.
 */
export function expenseAmountProblems(values: ExpenseFormValues): ExpenseProblem[] {
  const parts = PART_FIELDS.map((field) => ({ field, value: Number(values[field] ?? 0) }));
  const wrong = parts.filter(({ value }) => !Number.isFinite(value) || value < 0);
  if (wrong.length > 0) {
    return wrong.map(({ field }) => ({ field, message: `${PARTS[field]} cannot be negative.` }));
  }
  const total = parts.reduce((sum, { value }) => sum + value, 0) || Number(values.amount ?? 0);
  return Number.isFinite(total) && total > 0 ? [] : [{ field: "cardAmount", message: NO_AMOUNT }];
}

/**
 * Everything that is wrong, in the order of the form. An edit names in `changed` the fields it
 * changes, and only those are checked, so an older expense of 0 can still get a note.
 */
export function expenseProblems(
  values: ExpenseFormValues,
  changed: (field: ExpenseFormField | "amount") => boolean = () => true
): ExpenseProblem[] {
  const words = WORD_FIELDS.flatMap((field) =>
    changed(field) && !String(values[field] ?? "").trim() ? [{ field, message: WORDS[field] }] : []
  );
  const amounts = [...PART_FIELDS, "amount" as const].some(changed)
    ? expenseAmountProblems(values)
    : [];
  return [...words, ...amounts];
}
