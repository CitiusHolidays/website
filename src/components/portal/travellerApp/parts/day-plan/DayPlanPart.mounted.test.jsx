import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { dialogIsIn, until } from "@/components/portal/portalTestWaits";

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards?tab=app&part=day-plan&full=1",
});

const stop = (id, time, place) => ({
  endTime: null,
  id,
  mapPlace: null,
  meetingPoint: null,
  note: null,
  place,
  time,
});
const PUBLISHED = {
  changeNote: null,
  days: [
    {
      date: "2027-01-16",
      stops: [stop("coaches", "08:30", "Coaches leave"), stop("lunch", "13:00", "Lunch")],
      title: "Gulmarg",
    },
  ],
  id: "published-1",
  revision: 1,
  text: null,
  title: "Kashmir",
  updatedAt: 1000,
  updatedByName: "Meera Iyer",
  version: 1,
};
const plan = (over) => ({
  draft: null,
  groupCode: null,
  lastVersion: 1,
  published: PUBLISHED,
  readerCount: 90,
  travelBatchId: null,
  travelEndDate: "2027-01-16",
  travellerCount: 90,
  travelStartDate: "2027-01-16",
  ...over,
});
const DRAFT = { ...PUBLISHED, id: "draft-1", revision: 4, version: 2 };
const GROUP = {
  groupCode: "SRI-B",
  lastVersion: 0,
  published: null,
  readerCount: 0,
  travelBatchId: "batch-b",
  travellerCount: 40,
};

/** Whether the page is wide enough for the board. */
let room = true;
/** The command the server turns down. */
let refused = null;
const calls = [];
const listeners = new Set();
let data;
let parts;
let root;
let host;

/** Does it, and lets what follows from it happen. */
const settled = (change) =>
  act(() => {
    change();
    return Promise.resolve();
  });

/** A value the page follows: what the server sends, and the address. */
const follow = (read) =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
const tell = () => {
  for (const listener of listeners) {
    listener();
  }
};
const send = (plans) =>
  settled(() => {
    data = { plans, proposalText: "" };
    tell();
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of [
    "Element",
    "Event",
    "HTMLAnchorElement",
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
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.HTMLElement.prototype.scrollIntoView = nothing;
  dom.window.matchMedia = (media) => ({
    addEventListener: nothing,
    matches: room && String(media).includes("48rem"),
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  const replaceState = dom.window.history.replaceState.bind(dom.window.history);
  dom.window.history.replaceState = (...args) => {
    replaceState(...args);
    tell();
  };
  mock.module("next/navigation", () => ({
    usePathname: () => "/portal/job-cards",
    useRouter: () => ({ push: nothing, replace: nothing }),
    useSearchParams: () => new URLSearchParams(follow(() => window.location.search)),
  }));
  mock.module("convex/react", () => ({
    useMutation: (reference) => (args) => {
      const [, name] = getFunctionName(reference).split(":");
      calls.push({ args, name });
      if (name === refused) {
        return Promise.reject(new Error("Refused"));
      }
      return Promise.resolve(
        name === "publish" ? { id: "published-2", version: 2 } : { id: "draft-1", revision: 5 }
      );
    },
    usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
    useQuery: () => follow(() => data),
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("@/components/portal/PortalConfirmDialog"),
    import("@/components/portal/PortalToast"),
    import("../../partPlace"),
    import("./DayPlanPart"),
  ]);
  parts = Object.assign({}, ...loaded, { DayPlanPart: loaded[4].default });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  room = true;
  refused = null;
  window.localStorage.clear();
  dom.window.history.replaceState(null, "", "/portal/job-cards?tab=app&part=day-plan&full=1");
});
afterAll(() => dom.window.close());

async function open(plans) {
  data = { plans, proposalText: "" };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { DayPlanPart, PartPlaceContext, PortalConfirmProvider, PortalToastProvider } = parts;
  const place = {
    full: true,
    jobCardId: "job-1",
    jobCode: "JC/1",
    jobName: "Himadri Seeds",
    page: true,
    part: "day-plan",
    title: "Day plan",
  };
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <PortalConfirmProvider>
          <PartPlaceContext value={place}>
            <DayPlanPart />
          </PartPlaceContext>
        </PortalConfirmProvider>
      </PortalToastProvider>
    )
  );
  // The drag code arrives in its own time.
  await act(async () => {
    await Promise.all([import("./planDrag"), import("./boardDrag")]);
    await wait(0);
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const button = (words) =>
  [...document.querySelectorAll("button")].find(({ textContent }) => textContent.includes(words));
const press = (words) => act(async () => button(words).click());
const field = (name) =>
  [...document.querySelectorAll("input, textarea")].find(
    ({ id }) => document.querySelector(`label[for="${id}"]`)?.textContent.trim() === name
  );
const write = (input, value) =>
  settled(() => {
    const { set } = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value");
    set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const type = (name, value) => write(field(name), value);

test("what is typed and which stop is open survive a look at another group", async () => {
  await open([plan({ draft: DRAFT }), plan(GROUP)]);
  await press("Coaches leave");
  await type("What happens", "Coaches leave at dawn");
  await press("SRI-B");
  expect(window.location.search).toContain("group=batch-b");
  expect(field("What happens")).toBeUndefined();
  await press("Whole trip");
  expect(field("What happens").value).toBe("Coaches leave at dawn");

  await act(() => wait(900));
  expect(calls.map(({ name }) => name)).toEqual(["saveDraft"]);
  expect(calls[0].args).toMatchObject({
    draftId: "draft-1",
    expectedRevision: 4,
    jobCardId: "job-1",
  });
  expect(calls[0].args.days[0].stops[0].place).toBe("Coaches leave at dawn");
});

test("when someone else saved first, both versions are kept until one is chosen", async () => {
  await open([plan({ draft: DRAFT })]);
  await press("Coaches leave");
  await type("What happens", "Mine");
  const theirs = {
    ...DRAFT,
    days: [{ ...DRAFT.days[0], stops: [stop("coaches", "08:30", "Theirs")] }],
    revision: 5,
    updatedByName: "Rohan Das",
  };
  await send([plan({ draft: theirs })]);
  expect(host.textContent).toContain("Rohan Das changed this plan");
  expect(field("What happens").value).toBe("Mine");
  await act(() => wait(900));
  expect(calls).toEqual([]);
  expect(host.querySelector("header").textContent).toContain(
    "Not saved until you choose a version"
  );
  await press("Choose a version");
  expect(document.activeElement).toBe(host.querySelector('[role="alert"]'));

  await press("Keep mine");
  expect(button("Choose a version")).toBeUndefined();
  expect(host.contains(document.activeElement)).toBe(true);
  await act(() => wait(900));
  expect(calls[0].args).toMatchObject({ expectedRevision: 5 });
  expect(calls[0].args.days[0].stops[0].place).toBe("Mine");
});

test("a second version is published with the note travellers read, and never without it", async () => {
  const changed = {
    ...DRAFT,
    days: [{ ...DRAFT.days[0], stops: [stop("coaches", "08:00", "Coaches leave")] }],
  };
  await open([plan({ draft: changed })]);
  await press("Review and publish");
  await until(dialogIsIn);
  const dialog = () => document.querySelector('[role="dialog"]');
  expect(dialog().textContent).toContain("90 people");
  expect(dialog().textContent).not.toContain("old text");
  const publish = () => press("Publish version 2");
  await publish();
  expect(calls).toEqual([]);

  await write(dialog().querySelector("textarea"), "Coaches leave half an hour earlier.");
  await publish();
  expect(calls).toEqual([
    {
      args: {
        changeNote: "Coaches leave half an hour earlier.",
        draftId: "draft-1",
        expectedRevision: 4,
      },
      name: "publish",
    },
  ]);
});

test("a draft's old text stays beside its days until they are published, and publishing says it goes", async () => {
  const text = "Day 1: Drive to Gulmarg.";
  const old = { lastVersion: 0, published: null };
  await open([plan({ ...old, draft: { ...DRAFT, text } })]);
  expect(host.textContent).toContain(text);
  expect(button("Coaches leave")).toBeDefined();
  refused = "publish";
  await press("Review and publish");
  await until(dialogIsIn);
  const dialog = () => document.querySelector('[role="dialog"]');
  expect(dialog().textContent).toContain("old text, from before day plans, goes for good");
  await press("Publish version 1");
  expect(calls.map(({ name }) => name)).toEqual(["publish"]);
  expect(dialog()).not.toBeNull();
  expect(host.textContent).toContain(text);

  refused = null;
  await press("Publish version 1");
  await send([plan()]);
  expect(host.textContent).not.toContain(text);
});

test("an old draft starts with the trip's dates, but not again once its days were taken out", async () => {
  const from = { lastVersion: 0, published: null };
  const old = { ...DRAFT, days: [], text: "Day 1: Drive to Gulmarg." };
  await open([plan({ ...from, draft: { ...old, revision: 0 } })]);
  expect(button("Sat 16")).toBeDefined();
  await send([plan({ ...from, draft: old })]);
  expect(button("Sat 16")).toBeUndefined();
  expect(host.textContent).toContain(old.text);
});

test("the phone of a group that reads the trip's plan has the note its travellers got", async () => {
  const published = { ...PUBLISHED, changeNote: "Coaches leave earlier." };
  await open([plan({ published }), plan(GROUP)]);
  const phone = () => document.querySelector('[data-testid="traveller-phone"]').textContent;
  expect(phone()).toContain("Coaches leave earlier.");
  await press("SRI-B");
  expect(phone()).toContain("Coaches leave earlier.");
});

test("work stuck in one plan asks before a link while another is on screen, and is let go of", async () => {
  await open([plan({ draft: DRAFT }), plan(GROUP)]);
  await press("Coaches leave");
  await type("What happens", "Mine");
  await send([plan({ draft: { ...DRAFT, revision: 5 } }), plan(GROUP)]);
  await press("SRI-B");
  const link = host.appendChild(document.createElement("a"));
  link.href = "/portal/dashboard";
  const left = mock((event) => event.preventDefault());
  link.addEventListener("click", left);
  await act(async () => link.click());
  await until(() => document.querySelector("[role=alertdialog]"));
  expect(left).not.toHaveBeenCalled();
  await press("Discard changes");
  await until(() => left.mock.calls.length > 0);
  await press("Whole trip");
  expect(field("What happens").value).toBe("Coaches leave");
  expect(calls).toEqual([]);
});

const TWO_DAYS = {
  ...DRAFT,
  days: [
    ...PUBLISHED.days,
    { date: "2027-01-17", stops: [stop("walk", "10:00", "Old city walk")], title: "Free day" },
  ],
};
const goToBoard = () =>
  dom.window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${window.location.search}&view=board`
  );
/** What each day of the board holds, in order. */
const board = () =>
  [...document.querySelectorAll("[data-day-key]")].map((day) =>
    [...day.querySelectorAll("[data-stop-id]")].map(({ dataset }) => dataset.stopId)
  );
const card = (id) => document.querySelector(`[data-stop-id="${id}"] button`);

/** Days 200 wide side by side, stops 70 apart from 60 down. */
function layOut() {
  const original = window.Element.prototype.getBoundingClientRect;
  window.Element.prototype.getBoundingClientRect = function box() {
    const days = [...document.querySelectorAll("[data-day-key]")];
    const day = days.indexOf(this.closest("[data-day-key]"));
    const own = this.closest("[data-stop-id]");
    const at = own ? [...own.parentElement.querySelectorAll("[data-stop-id]")].indexOf(own) : -1;
    const [x, y, width, height] =
      day < 0 ? [0, 0, 1000, 800] : [day * 200, own ? 60 + at * 70 : 0, 188, own ? 60 : 500];
    return new window.DOMRect(x, y, width, height);
  };
  return () => {
    window.Element.prototype.getBoundingClientRect = original;
  };
}
const point = (target, name, x, y) =>
  act(async () => {
    target.dispatchEvent(
      new window.PointerEvent(name, {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: x,
        clientY: y,
        isPrimary: true,
      })
    );
    await wait(20);
  });
const key = (code) =>
  act(async () => {
    document.activeElement.dispatchEvent(
      new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, code, key: code })
    );
    await wait(20);
  });

test("a stop half typed stays open, as typed, when the view changes and back", async () => {
  await open([plan({ draft: TWO_DAYS })]);
  await press("Gulmarg");
  await press("Coaches leave");
  await type("What happens", "Coaches go");
  await press("Board");
  expect(window.location.search).toContain("view=board");
  expect(field("What happens").value).toBe("Coaches go");
  await type("What happens", "Coaches go early");
  await press("Days");
  expect(field("What happens").value).toBe("Coaches go early");
  await act(async () => document.querySelector('[aria-label="Undo"]').click());
  expect(field("What happens").value).toBe("Coaches leave");
});

test("a stop dragged to another day keeps its time, says it is out of order, and is saved", async () => {
  goToBoard();
  const undo = layOut();
  await open([plan({ draft: TWO_DAYS })]);
  await point(card("lunch"), "pointerdown", 50, 160);
  await point(document, "pointermove", 60, 170);
  await point(document, "pointermove", 250, 80);
  await point(document, "pointerup", 250, 80);
  expect(board()).toEqual([["coaches"], ["lunch", "walk"]]);
  expect(card("lunch").textContent).toContain("13:00");
  expect(host.textContent).toContain("Out of order");
  expect(field("What happens")).toBeUndefined();
  await act(() => wait(900));
  expect(calls[0].args.days[1].stops.map(({ id, time }) => [id, time])).toEqual([
    ["lunch", "13:00"],
    ["walk", "10:00"],
  ]);
  undo();
});

test("with the keys a stop goes to its time in the next day, and Escape leaves it", async () => {
  goToBoard();
  const undo = layOut();
  await open([plan({ draft: TWO_DAYS })]);
  await act(async () => card("lunch").focus());
  await key("Space");
  await key("ArrowRight");
  await key("Escape");
  expect(board()).toEqual([["coaches", "lunch"], ["walk"]]);
  await key("Space");
  await key("ArrowRight");
  await key("Space");
  expect(board()).toEqual([["coaches"], ["walk", "lunch"]]);
  expect(document.body.textContent).toContain("Lunch is now number 2 of day 2.");
  undo();
});

test("a link to the board opens Days on a phone, with no view to choose", async () => {
  room = false;
  goToBoard();
  await open([plan({ draft: TWO_DAYS })]);
  expect(board()).toEqual([]);
  expect(button("Board")).toBeUndefined();
  expect(document.querySelector('[aria-label="Days of the plan"]')).not.toBeNull();
});
