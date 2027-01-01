import { expect, test } from "bun:test";
import { queryActions } from "@/components/portal/record/query/queryRecordModel";
import { assignTeamsForm, assignTeamsQueryPatch } from "./assignTeamsForm";
import { PORTAL_PERMISSIONS } from "./constants";
import { modalFieldProblems } from "./formValidation";
import { createProductionModalCommandAdapter } from "./modalCommandAdapter";
import { executeModalCommand } from "./modalCommandExecutor";
import { createInitialModalForm, JOB_CARD_MODALS } from "./modalLifecycle.js";
import { changeForm } from "./recordChanges";
import { INITIAL_FORM } from "./workspaceContract";

const open = (initial) =>
  createInitialModalForm({
    access: { permissions: [], roles: ["Admin"] },
    initial,
    initialForm: INITIAL_FORM,
    queries: [],
    type: "assignQueryTeams",
  });

const queries = [
  {
    contractingOwnerId: "staff-a1",
    id: "query-a",
    ticketingOwnerId: "staff-a2",
    ticketingScope: "Both",
  },
  { id: "query-b" },
  {
    contractingOwnerId: "staff-c1",
    id: "query-c",
    ticketingOwnerId: "staff-c2",
    ticketingScope: "International",
  },
];

async function saveAssignQueryTeams(form) {
  const sent = [];
  const dependencies = new Proxy(
    { has: () => true, queries: [], team: [] },
    {
      get: (known, name) =>
        known[name] ??
        ((args) => {
          sent.push([name, args]);
          return { id: "saved" };
        }),
    }
  );
  await executeModalCommand({
    adapter: createProductionModalCommandAdapter({
      administration: dependencies,
      commercial: dependencies,
      operations: dependencies,
      policy: {
        access: { permissions: [], roles: ["Admin"] },
        has: () => true,
        jobCardModals: JOB_CARD_MODALS,
      },
    }),
    form,
    modal: "assignQueryTeams",
  });
  return sent;
}

test("shows who has the query where no list of queries is loaded", () => {
  const query = {
    contractingOwnerId: "staff-1",
    id: "query-1",
    ticketingOwnerId: "staff-2",
    ticketingScope: "Not required",
  };
  expect(open(assignTeamsForm(query))).toMatchObject({
    queryId: "query-1",
    staffId: "staff-1",
    ticketingScope: "Not required",
    ticketingStaffId: "staff-2",
  });
});

test("a query nobody has yet opens with the form's own blanks", () => {
  expect(assignTeamsForm({ id: "query-1" })).toEqual({ queryId: "query-1" });
  expect(open(assignTeamsForm({ id: "query-1" }))).toMatchObject({
    staffId: "",
    ticketingScope: "",
    ticketingStaffId: "",
  });
  expect(INITIAL_FORM.ticketingScope).toBe("");
});

test("the query record page opens Assign teams with who already has the query", () => {
  const opened = [];
  const actions = queryActions(
    {
      clientName: "Acme",
      contractingOwnerId: "staff-1",
      id: "query-1",
      queryCode: "Q-1",
      salesStatus: "Proposal in discussion",
      submittedToContractingAt: 5,
      ticketingOwnerId: "staff-2",
      ticketingScope: "Both",
    },
    {
      access: { permissions: [], roles: ["Contracting Head"] },
      deleteItem: () => undefined,
      has: () => false,
      openModal: (...args) => opened.push(args),
      removeQuery: () => undefined,
      submitToContracting: () => undefined,
    }
  );
  expect(actions.assign?.label).toBe("Assign teams");
  actions.assign.onSelect();
  expect(opened).toEqual([
    [
      "assignQueryTeams",
      {
        queryId: "query-1",
        staffId: "staff-1",
        ticketingScope: "Both",
        ticketingStaffId: "staff-2",
      },
    ],
  ]);
});

test("switching Query replaces the form with that query's team or blanks", () => {
  expect(assignTeamsQueryPatch("query-b", queries)).toEqual({
    queryId: "query-b",
    staffId: "",
    ticketingScope: "",
    ticketingStaffId: "",
  });
  expect(assignTeamsQueryPatch("query-c", queries)).toEqual({
    queryId: "query-c",
    staffId: "staff-c1",
    ticketingScope: "International",
    ticketingStaffId: "staff-c2",
  });
  expect(assignTeamsQueryPatch("not-loaded", queries)).toEqual({
    queryId: "not-loaded",
    staffId: "",
    ticketingScope: "",
    ticketingStaffId: "",
  });
});

test("switching from Query A to an unassigned Query B sends only B's own changes", async () => {
  const prefilled = { ...open(assignTeamsForm(queries[0])), _opened: {} };
  expect(prefilled).toMatchObject({
    queryId: "query-a",
    staffId: "staff-a1",
    ticketingScope: "Both",
    ticketingStaffId: "staff-a2",
  });

  const switched = changeForm(prefilled, prefilled, assignTeamsQueryPatch("query-b", queries));
  expect(switched).toMatchObject({
    _opened: { staffId: "", ticketingScope: "", ticketingStaffId: "" },
    _saved: {},
    queryId: "query-b",
    staffId: "",
    ticketingScope: "",
    ticketingStaffId: "",
  });

  const withStaff = changeForm(switched, switched, { staffId: "staff-b1" });
  const assigned = changeForm(withStaff, withStaff, { ticketingScope: "Domestic" });
  const sent = await saveAssignQueryTeams(assigned);
  expect(sent).toEqual([
    [
      "assignQueryTeams",
      {
        contractingStaffId: "staff-b1",
        queryId: "query-b",
        seen: { contractingStaffId: "", ticketingScope: "" },
        ticketingScope: "Domestic",
      },
    ],
  ]);
  expect(JSON.stringify(sent)).not.toContain("staff-a");
});

test("switching from Query B to Query C with its own team sends only C's changes", async () => {
  const prefilled = { ...open(assignTeamsForm(queries[0])), _opened: {} };
  const switchedB = changeForm(prefilled, prefilled, assignTeamsQueryPatch("query-b", queries));
  const onB = changeForm(switchedB, switchedB, { staffId: "staff-b1" });
  const onC = changeForm(onB, onB, assignTeamsQueryPatch("query-c", queries));
  expect(onC).toMatchObject({
    _opened: {
      staffId: "staff-c1",
      ticketingScope: "International",
      ticketingStaffId: "staff-c2",
    },
    _saved: {},
    queryId: "query-c",
    staffId: "staff-c1",
    ticketingScope: "International",
    ticketingStaffId: "staff-c2",
  });
  expect(await saveAssignQueryTeams(onC)).toEqual([]);
  const sent = await saveAssignQueryTeams(changeForm(onC, onC, { ticketingScope: "Both" }));
  expect(sent).toEqual([
    [
      "assignQueryTeams",
      {
        queryId: "query-c",
        seen: { ticketingScope: "International" },
        ticketingScope: "Both",
      },
    ],
  ]);
  expect(JSON.stringify(sent)).not.toContain("staff-a");
  expect(JSON.stringify(sent)).not.toContain("staff-b");
});

test("Sales is told each thing that is missing, in the field it is missing from", () => {
  const access = { permissions: [PORTAL_PERMISSIONS.MANAGE_QUERIES], roles: ["Sales"] };
  const problems = (form) => modalFieldProblems("assignQueryTeams", form, { access });
  expect(problems({ queryId: "query-1" })).toEqual({
    staffId: "Select a Contracting SPOC.",
    ticketingScope: "Select a Ticketing Scope.",
  });
  expect(problems({ queryId: "query-1", staffId: "staff-1", ticketingScope: "Both" })).toEqual({});
});
