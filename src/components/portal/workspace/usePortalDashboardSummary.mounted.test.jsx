import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { fakeConvex, readName } from "../dashboard/homeReads.fixture";
import { localIsoDate } from "./usePortalReferenceClock";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const convex = fakeConvex();
const argsOf = {};
const client = {
  watchQuery: (reference, args) => {
    argsOf[readName(reference)] = args;
    return convex.client.watchQuery(reference, args);
  },
};

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  mock.module("convex/react", () => ({
    useConvex: () => client,
    usePaginatedQuery: () => ({ results: [], status: "Exhausted" }),
    useQuery: () => undefined,
  }));
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

describe("UseDashboardSummary", () => {
  test("Composes coverage when its independent query arrives", async () => {
    const { useDashboardSummary } = await import("./usePortalDashboardSummary");
    const container = document.createElement("div");
    const root = createRoot(container);

    function Probe({ revision }) {
      const summary = useDashboardSummary(true, true, undefined, revision, "dashboard");
      return <output>{JSON.stringify(summary)}</output>;
    }

    const totals = {
      aggregateCoverage: { state: "pending" },
      metrics: { activeQueries: 2 },
      recentActivity: [],
    };
    convex.answer("getPortalSummary", totals);
    await act(async () => root.render(<Probe revision={1} />));
    expect(JSON.parse(container.textContent)).toEqual({ data: totals });

    await act(async () =>
      convex.answer("getPortalMetricCoverage", { complete: true, state: "ready" })
    );
    expect(JSON.parse(container.textContent).data).toMatchObject({
      aggregateCoverage: { complete: true, state: "ready" },
      metrics: { activeQueries: 2 },
      recentActivity: [],
    });

    // Nothing else is opened here: each home opens the reads for its own blocks.
    expect(convex.asked.sort()).toEqual(["getPortalMetricCoverage", "getPortalSummary"]);

    // The totals share the day the lists use; the coverage read takes no day.
    expect(argsOf.getPortalSummary.referenceDate).toBe(localIsoDate(Date.now()));
    expect(argsOf.getPortalMetricCoverage).toEqual({ referenceNow: 1 });

    await act(async () => root.unmount());
  });
});
