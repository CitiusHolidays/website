import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/portal/job-cards/jc-1",
});
const never = new Promise(() => undefined);
const asked = [];
const address = { jobCardId: "jc-1" };
let container;
let root;
let Page;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const key of ["document", "Element", "Event", "HTMLElement", "Node"]) {
    globalThis[key] = dom.window[key];
  }
  globalThis.window = dom.window;
  mock.module("next/navigation", () => ({
    useParams: () => address,
    usePathname: () => "/portal/job-cards/jc-1",
    useRouter: () => ({ prefetch: () => undefined, push: () => undefined }),
    useSearchParams: () => new URLSearchParams(),
  }));
  mock.module("@/components/portal/PortalNavigationPalette", () => ({
    default: ({ children }) => children,
  }));
  mock.module("@/lib/portal/trackedConvexSubscriptions", () => ({
    useTrackedPaginatedQuery: () => ({ results: [], status: "LoadingFirstPage" }),
    useTrackedQuery: (reference, args) => {
      asked.push([getFunctionName(reference), args]);
    },
  }));
  // Its code is still on the way.
  mock.module("@/components/portal/jobCard/JobCardDocument", () => never);
  ({ default: Page } = await import("./page"));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterAll(async () => {
  await act(async () => root.unmount());
  mock.restore();
  dom.window.close();
});

const JOB_CARD = "crm/jobCards:getCommandCenter";

test("A pressed Job Card is asked for at once, before the server or its code has answered", async () => {
  await act(async () => root.render(<Page params={never} />));
  expect(asked).toContainEqual([JOB_CARD, { jobCardId: "jc-1" }]);
  expect(container.childElementCount).toBeGreaterThan(0);
});

test("A Job Card that was left keeps its own id while the address names another", async () => {
  address.jobCardId = "jc-2";
  asked.length = 0;
  await act(async () => root.render(<Page params={Promise.resolve(address)} />));
  expect(asked.filter(([, { jobCardId }]) => jobCardId !== "jc-1")).toEqual([]);
});
