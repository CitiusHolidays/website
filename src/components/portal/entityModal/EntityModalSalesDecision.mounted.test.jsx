import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { act, useState } from "react";
import { installPortalDom } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/queries");
const allowed = () => true;

/** What the server answers for each query: a proposal of any age, shared or not. */
let sentFor;
let reads;
let createRoot;
let EntityModalWorkflowFields;

beforeAll(async () => {
  const convexReact = { ...(await import("convex/react")) };
  mock.module("convex/react", () => ({
    ...convexReact,
    useQuery: (reference, args) => {
      if (args === "skip") {
        return;
      }
      reads.push([getFunctionName(reference), args]);
      return sentFor[args.queryId];
    },
  }));
  // A native select holds its options in the page while closed, so the test can read them all.
  mock.module("@/components/ui/application-select", () => ({
    Select: ({ "data-field-label": label, disabled, onValueChange, options, value }) => (
      <select
        data-field-label={label}
        disabled={disabled}
        onChange={(event) => onValueChange(event.target.value)}
        value={value ?? ""}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    ),
  }));
  [{ createRoot }, { EntityModalWorkflowFields }] = await Promise.all([
    import("react-dom/client"),
    import("./EntityModalWorkflowFields"),
  ]);
});

let unmount;
afterEach(() => unmount());
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const SHARED = {
  airfarePerPax: 2000,
  id: "p1",
  landCostPerPax: 4000,
  proposalCode: "P-0001",
  proposalRevision: 3,
  sellingPrice: 9000,
  visaCostPerPax: 500,
};

/** The page's own list is passed as it was before: it knows this proposal by its first query only. */
const LISTED = [{ ...SHARED, previewQueryIds: ["q1", "q2"], queryId: "q1", status: "Sent" }];

async function open(queryId, answers) {
  sentFor = answers;
  reads = [];
  let current;
  function Dialog() {
    const [form, setForm] = useState({
      confirmedPax: "12",
      proposalId: "",
      queryId,
      salesDecision: "Order Confirmed",
    });
    current = form;
    const patchForm = (patch) => setForm((last) => ({ ...last, ...patch }));
    return (
      <EntityModalWorkflowFields
        form={form}
        has={allowed}
        modal="salesDecision"
        patchForm={patchForm}
        proposals={LISTED}
        updateForm={(name, value) => patchForm({ [name]: value })}
      />
    );
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = () => act(async () => root.render(<Dialog />));
  await draw();
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  const field = () => container.querySelector('[data-field-label="Accepted Proposal"]');
  return {
    answer: async (next) => {
      sentFor = next;
      await draw();
    },
    choose: (value) =>
      act(() => {
        Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set.call(
          field(),
          value
        );
        field().dispatchEvent(new dom.window.Event("change", { bubbles: true }));
      }),
    container,
    field,
    form: () => current,
    options: () => [...field().options].map((option) => option.textContent),
  };
}

describe("The Accepted Proposal of a Sales Decision", () => {
  test("Lists what the server has for this query, though the page knows it by another", async () => {
    const view = await open("q2", { q2: [SHARED] });
    expect(view.options()).toEqual(["Select proposal…", "P-0001 - revision 3"]);
    expect(new Set(reads.map((read) => JSON.stringify(read)))).toEqual(
      new Set([JSON.stringify(["crm/proposals:listSentForQuery", { queryId: "q2" }])])
    );
  });

  test("Choosing one fills in its revision and prices, and keeps the rest of the form", async () => {
    const view = await open("q2", { q2: [SHARED] });
    await view.choose("p1");
    expect(view.form()).toMatchObject({
      airfarePerPax: "2000",
      confirmedPax: "12",
      landCostPerPax: "4000",
      proposalId: "p1",
      proposalRevision: 3,
      sellingPricePerPax: "9000",
      visaCostPerPax: "500",
    });
  });

  test("Says that it is loading, and only then that nothing was sent", async () => {
    const none = "Contracting has not sent a proposal to Sales for this query.";
    const view = await open("q2", {});
    expect(view.options()).toEqual(["Loading proposals…"]);
    expect(view.field().disabled).toBe(true);
    expect(view.container.textContent).not.toContain(none);
    await view.answer({ q2: [] });
    expect(view.options()).toEqual(["Select proposal…"]);
    expect(view.field().disabled).toBe(false);
    expect(view.container.textContent).toContain(none);
  });
});
