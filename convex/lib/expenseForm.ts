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

const numberOf = (value: ExpenseFormValues["amount"]) => Number(value ?? 0);

/** Card, cash and e-pay together. */
export const sumOfParts = (values: ExpenseFormValues) =>
  PART_FIELDS.reduce((sum, field) => sum + numberOf(values[field]), 0);

export const hasParts = (values: ExpenseFormValues) =>
  PART_FIELDS.some((field) => values[field] !== undefined);

/**
 * The parts of an edit that are another number than the saved one. Only they move the total: a claim
 * can be saved with a total that its parts do not say, and "0" or an empty field changes nothing.
 */
export const changedParts = (edit: ExpenseFormValues, saved: ExpenseFormValues) =>
  PART_FIELDS.filter(
    (field) => edit[field] !== undefined && numberOf(edit[field]) !== numberOf(saved[field])
  );

/** What is wrong with the amount: with a part of it, or else with `amount`, or without it the sum. */
export function expenseAmountProblems(values: ExpenseFormValues): ExpenseProblem[] {
  const wrong = PART_FIELDS.filter((field) => {
    const value = numberOf(values[field]);
    return !Number.isFinite(value) || value < 0;
  });
  if (wrong.length > 0) {
    return wrong.map((field) => ({ field, message: `${PARTS[field]} cannot be negative.` }));
  }
  const total = numberOf(values.amount ?? sumOfParts(values));
  return Number.isFinite(total) && total > 0 ? [] : [{ field: "cardAmount", message: NO_AMOUNT }];
}

/** An edit is checked where it changes the amount, so an older expense of 0 can still get a note. */
function editedAmountProblems(edit: ExpenseFormValues, saved: ExpenseFormValues) {
  if (changedParts(edit, saved).length > 0) {
    const parts = PART_FIELDS.map((field) => [field, edit[field] ?? saved[field]]);
    return expenseAmountProblems(Object.fromEntries(parts));
  }
  const isTotalChanged =
    !hasParts(edit) && edit.amount !== undefined && edit.amount !== numberOf(saved.amount);
  return isTotalChanged ? expenseAmountProblems({ amount: edit.amount }) : [];
}

/**
 * Everything that is wrong, in the order of the form. An edit comes with the `saved` expense, and
 * only what it changes is checked.
 */
export function expenseProblems(
  values: ExpenseFormValues,
  saved?: ExpenseFormValues
): ExpenseProblem[] {
  const words = WORD_FIELDS.flatMap((field) => {
    const isChecked = !saved || (values[field] !== undefined && values[field] !== saved[field]);
    return isChecked && !String(values[field] ?? "").trim()
      ? [{ field, message: WORDS[field] }]
      : [];
  });
  return [
    ...words,
    ...(saved ? editedAmountProblems(values, saved) : expenseAmountProblems(values)),
  ];
}
