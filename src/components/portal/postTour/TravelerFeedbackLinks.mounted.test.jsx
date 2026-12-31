import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/post-tour-feedback",
});
/** Half past one at night on 2 January in India, which is still 1 January in UTC. */
const ENDS_AT = Date.UTC(2099, 0, 1, 20);
const link = (id, responseCount) => ({
  createdAt: Date.now(),
  expiresAt: ENDS_AT,
  id,
  publicTripLabel: id,
  responseCount,
  responseLimit: 300,
  revokedAt: null,
});
const PAGES = { requests: [link("Filling", 299), link("Filled", 300)], responses: [] };

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      travelerFeedback: {
        getRequestAccess: "access",
        listRequests: "requests",
        listResponses: "responses",
      },
      travelerFeedbackActions: {},
    },
  },
}));
mock.module("convex/react", () => ({
  useAction: () => () => null,
  useMutation: () => () => null,
  usePaginatedQuery: (name) => ({
    loadMore: () => undefined,
    results: PAGES[name],
    status: "Exhausted",
  }),
  useQuery: () => ({ canManage: true }),
}));

let root;
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const name of ["window", "document", "HTMLElement", "Element", "Node", "navigator"]) {
    globalThis[name] = dom.window[name] ?? dom.window;
  }
  const { createRoot } = await import("react-dom/client");
  const { TravelerFeedbackPanel } = await import("./TravelerFeedbackPanel");
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () =>
    root.render(
      <TravelerFeedbackPanel job={{ destination: "Kochi", jobCardId: "job-1" }} jobCardId="job-1" />
    )
  );
});
afterAll(async () => {
  await act(async () => root.unmount());
  mock.restore();
  dom.window.close();
});

test("A link that takes no more answers reads as full, not as open", () => {
  const states = [...document.querySelectorAll("details li")].map(
    (row) => row.querySelector("p + p").textContent
  );
  expect(states).toHaveLength(2);
  expect(states[0]).toStartWith("Open until 02/01/2099 ");
  expect(states[1]).toBe("Full. Create another link for more answers · 300 responses");
});

test("Helper copy names the full-link limit beside expiry and revoke", () => {
  const helper = document.querySelector('section[aria-labelledby="ask-travellers"] > p');
  const copy = helper?.textContent.replace(/\s+/g, " ").trim();
  expect(copy).toContain(
    "Anyone with it can submit feedback until it expires, it is full, or you revoke it."
  );
});
