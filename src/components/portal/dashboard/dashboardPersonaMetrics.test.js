import { describe, expect, test } from "bun:test";
import { ROLE_PERMISSIONS } from "@/lib/portal/constants";
import { resolveDashboardPersona } from "@/lib/portal/dashboardPersona";
import {
  buildAttentionItems,
  buildHomeMetrics,
  buildQueueRows,
  buildReadinessRows,
} from "./homeModel";

const ROLES = ["Contracting", "Directors", "Finance", "HR", "Operations", "Sales", "Ticketing"];
const RANGE = { from: "2026-07-01", to: "2026-07-14" };
const SUMMARY = {
  metrics: { outstandingAmount: 356_226_400, paymentPending: 38, revenuePipeline: 988_778_850 },
  metricTrends: { activeQueries: { delta: 3, direction: "up" } },
  upcomingDepartures: [{ travelStartDate: "2026-12-24" }],
};
const hasFor = (role) => (permission) => ROLE_PERMISSIONS[role].includes(permission);

describe("Home totals", () => {
  for (const role of ROLES) {
    test(`${role} gets at most six totals, each linked to its period`, () => {
      const has = hasFor(role);
      const metrics = buildHomeMetrics({
        blocks: new Set(),
        dateRange: RANGE,
        has,
        personaId: resolveDashboardPersona(has),
        summary: SUMMARY,
      });
      expect(metrics.length).toBeGreaterThan(0);
      expect(metrics.length).toBeLessThanOrEqual(6);
      for (const metric of metrics) {
        expect(metric.href).toContain("from=2026-07-01");
        expect(metric.href).toContain("to=2026-07-14");
      }
    });
  }

  test("Money is short in the tile and complete behind its remark", () => {
    const metrics = buildHomeMetrics({
      blocks: new Set(),
      dateRange: RANGE,
      has: hasFor("Finance"),
      personaId: "finance",
      summary: SUMMARY,
    });
    expect(metrics[0]).toMatchObject({
      currency: "INR",
      remark: { full: "INR 35,62,26,400 on 38 unpaid invoices", short: "38 unpaid invoices" },
      value: "35.62 Cr",
    });
  });

  test("A remark states a fact the server returned, or nothing", () => {
    const metrics = buildHomeMetrics({
      blocks: new Set(),
      dateRange: RANGE,
      has: hasFor("Directors"),
      personaId: "director",
      summary: SUMMARY,
    });
    const remarks = Object.fromEntries(metrics.map(({ id, remark }) => [id, remark]));
    expect(remarks.activeQueries).toEqual({
      direction: "up",
      full: "Up 3 on the 30 days before",
      short: "3",
    });
    expect(remarks.departures30d.full).toBe("Next on 24 Dec");
    expect(remarks.confirmedJobs).toBeNull();
  });
});

describe("Departures in 30 days", () => {
  const list = (total, complete = true) => ({
    complete,
    rows: total ? [{ travelStartDate: "2026-12-22" }] : [],
    total,
  });
  const departuresTotal = (role, departures, blocks = new Set(["departures"])) => {
    const has = hasFor(role);
    return buildHomeMetrics({
      blocks,
      dateRange: RANGE,
      departures,
      has,
      personaId: resolveDashboardPersona(has),
      summary: {
        ...SUMMARY,
        metrics: { ...SUMMARY.metrics, departures30d: 7 },
        partialTotals: ["departures30d"],
      },
    }).find((metric) => metric.id === "departures30d");
  };

  for (const role of [
    "Accounts Head",
    "Admin",
    "Director Cement",
    "Directors",
    "Operations",
    "Operations Head",
    "Tour Manager",
  ]) {
    test(`${role} reads the total of the list on the same home`, () => {
      const total = (count, complete) => {
        const metric = departuresTotal(role, list(count, complete));
        return metric && [metric.value, metric.remark?.full, metric.partial];
      };
      if (role === "Tour Manager") {
        // This home has the list and no such total.
        expect(total(1)).toBeUndefined();
        return;
      }
      expect(total(0)).toEqual(["0", undefined, false]);
      expect(total(1)).toEqual(["1", "Next on 22 Dec", false]);
      expect(total(80)).toEqual(["80", "Next on 22 Dec", false]);
      expect(total(80, false)).toEqual(["80+", "Next on 22 Dec", false]);
    });
  }

  test("Opens the same list for every period, as the total counts it", () => {
    expect(departuresTotal("Directors", list(3)).href).toBe("/portal/job-cards?f_show=departing");
    expect(departuresTotal("Directors", undefined, new Set()).href).toContain("from=2026-07-01");
  });

  test("Holds its place while the list loads", () => {
    expect(departuresTotal("Directors", undefined)).toMatchObject({ remark: null, value: null });
  });

  test("Without the list, the total says that it is short", () => {
    expect(departuresTotal("Directors", undefined, new Set())).toMatchObject({
      partial: true,
      value: "7",
    });
  });
});

describe("Home follow-ups", () => {
  const summary = {
    ...SUMMARY,
    ownedWorkSla: {
      items: [
        { count: 8, href: "/portal/approvals", label: "Approvals pending", oldestDays: 3 },
        {
          count: 1,
          entityId: "q1",
          entityType: "query",
          href: "/portal/queries",
          label: "Q-1 — assign Contracting SPOC",
        },
      ],
    },
    urgentActions: [
      { entityId: "a1", entityType: "approval", label: "Approval", type: "approvals" },
      { entityId: "i1", entityType: "invoice", label: "Invoice", type: "finance" },
      { entityId: "t1", entityType: "ticket", label: "Ticket", type: "ticketing" },
    ],
  };
  const labels = (items) => items.map((item) => item.label);

  test("Leave out what has a block of its own on the same home", () => {
    const blocks = new Set(["decisions", "overdue"]);
    expect(labels(buildAttentionItems({ blocks, has: hasFor("Directors"), summary }))).toEqual([
      "Q-1 — assign Contracting SPOC",
      "Ticket",
    ]);
  });

  test("Hide the kinds of work a person may not read", () => {
    const items = buildAttentionItems({ blocks: new Set(), has: hasFor("Sales"), summary });
    expect(labels(items)).toEqual(["Q-1 — assign Contracting SPOC"]);
    expect(
      buildQueueRows({ blocks: new Set(), dateRange: RANGE, has: hasFor("Sales"), summary })
    ).toEqual([]);
  });

  const queueRow = (role, label, fields) =>
    buildQueueRows({
      blocks: new Set(["counts"]),
      dateRange: RANGE,
      has: hasFor(role),
      summary: { ...summary, ...fields },
    }).find((row) => row.label === label);

  for (const role of [
    "Accounts",
    "Accounts Head",
    "Admin",
    "Director Cement",
    "Directors",
    "Operations Head",
  ]) {
    test(`${role}: Job Cards Pending is the queue's own count, not the short follow-up list`, () => {
      const pending = (jobCardsPending, partialTotals = []) =>
        queueRow(role, "Job Cards Pending", {
          metrics: { ...SUMMARY.metrics, jobCardsPending },
          partialTotals,
        });
      expect(pending(0)).toMatchObject({ partial: false, value: 0 });
      expect(pending(3)).toMatchObject({ partial: false, value: 3 });
      expect(pending(100, ["jobCardsPending"])).toMatchObject({ partial: true, value: 100 });
    });
  }

  test("Every queue that was cut is marked", () => {
    const rows = [
      ["Proposal with Contracting", "proposalsWithContracting"],
      ["Visa Follow-ups", "visaPending"],
      ["Rooming Follow-ups", "travellers"],
      ["Finance Approvals", "pendingApprovals"],
    ];
    for (const [label, total] of rows) {
      const { partial } = queueRow("Directors", label, { partialTotals: [total] });
      expect([label, partial]).toEqual([label, true]);
      expect(queueRow("Directors", label, { partialTotals: [] }).partial).toBe(false);
    }
  });

  const ticketing = (summaryFields, blocks) => {
    const has = hasFor("Ticketing");
    const ticketSummary = {
      ...SUMMARY,
      metrics: { ...SUMMARY.metrics, ticketsPending: 343 },
      ticketAttentionQueue: Array.from({ length: 8 }, (_, index) => ({ id: `t${index}` })),
      ticketingStats: { cancelReq: 49, onHold: 343, reissue: 15, upcomingDep: 5 },
      ...summaryFields,
    };
    const shared = { blocks, dateRange: RANGE, has, summary: ticketSummary };
    return {
      metrics: buildHomeMetrics({ ...shared, personaId: "ticketing" }),
      queues: buildQueueRows(shared),
    };
  };

  test("Ticketing counts refunds and reissues, never the length of a short list", () => {
    const { metrics, queues } = ticketing({}, new Set(["queues", "counts"]));
    expect(queues.map(({ label, value }) => [label, value])).toEqual([
      ["Tickets to reissue", 15],
      ["Tickets with a refund pending or cancelled", 49],
    ]);
    expect(queues[0].href).toContain("ticketStatus=Reissue");
    expect(queues[1].href).toContain("f_show=refundOrCancelled");
    const pending = metrics.find((metric) => metric.id === "ticketsPending");
    expect(pending).toMatchObject({ remark: null, value: "343" });
  });

  test("A home without totals counts the tickets pending issue in its queues", () => {
    const [pending] = ticketing({}, new Set(["queues"])).queues;
    expect(pending).toMatchObject({ label: "Tickets pending issue", value: 343 });
    expect(pending.href).toContain("ticketStatus=Pending");
  });

  test("Without the queues, the pending tile still says how many wait to be reissued", () => {
    const { metrics } = ticketing({}, new Set(["counts"]));
    expect(metrics.find((metric) => metric.id === "ticketsPending").remark.full).toBe(
      "15 more to reissue"
    );
  });

  test("Ticket counts that miss older tickets are marked", () => {
    const { queues } = ticketing({ partialTotals: ["ticketsPending"] }, new Set(["queues"]));
    expect(queues.every((row) => row.partial)).toBe(true);
  });
});

describe("Operations readiness", () => {
  const visas = (partialTotals) =>
    buildReadinessRows({
      dateRange: undefined,
      has: hasFor("Directors"),
      summary: {
        ...SUMMARY,
        partialTotals,
        progress: { visas: { done: 0, percent: 0, total: 240 } },
      },
    })[0];

  test("A count that stops at the newest travellers says so in every number", () => {
    expect(visas(["travellers"])).toMatchObject({ partial: true, words: "0+ of 240+" });
    expect(visas([])).toMatchObject({ missing: 240, partial: false, words: "0 of 240" });
  });
});
