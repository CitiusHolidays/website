import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { dialogIsGone, dialogIsIn, until } from "@/components/portal/portalTestWaits";

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/destination-pages",
});
const guide = (id, title, { matches = [], ...over } = {}) => ({
  draft: { intro: "", matches, sections: [], title },
  hasUnpublishedChanges: false,
  id,
  photo: null,
  published: null,
  publishedAt: 1_797_000_000_000,
  revision: 2,
  tripCount: 0,
  trips: [],
  updatedAt: 1_797_000_000_000,
  updatedByName: "Asha Rao",
  ...over,
});
const KASHMIR = guide("g-1", "Kashmir", { matches: ["srinagar"] });
const KERALA = guide("g-2", "Kerala", { publishedAt: null });
const TRIP = { clientName: "Himgiri Cements", jobCardId: "job-1", jobCode: "JC/112" };

const calls = [];
const pushed = [];
const listeners = new Set();
let answers;
let answer;
let parts;
let root;
let host;

const settled = (step) =>
  act(() => {
    step();
    return Promise.resolve();
  });
const change = (over) =>
  settled(() => {
    Object.assign(answers, over);
    for (const listener of listeners) {
      listener();
    }
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: dom.window.navigator,
  });
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLAnchorElement",
    "HTMLButtonElement",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
    "SVGElement",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.ResizeObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 5);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.Element.prototype.getClientRects = () => [{}];
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    matches: String(media).includes("min-width"),
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useMutation: (reference) => (args) => {
      calls.push([getFunctionName(reference), args]);
      return Promise.resolve().then(() => answer(args));
    },
    usePaginatedQuery: nothing,
    useQuery: (reference) =>
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => answers[getFunctionName(reference)]
      ),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("./DestinationPagesWorkspace"),
    import("./DestinationPageWorkspace"),
  ]);
  parts = Object.assign({}, ...loaded, { List: loaded[4].default, Page: loaded[5].default });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  pushed.length = 0;
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const ROUTER = { prefetch: nothing, push: (href) => pushed.push(href) };
async function show(content, over) {
  answer = () => null;
  answers = {
    "crm/destinationGuides:list": [KASHMIR, KERALA],
    "crm/destinationGuides:tripsWithoutPage": { more: false, trips: [] },
    ...over,
  };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { AppRouterContext, PortalConfirmProvider, PortalToastProvider } = parts;
  await act(async () =>
    root.render(
      <AppRouterContext value={ROUTER}>
        <PortalToastProvider>
          <PortalConfirmProvider>{content()}</PortalConfirmProvider>
        </PortalToastProvider>
      </AppRouterContext>
    )
  );
}
const showList = (over) => show(() => <parts.List />, over);
const showPage = (page) =>
  show(() => <parts.Page guideId="g-1" />, { "crm/destinationGuides:get": page });

const named = (name) =>
  [...document.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const press = (name) =>
  settled(() => {
    named(name).focus();
    named(name).click();
  });
const write = (field, value) =>
  settled(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const dialog = () => document.querySelector('[role="dialog"]');
const question = () => document.querySelector('[role="alertdialog"]');
const tableRows = () =>
  [...host.querySelectorAll("tbody tr")].map((row) =>
    [...row.querySelectorAll("td")].map((cell) => cell.textContent)
  );

test("each page says what it holds, who reads it and whether travellers can", async () => {
  await showList();
  expect(tableRows()[0].slice(1, 5)).toEqual(["Srinagar", "0 of 8", "0", "Published"]);
  expect(tableRows()[1][4]).toBe("Draft");
  const link = host.querySelector('tbody a[href="/portal/destination-pages/g-1"]');
  expect(link).not.toBeNull();
  expect(host.textContent).not.toContain("no destination page.");
});

test("trips without a page are counted, and each is a way to its own choice", async () => {
  const trip = { ...TRIP, destination: "Almaty", travelStartDate: "2027-01-09" };
  await showList({
    "crm/destinationGuides:tripsWithoutPage": { more: false, trips: [trip] },
  });
  expect(host.textContent).toContain("1 trip has no destination page. One goes to Almaty.");
  const link = host.querySelector('a[href="/portal/job-cards/job-1?tab=app&part=destination"]');
  expect(link.closest("ul").hidden).toBe(true);
  await press("See it");
  expect(link.closest("ul").hidden).toBe(false);
  expect(link.textContent).toContain("09/01/2027");
});

test("a new page needs only its name, and opens at its own address", async () => {
  await showList();
  answer = () => ({ id: "g-3", revision: 1 });
  await press("Add a destination");
  await until(dialogIsIn);
  const field = dialog().querySelector("input");
  await until(() => document.activeElement === field);
  await press("Add and open");
  expect(calls).toEqual([]);
  await write(field, " kashmir ");
  await press("Add and open");
  expect(dialog().textContent).toContain("Kashmir is already here. Open it from the list.");
  expect(calls).toEqual([]);
  await write(field, " Bali ");
  await press("Add and open");
  await until(dialogIsGone);
  expect(calls).toEqual([
    [
      "crm/destinationGuides:saveDraft",
      { content: { intro: "", matches: [], sections: [], title: "Bali" }, expectedRevision: 0 },
    ],
  ]);
  expect(pushed).toEqual(["/portal/destination-pages/g-3"]);
});

test("a refused page keeps its name in the form", async () => {
  await showList();
  answer = () => {
    throw new ConvexError("Bali is already in the library");
  };
  await press("Add a destination");
  await until(dialogIsIn);
  await write(dialog().querySelector("input"), "Bali");
  await press("Add and open");
  await until(() => dialog().querySelector('[role="alert"]'));
  expect(dialog().textContent).toContain("Bali is already in the library");
  expect(dialog().querySelector("input").value).toBe("Bali");
  expect(pushed).toEqual([]);
});

const askToRemove = async () => {
  await press("More actions for Kashmir");
  await until(() => named("Remove this page"));
  await press("Remove this page");
};

test("a page in use names its trips and offers no removal", async () => {
  await showPage({ ...KASHMIR, tripCount: 3, trips: [TRIP] });
  await askToRemove();
  await until(dialogIsIn);
  expect(dialog().textContent).toContain("Kashmir is used by 3 trips");
  expect(dialog().textContent).toContain("Two more trips use it that your login does not open.");
  const link = dialog().querySelector("a");
  expect(link.textContent).toContain("Himgiri Cements");
  expect(link.getAttribute("href")).toBe("/portal/job-cards/job-1?tab=app&part=destination");
  expect(dialog().textContent).not.toContain("Remove");
  expect(calls).toEqual([]);
});

test("a page that no trip uses is asked about first, and the list opens after it", async () => {
  await showPage(KASHMIR);
  await askToRemove();
  await until(question);
  expect(question().textContent).toContain("Remove Kashmir?");
  expect(question().textContent).toContain("No trip uses this page.");
  expect(calls).toEqual([]);
  const hold = question().querySelector('[data-testid="portal-confirm-hold"]');
  expect(hold.textContent).toContain("Hold to remove");
  await settled(() =>
    hold.dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, key: " " }))
  );
  await until(() => pushed.length > 0 && !question());
  expect(calls).toEqual([["crm/destinationGuides:remove", { guideId: "g-1" }]]);
  expect(pushed).toEqual(["/portal/destination-pages"]);
});

test("a page that someone removed says so and leads back to the list", async () => {
  await showPage(KASHMIR);
  await change({ "crm/destinationGuides:get": null });
  expect(host.textContent).toContain("This destination page is not available");
  expect(host.querySelector('a[href="/portal/destination-pages"]')).not.toBeNull();
});
