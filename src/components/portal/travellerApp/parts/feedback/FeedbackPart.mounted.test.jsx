import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { until } from "@/components/portal/portalTestWaits";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards/job-1?tab=app&part=feedback",
});
const noop = () => undefined;
const PLACE = {
  full: false,
  jobCardId: "job-1",
  jobCode: "JC/1",
  jobName: "Himadri Seeds",
  page: false,
  part: "feedback",
  title: "Feedback",
};
const DAY = 86_400_000;
const day = (ahead) => new Date(Date.now() + ahead * DAY).toISOString().slice(0, 10);
const shown = (iso) => iso.split("-").reverse().join("/");

/** The made-up server. `calls` holds what was sent to it. */
const server = {};
const listeners = new Set();
let version = 0;
const redraw = () => {
  version += 1;
  for (const listener of listeners) {
    listener();
  }
};
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const readVersion = () => version;

mock.module("convex/react", () => ({
  useMutation: (reference) => async (args) => {
    server.calls.push([getFunctionName(reference), args]);
    await server.onCall(args);
  },
  usePaginatedQuery: (reference) => {
    useSyncExternalStore(subscribe, readVersion);
    const results = server.pages[getFunctionName(reference)] ?? [];
    return { loadMore: server.loadMore, results, status: server.status };
  },
  useQueries: () => {
    useSyncExternalStore(subscribe, readVersion);
    return server.answers;
  },
  useQuery: () => null,
}));

let createRoot;
let FeedbackPart;
let PartPlaceContext;
let PortalConfirmProvider;
let PortalToastProvider;
let root;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "history",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "FocusEvent",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "SVGElement",
    "navigator",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ]) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: dom.window[name],
      writable: true,
    });
  }
  globalThis.PointerEvent = dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  dom.window.matchMedia = (media) => ({
    addEventListener: noop,
    matches: false,
    media,
    removeEventListener: noop,
  });
  [
    { createRoot },
    { default: FeedbackPart },
    { PartPlaceContext },
    { PortalConfirmProvider },
    { PortalToastProvider },
  ] = await Promise.all([
    import("react-dom/client"),
    import("./FeedbackPart"),
    import("../../partPlace"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
  ]);
});
beforeEach(() => {
  setOnline(true);
  Object.assign(server, {
    answers: {
      feedback: { closedAt: null, inApp: true },
      summary: { feedback: { closed: false, opensOn: day(-2) }, groups: 1 },
    },
    calls: [],
    loadMore: noop,
    onCall: ({ open }) => {
      server.answers = {
        ...server.answers,
        feedback: { closedAt: open ? null : Date.now(), inApp: true },
      };
      redraw();
    },
    pages: {},
    status: "Exhausted",
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

function setOnline(online) {
  Object.defineProperty(dom.window.navigator, "onLine", { configurable: true, value: online });
}
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
async function mount(place = PLACE) {
  const container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PartPlaceContext value={place}>
            <FeedbackPart />
          </PartPlaceContext>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  await settle();
  return container;
}
const button = (name, scope = document) =>
  [...scope.querySelectorAll("button")].find((item) => item.textContent.trim() === name);
async function press(name, scope) {
  const target = button(name, scope);
  target.focus();
  await act(async () => target.click());
  await settle();
}
const phoneHasForm = (part) =>
  part.querySelector('[data-testid="traveller-phone"]').textContent.includes("Send");
const question = () => document.querySelector('[role="alertdialog"]');
/** Presses the part's button and answers the question it asks. */
async function ask(name, part, reply) {
  await press(name, part);
  await until(question);
  const words = question().textContent;
  await press(reply, question());
  await until(() => !question());
  return words;
}
const answer = (source) => ({ source });

test("Closing says what it does to someone who is writing, and the same button opens it again", async () => {
  const part = await mount();
  expect(part.textContent).toContain(`Open to travellers from ${shown(day(-2))}`);
  expect(phoneHasForm(part)).toBe(true);
  const words = await ask("Close feedback", part, "Leave it open");
  expect(words).toContain("someone who is writing now");
  expect(words).toContain("What was sent stays");
  expect(server.calls).toEqual([]);

  await ask("Close feedback", part, "Close feedback");
  expect(part.textContent).toContain("Travellers cannot send feedback or add photos.");
  expect(phoneHasForm(part)).toBe(false);
  await press("Open it again", part);
  expect(document.activeElement).toBe(button("Close feedback", part));
  const name = "crm/travelerFeedback:setAppFeedbackOpen";
  expect(server.calls).toEqual([
    [name, { jobCardId: "job-1", open: false }],
    [name, { jobCardId: "job-1", open: true }],
  ]);
});

test("The button behind the question is not busy, because nothing is sent yet", async () => {
  const part = await mount();
  await press("Close feedback", part);
  await until(question);
  const [behind] = [...part.querySelectorAll("button")].filter(({ textContent }) =>
    textContent.includes("Close feedback")
  );
  expect(behind.disabled).toBe(false);
  expect(behind.getAttribute("aria-busy")).toBeNull();
  await press("Leave it open", question());
  await until(() => document.activeElement === behind);
  expect(server.calls).toEqual([]);
});

test("Before the last day it can be kept closed, and nothing offers to open it early", async () => {
  server.answers.summary.feedback.opensOn = day(20);
  const part = await mount();
  expect(part.textContent).toContain(`Closed. It opens automatically on ${shown(day(20))}`);
  expect(part.textContent).toContain("No answers yet");
  await ask("Keep it closed", part, "Keep it closed");
  expect(part.textContent).toContain(`It will not open automatically on ${shown(day(20))}`);
  expect(phoneHasForm(part)).toBe(false);
  await press(`Let it open on ${shown(day(20))}`, part);
  expect(part.textContent).toContain(`Closed. It opens automatically on ${shown(day(20))}`);
  expect(server.calls.map(([, { open }]) => open)).toEqual([false, true]);
});

test("Answers from the app stand beside those from links and the team's notes, each with its way there", async () => {
  server.pages = {
    "crm/postTourFeedback:list": [{ id: "note-1" }],
    "crm/travelerFeedback:listResponses": [answer("app"), answer("app"), answer(undefined)],
  };
  const part = await mount();
  expect(part.textContent).toContain("3 answers: 2 from the app, 1 from feedback links");
  expect(part.textContent).toContain("1 note");
  expect([...part.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(
    ["travellers", "report", "managers"].map(
      (view) => `/portal/post-tour-feedback?jobCardId=job-1&view=${view}`
    )
  );
});

test("Every page of answers is counted before a number is shown", async () => {
  const asked = [];
  server.loadMore = (count) => asked.push(count);
  server.status = "CanLoadMore";
  server.pages = { "crm/travelerFeedback:listResponses": [answer("app")] };
  const part = await mount();
  expect(asked).toEqual([100]);
  expect(part.textContent).not.toContain("1 answer");
  server.status = "Exhausted";
  await act(async () => redraw());
  expect(part.textContent).toContain("1 answer: 1 from the app");
});

test("Groups that end on different days are each named with their own", async () => {
  server.pages = {
    "crm/jobCards:listTravelBatches": [
      { batchCode: "SRI-B", batchReference: "", travelEndDate: day(3), travelStartDate: "" },
      { batchCode: "SRI-A", batchReference: "", travelEndDate: day(-2), travelStartDate: "" },
    ],
  };
  const part = await mount();
  expect(part.textContent).toContain(`SRI-A on ${shown(day(-2))}, SRI-B on ${shown(day(3))}`);
  expect(part.textContent).toContain(`from ${shown(day(-2))}, each group on its own last day`);
});

test("Someone who works on one group reads the answers and gets no button", async () => {
  server.answers = {
    feedback: new ConvexError("FORBIDDEN"),
    summary: new ConvexError("FORBIDDEN"),
  };
  const part = await mount();
  expect(part.textContent).toContain("You cannot open or close feedback here");
  expect(part.querySelectorAll("a")).toHaveLength(3);
  expect(button("Close feedback", part)).toBeUndefined();
});

test("A trip that travellers do not see says that nobody can send", async () => {
  server.answers.feedback.inApp = false;
  const part = await mount();
  expect(part.textContent).toContain("Travellers do not see this trip yet");
  expect(part.textContent).toContain("Nobody can send feedback");
  expect(phoneHasForm(part)).toBe(false);
  expect(button("Keep it closed", part)).toBeDefined();
});

test("A refusal and a lost line are said beside the button, and change nothing", async () => {
  server.answers.feedback.closedAt = Date.now();
  server.onCall = () => {
    throw new ConvexError("Job Card not found or not assigned to you");
  };
  const part = await mount();
  await press("Open it again", part);
  expect(part.querySelector('[role="alert"]').textContent).toContain("not assigned to you");
  expect(server.calls).toHaveLength(1);
  setOnline(false);
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  await press("Open it again", part);
  expect(part.querySelector('[role="alert"]').textContent).toContain("You are offline");
  expect(server.calls).toHaveLength(1);
});

test("While it loads there is no button and no claim", async () => {
  server.answers = {};
  server.status = "LoadingFirstPage";
  const part = await mount();
  expect(part.querySelectorAll("button.portal-small-btn")).toHaveLength(0);
  expect(part.textContent).not.toContain("No answers yet");
  expect(part.textContent).not.toContain("You cannot open");
});
