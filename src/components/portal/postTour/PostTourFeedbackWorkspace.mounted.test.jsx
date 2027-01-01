import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/post-tour-feedback",
});
const addressListeners = new Set();
// Next.js keeps useSearchParams in step with the History API; this stand-in does the same.
for (const method of ["pushState", "replaceState"]) {
  const original = dom.window.history[method].bind(dom.window.history);
  dom.window.history[method] = (...args) => {
    original(...args);
    for (const listener of addressListeners) {
      listener();
    }
  };
}
const subscribeToAddress = (listener) => {
  addressListeners.add(listener);
  return () => addressListeners.delete(listener);
};
const readAddress = () => dom.window.location.search;
const queries = [];
const mutations = [];
const loads = [];
const state = {};
const page = (name, results, status) => ({
  loadMore: (count) => loads.push([name, count]),
  results,
  status,
});
const job = (jobCardId, canCompose = true) => ({
  canCompose,
  clientName: `Client ${jobCardId}`,
  destination: "Kochi",
  jobCardId,
  jobCode: `JC-${jobCardId}`,
  travelEndDate: "",
  travelStartDate: "2026-10-01",
});

mock.module("@convex/_generated/api", () => ({
  api: {
    crm: {
      postTourFeedback: {
        create: "create",
        getJobContext: "getJobContext",
        list: "list",
        listJobs: "listJobs",
        remove: "remove",
        removePhoto: "removePhoto",
        update: "update",
      },
      postTourReports: { workspace: "workspace" },
    },
  },
}));
mock.module("convex/react", () => ({
  useMutation: (reference) => (args) => {
    mutations.push([reference, args]);
    return Promise.resolve(state.answers?.shift() ?? null);
  },
  usePaginatedQuery: (reference, args) => {
    queries.push([reference, args]);
    return reference === "listJobs" ? state.jobs : state.feedback;
  },
  useQuery: (reference, args) => {
    queries.push([reference, args]);
    return reference === "workspace" ? state.structured : state.job;
  },
}));
mock.module("next/navigation", () => ({
  usePathname: () => dom.window.location.pathname,
  useSearchParams: () =>
    new URLSearchParams(useSyncExternalStore(subscribeToAddress, readAddress, readAddress)),
}));
mock.module("./StructuredPostTourReport", () => ({
  StructuredPostTourReport: ({ workspace }) => (
    <p data-view="report">{workspace ? workspace.jobCardId : String(workspace)}</p>
  ),
}));
mock.module("./TravelerFeedbackPanel", () => ({
  TravelerFeedbackPanel: ({ jobCardId }) => <p data-view="travellers">{jobCardId ?? "none"}</p>,
}));

let createRoot;
let PortalConfirmProvider;
let PortalToastProvider;
let PostTourFeedbackWorkspace;
let root;
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  for (const name of [
    "window",
    "document",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLTextAreaElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "MutationObserver",
    "localStorage",
    "navigator",
    "history",
    "FocusEvent",
    "KeyboardEvent",
    "SVGElement",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ]) {
    globalThis[name] = dom.window[name] ?? dom.window;
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.PointerEvent = dom.window.MouseEvent;
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.matchMedia = (media) => ({
    addEventListener: () => undefined,
    matches: media.includes("1024px"),
    media,
    removeEventListener: () => undefined,
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider } = await import("@/components/portal/PortalConfirmDialog"));
  ({ PortalToastProvider } = await import("@/components/portal/PortalToast"));
  ({ default: PostTourFeedbackWorkspace } = await import("./PostTourFeedbackWorkspace"));
});
afterEach(async () => {
  if (root) {
    await act(async () => root.unmount());
  }
  root = null;
  queries.length = 0;
  mutations.length = 0;
  loads.length = 0;
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

async function mount(search = "") {
  dom.window.history.replaceState(null, "", `/portal/post-tour-feedback${search}`);
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PostTourFeedbackWorkspace />
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  await settle();
  return container;
}
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
const drawer = () => document.querySelector('[data-testid="portal-record-drawer"]');
async function press(text, scope = document) {
  await act(async () => button(scope, text).click());
  await settle();
}
async function write(textarea, value) {
  await act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(
      textarea,
      value
    );
    textarea.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
function button(container, text) {
  return [...container.querySelectorAll("button")].find(
    (item) => item.textContent === text || item.getAttribute("aria-label") === text
  );
}
function jobRows(container) {
  return [...container.querySelectorAll("tbody tr")];
}
function lastArgs(reference) {
  return queries.findLast(([name]) => name === reference)?.[1];
}

const JOBS = [job("job-1"), job("job-2", false)];
function serve({
  found = job("job-1"),
  jobs = JOBS,
  status = "Exhausted",
  structured = null,
} = {}) {
  state.structured = structured;
  state.job = found;
  state.jobs = page("jobs", jobs, status);
  state.feedback = page("feedback", [], "Exhausted");
}

test("a report link opens its tour, and choosing another one drops the link", async () => {
  serve({ found: job("job-2"), status: "CanLoadMore", structured: { jobCardId: "job-2" } });
  const container = await mount("?reportId=report-1&view=report");
  expect(readAddress()).toBe("?view=report&open=tourFeedback&id=report-report-1");
  expect(lastArgs("workspace")).toEqual({ reportId: "report-1" });
  expect(drawer().querySelector("h2").textContent).toBe("Client job-2");
  expect(drawer().querySelector('[data-view="report"]').textContent).toBe("job-2");

  await press("Close tour");
  expect(readAddress()).toBe("?view=report");
  await press("Load more records");
  expect(loads).toEqual([["jobs", 30]]);
  await act(async () => jobRows(container)[0].querySelector("td").click());
  await settle();
  expect(readAddress()).toBe("?view=report&open=tourFeedback&id=job-1");
  expect(lastArgs("workspace")).toEqual({ jobCardId: "job-1" });
});

test("a link to a tour outside the loaded list replaces itself, so Back does not return to it", async () => {
  serve({ found: job("job-9"), status: "LoadingMore", structured: undefined });
  const before = window.history.length;
  await mount("?jobCardId=job-9&view=travellers");
  expect(readAddress()).toBe("?view=travellers&open=tourFeedback&id=job-9");
  expect(window.history.length).toBe(before);
  expect(lastArgs("getJobContext")).toEqual({ jobCardId: "job-9" });
  expect(drawer().querySelector("h2").textContent).toBe("Client job-9");
  expect(drawer().querySelector('[data-view="travellers"]').textContent).toBe("job-9");
  await press("Internal tour report");
  expect(readAddress()).toBe("?view=report&open=tourFeedback&id=job-9");
  expect(drawer().querySelector('[data-view="report"]')).not.toBeNull();
});

test.each([
  ["?jobCardId=job-9&view=travellers", "getJobContext"],
  ["?reportId=gone&view=managers", "workspace"],
])("%s: what is gone is explained and never shows other tours' feedback", async (search) => {
  serve({ found: null });
  await mount(search);
  expect(drawer().textContent).toContain("This tour is not available");
  expect(document.querySelector("[data-view]")).toBeNull();
  expect(queries.some(([name]) => name === "list")).toBe(false);
});

test("a report open to someone who may not read its Job Card still opens", async () => {
  const tour = { client: "Client job-2", destination: "Kochi", endDate: "", startDate: "" };
  const structured = { initial: { tour }, jobCardId: "job-7", jobCode: "JC-7" };
  serve({ found: null, structured });
  await mount("?jobCardId=job-7&view=report");
  expect(drawer().querySelector("h2").textContent).toBe("Client job-2");
  expect(drawer().querySelector('[data-view="report"]').textContent).toBe("job-7");
});

test("a note being written stays through the other views, and the next tour asks first", async () => {
  serve();
  await mount("?jobCardId=job-1&view=managers");
  await write(drawer().querySelector("textarea"), "Coach was late.");
  await press("Traveller feedback");
  expect(drawer().querySelector("textarea").closest("[hidden]")).not.toBeNull();
  await press("Earlier team notes");
  expect(drawer().querySelector("textarea").closest("[hidden]")).toBeNull();
  expect(drawer().querySelector("textarea").value).toBe("Coach was late.");
  await press("Next tour");
  await until(() => document.querySelector('[role="alertdialog"]'));
  expect(document.querySelector('[role="alertdialog"]').textContent).toContain("Discard changes?");
  expect(readAddress()).toContain("id=job-1");
  await press("Discard changes", document.querySelector('[role="alertdialog"]'));
  await until(() => readAddress().includes("id=job-2"));
  expect(readAddress()).toContain("id=job-2");
});

test("the latest feedback of any tour opens from the list, without the report", async () => {
  serve();
  await mount();
  await press("Latest feedback");
  expect(readAddress()).toBe("?open=tourFeedback&id=latest");
  expect(drawer().querySelector('[data-view="travellers"]').textContent).toBe("none");
  expect(button(drawer(), "Internal tour report")).toBeUndefined();
  await press("Earlier team notes");
  expect(lastArgs("list")).toEqual({});
  expect(drawer().querySelector("form")).toBeNull();
  expect(lastArgs("getJobContext")).toBeUndefined();
});

test("team notes save against the chosen Job Card, page on demand and report a failed upload", async () => {
  state.structured = null;
  state.job = job("job-1");
  state.jobs = page("jobs", [job("job-1")], "Exhausted");
  state.feedback = page(
    "feedback",
    [
      {
        authorName: "Synthetic manager",
        canDelete: true,
        canEdit: true,
        category: "hotel",
        comment: "Quiet rooms.",
        createdAt: 1,
        id: "feedback-1",
        job: job("job-1"),
        photos: [],
        updatedAt: 1,
        vendorName: "",
        vendorRating: null,
      },
    ],
    "CanLoadMore"
  );
  const uploads = [];
  globalThis.fetch = (url, init) => {
    uploads.push([url, init.method, init.headers["Content-Type"]]);
    return Promise.resolve({ ok: false });
  };
  await mount("?jobCardId=job-1");
  const container = drawer();
  expect(queries.some(([name]) => name === "list")).toBe(false);
  await press("Earlier team notes");
  expect(lastArgs("list")).toEqual({ jobCardId: "job-1" });
  await act(async () => button(container, "Load more feedback").click());
  expect(loads).toEqual([["feedback", 20]]);
  const textarea = container.querySelector("textarea");
  await write(textarea, "Coach was late.");
  await act(async () =>
    container
      .querySelector("form")
      .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
  );
  expect(mutations).toEqual([
    [
      "create",
      {
        category: "overall",
        comment: "Coach was late.",
        jobCardId: "job-1",
        vendorName: "",
        vendorRating: null,
      },
    ],
  ]);
  // Editing sends the words of the feedback, and what the changed one held before.
  await act(async () => button(container, "Edit feedback").click());
  await write(container.querySelector("article textarea"), "Quiet rooms, late breakfast.");
  const saveEdit = () =>
    act(async () =>
      container
        .querySelector("article form")
        .dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
    );
  const message = "“Comments” is now Cold rooms.";
  state.answers = [{ changedMeanwhile: { message, now: { comment: "Cold rooms." } } }];
  await saveEdit();
  expect(container.querySelector('article form [role="alert"]').textContent).toBe(message);
  expect(container.querySelector("article textarea").value).toBe("Quiet rooms, late breakfast.");
  // Saving again is on purpose: it is made on what the other person saved.
  await saveEdit();
  expect(container.querySelector("article form")).toBeNull();
  expect(mutations.at(-2)[1].seen).toEqual({ comment: "Quiet rooms." });
  expect(mutations.at(-1)).toEqual([
    "update",
    {
      answersClash: true,
      category: "hotel",
      comment: "Quiet rooms, late breakfast.",
      feedbackId: "feedback-1",
      seen: { comment: "Cold rooms." },
      vendorName: "",
      vendorRating: null,
    },
  ]);
  const input = container.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", {
    configurable: true,
    value: [new dom.window.File(["synthetic"], "coach one.png", { type: "image/png" })],
  });
  await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
  expect(uploads).toEqual([
    [
      "/api/portal/post-tour/photos?feedbackId=feedback-1&fileName=coach+one.png",
      "POST",
      "image/png",
    ],
  ]);
  expect(container.textContent).toContain("Photo upload failed. Your comments are saved.");
});
