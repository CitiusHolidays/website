import { expect, test } from "bun:test";
import { assignTeamsForm } from "./assignTeamsForm";
import { createInitialModalForm } from "./modalLifecycle.js";

const open = (initial) =>
  createInitialModalForm({
    access: { permissions: [], roles: ["Admin"] },
    initial,
    initialForm: { staffId: "", ticketingScope: "Domestic", ticketingStaffId: "" },
    queries: [],
    type: "assignQueryTeams",
  });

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
    ticketingScope: "Domestic",
    ticketingStaffId: "",
  });
});
