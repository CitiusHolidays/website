import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import { createFocusedEditModalForm } from "@/lib/portal/modalLifecycle";
import { installPortalDom } from "../workspace/officeCheckIn/officeCheckInTestHarness";

const dom = installPortalDom("https://citius.test/portal/job-cards");
const noop = () => undefined;
const QUERY_ID = "tn7ezqz7z2xrhw1ddn9sxn5wvd8mh4q4";
const PROPOSAL_ID = "pr7ezqz7z2xrhw1ddn9sxn5wvd8mh4q4";
const UNKNOWN = "Current record (not in this list)";

let createRoot;
let EntityModalExpenseFields;
let EntityModalJobCardFields;

beforeAll(async () => {
  [{ createRoot }, { EntityModalExpenseFields }, { EntityModalJobCardFields }] = await Promise.all([
    import("react-dom/client"),
    import("./EntityModalExpenseFields"),
    import("./EntityModalJobCardFields"),
  ]);
});
afterAll(() => dom.window.close());

/** What the field with this label shows. */
async function shown(element, label) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element));
  const { htmlFor } = [...container.querySelectorAll("label")].find((node) =>
    node.textContent.startsWith(label)
  );
  const field = document.getElementById(htmlFor);
  const text = field.value || field.textContent;
  await act(async () => root.unmount());
  container.remove();
  return text;
}

const jobCardForm = (form, lists = {}) => (
  <EntityModalJobCardFields
    form={form}
    handleJobQuerySelect={noop}
    modal="jobCard"
    proposals={[]}
    queries={[]}
    updateForm={noop}
    {...lists}
  />
);
const expenseForm = (form, jobCards = []) => (
  <EntityModalExpenseFields
    form={{ expenseType: "jobCard", jobCardId: QUERY_ID, ...form }}
    handleJobCardSelect={noop}
    jobCards={jobCards}
    modal="expense"
    patchForm={noop}
    pendingExpenseProofFiles={[]}
    setPendingExpenseProofFiles={noop}
    updateForm={noop}
  />
);

const DETAIL = {
  clientName: "Harbourline Holidays",
  id: "jc-1",
  proposalId: PROPOSAL_ID,
  queryId: QUERY_ID,
};

describe("A linked record outside the loaded list", () => {
  test("The Job Card form names its Query by the codes its page knows", async () => {
    const form = {
      ...createFocusedEditModalForm("jobCard", DETAIL),
      _linkedProposalCode: "P-0113",
      _linkedRecordId: QUERY_ID,
      _linkedRecordLabel: "Q-0428 - Harbourline Holidays",
    };
    expect(await shown(jobCardForm(form), "Confirmed Query")).toBe("Q-0428 - Harbourline Holidays");
    expect(await shown(jobCardForm(form), "Confirmed Proposal")).toBe("P-0113");
  });

  test("From the list, it names the Query by its code when the person can see that Query", async () => {
    const form = createFocusedEditModalForm("jobCard", { ...DETAIL, queryCode: "Q-0381" });
    expect(await shown(jobCardForm(form), "Confirmed Query")).toBe("Q-0381 - Harbourline Holidays");
  });

  test("Without the code, it names the client and never a database id", async () => {
    const form = createFocusedEditModalForm("jobCard", DETAIL);
    expect(await shown(jobCardForm(form), "Confirmed Query")).toBe(
      "Query for Harbourline Holidays"
    );
    expect(await shown(jobCardForm(form), "Confirmed Proposal")).toBe(UNKNOWN);
  });

  test("The loaded list still names a record it holds", async () => {
    const query = {
      clientName: "Harbourline",
      id: QUERY_ID,
      queryCode: "Q-0428",
      salesStatus: "Order Confirmed",
    };
    const form = createFocusedEditModalForm("jobCard", DETAIL);
    expect(await shown(jobCardForm(form, { queries: [query] }), "Confirmed Query")).toBe(
      "Q-0428 - Harbourline"
    );
  });

  test("The expense form shows its Job Card's code, for that Job Card only", async () => {
    const linked = { _linkedRecordId: QUERY_ID, _linkedRecordLabel: "JC/AB/084/26-27" };
    expect(await shown(expenseForm(linked), "Job Card")).toBe("JC/AB/084/26-27");
    expect(await shown(expenseForm({ ...linked, _linkedRecordId: "other" }), "Job Card")).toBe(
      UNKNOWN
    );
  });
});
