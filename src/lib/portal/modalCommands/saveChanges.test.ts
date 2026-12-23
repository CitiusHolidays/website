import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import type { JsonValue } from "@/lib/jsonValue";
import {
  createProductionModalCommandAdapter,
  type ModalCommandForm,
  type ModalCommandId,
} from "@/lib/portal/modalCommandAdapter";
import { executeModalCommand } from "@/lib/portal/modalCommandExecutor";
import { createFocusedEditModalForm } from "@/lib/portal/modalLifecycle";
import { changeForm, UnfinishedSaveError } from "@/lib/portal/recordChanges";
import { NOTHING_CHANGED } from "./saveChanges";

type Sent = [string, Record<string, JsonValue>];
type Answer = (command: string, count: number) => object;

/** A server that takes what a form sends. `answer` may throw, as a refusal or a failed upload does. */
function server(answer: Answer = () => ({ id: "saved" }), files: string[] = []) {
  const sent: Sent[] = [];
  const state = { files };
  const known = new Map<string, object>([
    ["has", () => true],
    ["queries", []],
    ["team", []],
  ]);
  const commands = new Proxy(
    {},
    {
      get: (_target, name: string) => {
        if (name.startsWith("pending")) {
          return state.files;
        }
        return (
          known.get(name) ??
          ((args: Record<string, JsonValue>) => {
            const count = sent.filter(([command]) => command === name).length + 1;
            sent.push([name, args]);
            return new Promise((resolve) => {
              resolve(answer(name, count));
            });
          })
        );
      },
    }
  );
  const adapter = createProductionModalCommandAdapter({
    administration: commands,
    commercial: commands,
    operations: commands,
    policy: {},
  });
  const save = (modal: ModalCommandId, form: ModalCommandForm) =>
    executeModalCommand({ adapter, form, modal });
  /** Saves a form that does not finish, and gives the form as it then stays on screen. */
  const saveUnfinished = async (modal: ModalCommandId, form: ModalCommandForm) => {
    const error = await save(modal, form).then(
      () => null,
      (cause) => cause
    );
    if (!(error instanceof UnfinishedSaveError)) {
      throw new Error(`Expected an unfinished save, got ${String(error)}`);
    }
    return { form: { ...form, ...error.formPatch }, message: error.message };
  };
  const names = () => sent.map(([command]) => command);
  return { names, save, saveUnfinished, sent, state };
}

const edit = (form: ModalCommandForm, patch: Record<string, JsonValue>) =>
  changeForm<ModalCommandForm>(form, form, patch);

const invoice: ModalCommandForm = {
  _opened: {},
  dueDate: "2027-01-15",
  entityId: "invoice1",
  expectedAmount: "100000",
  invoiceNumber: "INV-1",
  jobCardId: "job1",
  receivedAmount: "0",
};
const expense: ModalCommandForm = {
  _opened: {},
  cardAmount: "500",
  cashAmount: "",
  category: "Hotel",
  currency: "INR",
  epayAmount: "",
  expenseDate: "2026-12-20",
  expenseType: "office",
  paidBy: "Asha",
  tourManagerName: "",
};
const uploadFails: Answer = (command, count) => {
  if (command.startsWith("upload") && count < 3) {
    throw new Error("Unable to upload bill.pdf. Try again.");
  }
  return { id: `record${count}` };
};

describe("A saved record gets only what this person changed", () => {
  test("One field goes, with what it held before", async () => {
    const { save, sent } = server();
    await save("invoice", edit(invoice, { dueDate: "2027-01-31" }));
    expect(sent).toEqual([
      [
        "updateInvoice",
        { dueDate: "2027-01-31", invoiceId: "invoice1", seen: { dueDate: "2027-01-15" } },
      ],
    ]);
  });

  test("A field changed and changed back is not a change, and nothing is written", async () => {
    const { save, sent } = server();
    const back = edit(edit(invoice, { dueDate: "2027-01-31" }), { dueDate: "2027-01-15" });
    expect(await save("invoice", back)).toBe(NOTHING_CHANGED);
    expect(sent).toEqual([]);
  });

  test("The amounts of an expense go with their currency", async () => {
    const { save, sent } = server();
    await save("expense", edit({ ...expense, entityId: "expense1" }, { currency: "USD" }));
    const parts = { cardAmount: 500, cashAmount: 0, epayAmount: 0 };
    expect(sent[0][1]).toEqual({
      ...parts,
      currency: "USD",
      expenseId: "expense1",
      seen: { ...parts, currency: "INR" },
    });
  });

  test("After a refusal the typed text stays, and saving again is on purpose", async () => {
    const now = { receivedAmount: 50_000 };
    const { saveUnfinished, save, sent } = server((_command, count) => {
      if (count === 1) {
        throw new ConvexError({ message: "“Received Amount” is now INR 50,000.", now });
      }
      return { id: "invoice1" };
    });
    const typed = edit(invoice, { receivedAmount: "20000" });
    const { form, message } = await saveUnfinished("invoice", typed);
    expect(message).toBe("“Received Amount” is now INR 50,000.");
    expect(form.receivedAmount).toBe("20000");
    await save("invoice", form);
    expect(sent[1][1]).toEqual({ invoiceId: "invoice1", receivedAmount: 20_000, seen: now });
  });

  test("After a refusal a field this person left alone takes the new value", async () => {
    const { saveUnfinished, save, sent } = server((_command, count) => {
      if (count === 1) {
        throw new ConvexError({ message: "“Cash Amount” is now INR 50.", now: { cashAmount: 50 } });
      }
      return { id: "expense1" };
    });
    const typed = edit({ ...expense, entityId: "expense1" }, { cardAmount: "600" });
    const { form } = await saveUnfinished("expense", typed);
    expect(form).toMatchObject({ cardAmount: "600", cashAmount: "50" });
    await save("expense", form);
    expect(sent[1][1]).toMatchObject({
      cardAmount: 600,
      cashAmount: 50,
      seen: { cardAmount: 500, cashAmount: 50 },
    });
  });
});

describe("A Query without a source", () => {
  const detail = {
    budgetAmount: 1234.5,
    clientName: "Acme",
    id: "query1",
    paxCount: 0,
    queryType: "MICE",
    source: "",
    travelStartDate: "15/01/2027",
    travelType: "Domestic Travel",
  };
  const form = { ...createFocusedEditModalForm("query", detail), _opened: {} };

  test("Untouched, it is left exactly as it is stored", async () => {
    const { save, sent } = server();
    expect(await save("query", form)).toBe(NOTHING_CHANGED);
    expect(sent).toEqual([]);
  });

  test("Another change does not bring the blank source or the old date with it", async () => {
    const { save, sent } = server();
    await save("query", edit(form, { notes: "Window seats" }));
    expect(sent[0][1]).toEqual({
      notes: "Window seats",
      queryId: "query1",
      seen: { notes: "" },
    });
  });

  test("A new one is saved without it too", async () => {
    const { save, sent } = server();
    await save("query", { clientName: "Acme", paxCount: "2", queryType: "MICE", source: "" });
    expect(sent[0][0]).toBe("createQuery");
    expect(sent[0][1]).not.toHaveProperty("source");
  });
});

describe("Saving again after a failed upload", () => {
  test("An expense is made once, also after a second failure and with another file", async () => {
    const { names, save, saveUnfinished, sent, state } = server(uploadFails, ["bill.pdf"]);
    const first = await saveUnfinished("expense", expense);
    expect(first.message).toBe(
      "The expense is saved, but the file is not. Unable to upload bill.pdf. Try again."
    );
    const second = await saveUnfinished("expense", first.form);
    state.files = ["photo.jpg"];
    await save("expense", second.form);
    const upload = "uploadExpenseProofFiles";
    expect(names()).toEqual(["createExpense", upload, upload, upload]);
    expect(sent.slice(1).map(([, args]) => args.expenseId)).toEqual([
      "record1",
      "record1",
      "record1",
    ]);
    expect(sent.at(-1)?.[1].files).toEqual(["photo.jpg"]);
  });

  test("Fields changed in between go to that same expense", async () => {
    const { save, saveUnfinished, sent } = server(
      (command, count) => uploadFails(command, count === 1 ? 1 : 3),
      ["bill.pdf"]
    );
    const { form } = await saveUnfinished("expense", expense);
    await save("expense", edit(form, { paidBy: "Bina", tourManagerName: "Chitra" }));
    // The server put a name in the blank Tour Manager field, so there is nothing to compare it with.
    expect(sent[2]).toEqual([
      "updateExpense",
      {
        expenseId: "record1",
        paidBy: "Bina",
        seen: { paidBy: "Asha" },
        tourManagerName: "Chitra",
      },
    ]);
  });

  test("A Query is made once", async () => {
    const { names, save, saveUnfinished } = server(uploadFails, ["plan.pdf"]);
    const { form } = await saveUnfinished("query", {
      _opened: {},
      clientName: "Acme",
      paxCount: "2",
      queryType: "MICE",
    });
    const again = await saveUnfinished("query", form);
    await save("query", again.form);
    expect(names().filter((name) => !name.startsWith("upload"))).toEqual(["createQuery"]);
  });
});
