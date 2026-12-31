import { describe, expect, test } from "bun:test";
import { PORTAL_PERMISSIONS as P, ROLE_PERMISSIONS } from "./constants.js";
import { homeTrendMeasure, resolveDashboardPersona, resolveHomeRows } from "./dashboardPersona.js";

const hasFrom = (permissions) => (permission) => permissions.includes(permission);

function homeFor(role) {
  const has = hasFrom(ROLE_PERMISSIONS[role] ?? []);
  const id = resolveDashboardPersona(has);
  return { id, rows: resolveHomeRows(id, has) };
}

const HOMES = [
  ["Sales", "sales", ["needs", "counts", "pipeline", "trend", "split", "attention"]],
  ["Contracting", "contracting", ["costing", "counts", "pipeline", "attention"]],
  ["Operations", "operations", ["departures", "queues", "attention", "counts"]],
  ["Ticketing", "ticketing", ["departures", "queues", "attention"]],
  [
    "Finance",
    "finance",
    ["overdue", "payments", "decisions", "counts", "trend", "attention", "queues", "departures"],
  ],
  ["HR", "hr", ["leave", "decisions", "away"]],
  [
    "Directors",
    "director",
    [
      "decisions",
      "counts",
      "trend",
      "split",
      "departures",
      "attention",
      "queues",
      "readiness",
      "tickets",
      "workflow",
      "team",
      "changes",
      "workload",
    ],
  ],
];

describe("Staff home personas", () => {
  for (const [role, id, order] of HOMES) {
    test(`${role} opens the ${id} home in its own order`, () => {
      const home = homeFor(role);
      expect(home.id).toBe(id);
      expect(home.rows.flat()).toEqual(order);
    });
  }

  test("Accounts gets the money but not the approvals it may not read", () => {
    const home = homeFor("Accounts");
    expect(home.id).toBe("finance");
    expect(home.rows.flat()).toEqual([
      "overdue",
      "payments",
      "counts",
      "trend",
      "attention",
      "queues",
      "departures",
    ]);
  });

  test("A Tour Manager, who reads no queries, gets departures instead of empty sales blocks", () => {
    const home = homeFor("Tour Manager");
    expect(home.rows.flat()).not.toContain("needs");
    expect(home.rows.flat()).toContain("departures");
  });

  test("A pair keeps the block a person may read when the other one is hidden", () => {
    const rows = resolveHomeRows("director", hasFrom([P.VIEW_TEAM]));
    expect(rows).toEqual([["counts"], ["attention", "queues"], ["workflow", "team"], ["workload"]]);
  });

  test("Only finance follows the money", () => {
    expect(homeTrendMeasure("finance")).toBe("invoices");
    expect(homeTrendMeasure("director")).toBe("confirmed");
    expect(homeTrendMeasure("sales")).toBe("confirmed");
  });

  test("Without permissions there is no block that names a record", () => {
    const id = resolveDashboardPersona(() => false);
    expect(id).toBe("sales");
    expect(resolveHomeRows(id, () => false)).toEqual([["counts"], ["attention"]]);
  });
});
