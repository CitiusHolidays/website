import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { aMoment, until } from "@/components/portal/portalTestWaits";
import {
  getPortalNavigationSnapshot,
  markPortalNavigationStart,
  resetPortalNavigationPerformance,
} from "@/lib/portal/navigationPerformance";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/queries",
});
let payloadSerialisations = 0;
let renders = 0;
const rows = [
  {
    id: "query-1",
    toJSON: () => {
      payloadSerialisations += 1;
      return { id: "query-1" };
    },
  },
];
const queriesPage = { loadMore: () => undefined, results: rows, status: "Exhausted" };
const idlePage = { loadMore: () => undefined, results: [], status: "LoadingFirstPage" };

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  mock.module("convex/react", () => ({
    usePaginatedQuery: (reference, args) =>
      args !== "skip" && getFunctionName(reference) === "crm/queries:listPage"
        ? queriesPage
        : idlePage,
    useQuery: () => undefined,
  }));
});

afterEach(() => {
  globalThis.__CITIUS_PORTAL_MEASURE__ = undefined;
  resetPortalNavigationPerformance();
});

afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function renderQueriesWorkspace(measured) {
  const { createRoot } = await import("react-dom/client");
  const { usePortalWorkspaceData } = await import("./usePortalWorkspaceData");
  payloadSerialisations = 0;
  renders = 0;
  const countRender = () => {
    renders += 1;
  };
  const input = {
    access: { permissions: ["view:queries"], roles: ["Sales"] },
    canFetch: true,
    deepLinkId: null,
    deepLinkOpen: null,
    deepLinkQueryId: null,
    form: {},
    has: (permission) => permission === "view:queries",
    jobCardFilter: "",
    listFilters: {},
    modal: null,
    search: "",
    view: "queries",
  };
  function Probe() {
    countRender();
    usePortalWorkspaceData(input);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  markPortalNavigationStart("queries");
  await act(async () => root.render(<Probe />));
  await (measured ? until(() => measured(getPortalNavigationSnapshot())) : aMoment());
  const snapshot = getPortalNavigationSnapshot();
  await act(async () => root.unmount());
  return snapshot;
}

test("A staff session renders a list without serialising it or re-rendering for counters", async () => {
  await renderQueriesWorkspace();
  expect(payloadSerialisations).toBe(0);
  expect(renders).toBe(1);
});

test("The performance harness still receives payload bytes and subscription counts", async () => {
  globalThis.__CITIUS_PORTAL_MEASURE__ = true;
  const counted = (snapshot) => snapshot?.applicationPayloadBytes > 0;
  expect(await renderQueriesWorkspace(counted)).toMatchObject({
    applicationPayloadBytes: '[{"id":"query-1"}]'.length,
    duplicateSubscriptions: 0,
    logicalSubscriptions: 1,
    subscriptions: ["crm.queries.listPage"],
  });
});
