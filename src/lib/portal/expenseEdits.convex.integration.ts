// biome-ignore-all lint/performance/noAwaitInLoops: each edit acts on the claim the last one left.
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import schema from "../../../convex/schema";
import { modules } from "../../../convex/test.setup";
import { expenseFormFields } from "../../components/portal/workspace/admin/expenseList/expenseSteps";
import { validateModalForm } from "./formValidation";
import { createAdministrationModalCommands } from "./modalCommands/administration";
import { changeForm } from "./recordChanges";

/**
 * Every field of the expense form, changed alone, in pairs and in random company, on claims saved in
 * every way a claim has been saved, sent to the real server as the page sends it. The amount changes
 * only when a part of it was changed. Synthetic data only.
 */
const ISSUER = "https://expense-edits.test";
const PARTS = ["cardAmount", "cashAmount", "epayAmount"] as const;
const SAVED = {
  "a total and no parts": { amount: 500 },
  "a total and parts of 0": { amount: 500, cardAmount: 0, cashAmount: 0, epayAmount: 0 },
  nothing: { amount: 0, cardAmount: 0, cashAmount: 0, epayAmount: 0 },
  "one part": { amount: 300, cardAmount: 0, cashAmount: 300, epayAmount: 0 },
  "parts that are not the total": { amount: 500, cardAmount: 100, cashAmount: 200, epayAmount: 0 },
  "three parts": { amount: 600, cardAmount: 100, cashAmount: 200, epayAmount: 300 },
};
const AMOUNTS = ["", "0", "0.00", "-5", "100", "250"];
const CHOICES = {
  cardAmount: AMOUNTS,
  cashAmount: AMOUNTS,
  category: ["Meals", ""],
  currency: ["USD", "INR"],
  epayAmount: AMOUNTS,
  expenseDate: ["2026-12-21", ""],
  paidBy: ["Somebody else", " "],
  particulars: ["Another text", ""],
  tourManagerName: ["Another name", ""],
};
type Field = keyof typeof CHOICES;
type Edit = Partial<Record<Field, string>>;
// SAFETY: the keys written out above.
const FIELDS = Object.keys(CHOICES) as Field[];

function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

/** Each value of each field alone, each pair of fields, all at once, and random sets. */
function edits(): Edit[] {
  const random = randomFrom(7);
  const some = (fields: readonly Field[]): Edit =>
    Object.fromEntries(
      fields.map((field) => [
        field,
        CHOICES[field][Math.floor(random() * CHOICES[field].length)] ?? "",
      ])
    );
  return [
    ...FIELDS.flatMap((field) => CHOICES[field].map((value) => ({ [field]: value }))),
    ...FIELDS.flatMap((one, index) => FIELDS.slice(index + 1).map((other) => some([one, other]))),
    ...Array.from({ length: 60 }, () => some(FIELDS.filter(() => random() < 0.5))),
    some(FIELDS),
  ];
}

async function claims() {
  const t = convexTest({ modules, schema });
  const authUserId = `${ISSUER}|me`;
  await t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId,
      createdAt: 1,
      email: "me@expense-edits.test",
      emailNormalized: "me@expense-edits.test",
      name: "Synthetic me",
      roles: ["Sales"],
      updatedAt: 1,
    })
  );
  const me = t.withIdentity({ issuer: ISSUER, subject: "me", tokenIdentifier: authUserId });
  const claim = (fields: (typeof SAVED)[keyof typeof SAVED]) =>
    t.run((ctx) =>
      ctx.db.insert("expenseEntries", {
        approvalStatus: "Pending",
        category: "Hotel",
        createdAt: 1,
        createdBy: authUserId,
        currency: "INR",
        expenseDate: "2026-12-20",
        paidBy: "Employee",
        particulars: "Synthetic",
        reimbursementStatus: "Not Submitted",
        tourManagerName: "Synthetic me",
        updatedAt: 1,
        ...fields,
      })
    );
  return { claim, me, t };
}

test.each(Object.entries(SAVED))(
  "a claim saved with %s keeps its amount until a part is changed",
  async (_name, fields) => {
    const { claim, me, t } = await claims();
    const { updateExpense } = api.crm.finance;
    for (const edit of edits()) {
      const expenseId = await claim(fields);
      const row = await me.query(api.crm.finance.getExpenseListRow, { expenseId });
      if (!row) {
        throw new Error("The claim is not listed");
      }
      const opened = { ...expenseFormFields(row), _opened: {} };
      const form = changeForm(opened, opened, edit);
      const { expense: save } = createAdministrationModalCommands({
        updateExpense: (args: typeof updateExpense._args) => me.mutation(updateExpense, args),
      });
      const isSaved = await (async () => {
        validateModalForm("expense", form);
        await save(form);
      })().then(
        () => true,
        () => false
      );
      const before = PARTS.map((part) => Number(row[part]));
      const after = PARTS.map((part) => Number(form[part]));
      const isPartChanged = after.some((value, index) => value !== before[index]);
      const sum = after.reduce((total, value) => total + value, 0);
      const isRight =
        (["category", "expenseDate", "paidBy"] as const).every(
          (field) => edit[field]?.trim() !== ""
        ) &&
        (!isPartChanged || (after.every((value) => value >= 0) && sum > 0));
      const stored = await t.run((ctx) => ctx.db.get("expenseEntries", expenseId));
      const said = JSON.stringify(edit);
      expect([said, isSaved, stored?.amount, stored?.currency]).toEqual([
        said,
        isRight,
        isRight && isPartChanged ? sum : fields.amount,
        isRight ? (edit.currency ?? "INR") : "INR",
      ]);
    }
  },
  30_000
);

test.each(Object.entries(SAVED))(
  "no direct call takes the amount away from a claim saved with %s",
  async (_name, fields) => {
    const { claim, me, t } = await claims();
    const random = randomFrom(11);
    const numbers = [undefined, undefined, 0, -0, -5, 100, Number.NaN, Number.POSITIVE_INFINITY];
    for (let index = 0; index < 150; index += 1) {
      const pick = () => numbers[Math.floor(random() * numbers.length)];
      const sent = {
        amount: pick(),
        cardAmount: pick(),
        cashAmount: pick(),
        currency: "USD" as const,
        epayAmount: pick(),
      };
      const expenseId = await claim(fields);
      await me
        .mutation(api.crm.finance.updateExpense, { expenseId, ...sent })
        .catch(() => undefined);
      const amount = (await t.run((ctx) => ctx.db.get("expenseEntries", expenseId)))?.amount ?? 0;
      const said = `${JSON.stringify(Object.entries(sent).map(([key, value]) => `${key} ${value}`))} gave ${amount}`;
      const isKept = amount === fields.amount;
      expect([said, isKept || (Number.isFinite(amount) && amount > 0)]).toEqual([said, true]);
    }
  },
  30_000
);
