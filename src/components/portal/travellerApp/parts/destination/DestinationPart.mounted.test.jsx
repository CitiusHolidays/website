import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { JSDOM } from "jsdom";
import { act, useSyncExternalStore } from "react";
import { dialogIsGone, dialogIsIn, until } from "@/components/portal/portalTestWaits";

const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards/job-1?tab=app&part=destination",
});
const TRIP = "crm/destinationGuides:forTrip";
const SACRED = "crm/tripSacredPlaces:forTrip";
const content = (title, over) => ({
  intro: `About ${title}`,
  matches: [],
  sections: [],
  title,
  ...over,
});
const KASHMIR = content("Kashmir", {
  sections: [
    {
      body: "Said with a smile.",
      kind: "usefulWords",
      rows: [{ label: "Thank you", value: "Shukriya" }],
      title: "Useful words",
    },
  ],
});
const page = (published, tripCount = 2) => ({ photo: null, published, tripCount });
const trip = (over) => ({
  choices: [
    { id: "g-1", published: true, title: "Bali" },
    { id: "g-2", published: true, title: "Kashmir" },
  ],
  chosenId: "g-2",
  note: "Meet at the lake.",
  page: page(KASHMIR),
  suggestedId: "g-2",
  ...over,
});
const row = (id, title, matches) => ({
  draft: content(title, { matches }),
  hasUnpublishedChanges: false,
  id,
  photo: null,
  publishedAt: 1000,
  revision: 1,
  tripCount: 2,
  updatedAt: 1000,
  updatedByName: "Asha Rao",
});

const calls = [];
const listeners = new Set();
let answers;
let answer;
/** What the server holds: the page may not have heard of it yet. */
let stored;
let parts;
let root;
let host;

const settled = (step) =>
  act(() => {
    step();
    return Promise.resolve();
  });
const tell = (over) => {
  Object.assign(answers, over);
  for (const listener of listeners) {
    listener();
  }
};
const change = (over) => settled(() => tell(over));
const follow = (read) =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, read);
const setOnline = (online) =>
  settled(() => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: online });
    window.dispatchEvent(new window.Event(online ? "online" : "offline"));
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
    matches: false,
    media: String(media),
    removeEventListener: nothing,
  });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("convex/react", () => ({
    useMutation: () => (args) => {
      calls.push(args);
      return Promise.resolve().then(() => answer(args));
    },
    useQueries: () => ({ trip: follow(() => answers[TRIP]) }),
    useQuery: (reference, args) => {
      const value = follow(() => answers[getFunctionName(reference)]);
      return args === "skip" ? undefined : value;
    },
  }));
  const loaded = await Promise.all([
    import("react-dom/client"),
    import("next/dist/shared/lib/app-router-context.shared-runtime"),
    import("@/components/portal/PortalConfirmDialog"),
    import("../../partPlace"),
    import("./DestinationPart"),
  ]);
  parts = Object.assign({}, ...loaded, { Part: loaded.at(-1).default });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  calls.length = 0;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const PLACE = {
  full: false,
  jobCardId: "job-1",
  jobCode: "JC/1",
  jobName: "Himgiri",
  page: false,
  part: "destination",
  title: "Destination page",
};
const ROUTER = { prefetch: nothing, push: nothing };
const NOTE_CHANGED = "Someone else changed this note. Yours is still here and is not saved.";
const PAGE_CHANGED = "Someone else chose another destination page. Nothing was saved.";
/** The server's own rule: nothing is saved over what the page did not show. */
function refuseStale(seen) {
  if (seen && seen.note !== stored.note) {
    throw new ConvexError(NOTE_CHANGED);
  }
  if (seen && seen.guideId !== stored.guideId) {
    throw new ConvexError(PAGE_CHANGED);
  }
}
async function open(over) {
  answers = {
    "crm/destinationGuides:list": [
      row("g-1", "Bali", ["ubud"]),
      row("g-2", "Kashmir", ["srinagar"]),
    ],
    "crm/jobCards:getCommandCenter": { jobCard: { destination: "Srinagar & Gulmarg" } },
    [SACRED]: { hasEndDate: true, siteIds: ["kedarnath"] },
    [TRIP]: trip(over),
  };
  stored = { guideId: answers[TRIP].chosenId, note: answers[TRIP].note };
  /** The server saves, and the page hears of it before the call is answered, as Convex does. */
  answer = ({ guideId, note, seen }) => {
    refuseStale(seen);
    const title = { "g-1": "Bali", "g-2": "Kashmir" }[guideId];
    stored = { guideId, note };
    tell({
      [TRIP]: {
        ...answers[TRIP],
        chosenId: guideId,
        note,
        page: title ? page(content(title)) : null,
      },
    });
    return null;
  };
  host = document.body.appendChild(document.createElement("div"));
  root = parts.createRoot(host);
  const { AppRouterContext, Part, PartPlaceContext, PortalConfirmProvider } = parts;
  await act(async () =>
    root.render(
      <AppRouterContext value={ROUTER}>
        <PortalConfirmProvider>
          <PartPlaceContext value={PLACE}>
            <Part />
          </PartPlaceContext>
        </PortalConfirmProvider>
      </AppRouterContext>
    )
  );
}

const named = (name) =>
  [...document.querySelectorAll("button")].find(
    (one) => (one.getAttribute("aria-label") ?? one.textContent.trim()) === name
  );
const press = (name) =>
  settled(() => {
    named(name).focus();
    named(name).click();
  });
const field = () => host.querySelector("textarea");
const write = (value) =>
  settled(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(
      field(),
      value
    );
    field().dispatchEvent(new window.Event("input", { bubbles: true }));
  });
const dialog = () => document.querySelector('[role="dialog"]');
const phone = () => host.querySelector('[data-testid="traveller-phone"]').textContent;
const radios = () => [...dialog().querySelectorAll("label")].map((label) => label.textContent);

test("the phone shows what is published, pairs as pairs, with this trip's note", async () => {
  await open();
  expect(host.textContent).toContain(
    "Suggested because this trip goes to Srinagar & Gulmarg. Used by 2 trips."
  );
  expect(phone()).toContain("About Kashmir");
  expect(phone()).toContain("For this tripMeet at the lake.");
  const pair = host.querySelector('[data-testid="traveller-phone"] dl');
  expect([pair.querySelector("dt").textContent, pair.querySelector("dd").textContent]).toEqual([
    "Thank you",
    "Shukriya",
  ]);
});

test("a count the server stopped at is shown as at least that many", async () => {
  await open({ page: { ...page(KASHMIR, 101), moreTrips: true } });
  expect(host.textContent).toContain("Used by 101 or more trips.");
});

test("a page that is not published says that travellers read nothing, and the phone is empty", async () => {
  await open({ page: page(null) });
  expect(host.textContent).toContain("Kashmir is not published");
  expect(phone()).not.toContain("Meet at the lake.");
  expect(host.textContent).toContain("until the page is published");
});

test("the suggestion is taken with one press, and the focus lands on the choice", async () => {
  await open({ chosenId: null, note: "", page: null });
  expect(host.textContent).toContain("Kashmir is suggested because this trip goes to Srinagar");
  expect(field()).toBeNull();
  await press("Use Kashmir");
  await until(() => named("Change the destination page"));
  expect(calls).toEqual([
    { guideId: "g-2", jobCardId: "job-1", note: "", seen: { guideId: null, note: "" } },
  ]);
  expect(document.activeElement).toBe(named("Change the destination page"));
});

test.each([
  ["there are none", []],
  ["none is about this place", [{ id: "g-1", published: true, title: "Bali" }]],
])("when %s, the way to write a page is there", async (_why, choices) => {
  await open({ choices, chosenId: null, note: "", page: null, suggestedId: null });
  const way = [...host.querySelectorAll("a")].find((link) => link.textContent === "Write one");
  expect(way?.getAttribute("href")).toBe("/portal/destination-pages");
});

test("pages about the place come first, and another choice keeps the saved note, not the typed one", async () => {
  await open();
  await write("Meet at the lake at 9.");
  await press("Change the destination page");
  await until(dialogIsIn);
  expect(radios()[0]).toContain("KashmirSuggested · Srinagar · 2 trips");
  expect(radios()[1]).toContain("BaliUbud");
  expect(named("Use this page").disabled).toBe(true);
  await settled(() => dialog().querySelectorAll('[role="radio"]')[1].click());
  await press("Use this page");
  await until(dialogIsGone);
  expect(calls).toEqual([
    {
      guideId: "g-1",
      jobCardId: "job-1",
      note: "Meet at the lake.",
      seen: { guideId: "g-2", note: "Meet at the lake." },
    },
  ]);
  expect(field().value).toBe("Meet at the lake at 9.");
  expect(phone()).toContain("Meet at the lake at 9.");
  expect(host.textContent).toContain("The note is not saved yet.");
});

/** The server's answer may reach the page before the dialog has closed, or only after it. */
const LATE = [
  ["before the dialog closes", false],
  ["after the dialog has closed", true],
];
/** Holds back what the page hears until the dialog is gone. */
function holdBack() {
  const save = answer;
  let heard;
  answer = (args) => {
    heard = () => save(args);
    return null;
  };
  return () => settled(() => heard());
}

test.each(LATE)(
  "choosing from no page puts the focus on Change: answer %s",
  async (_when, late) => {
    await open({ chosenId: null, note: "", page: null });
    const hear = late ? holdBack() : null;
    await press("Choose another page");
    await until(dialogIsIn);
    await settled(() => dialog().querySelectorAll('[role="radio"]')[1].click());
    await press("Use this page");
    await until(dialogIsGone);
    await hear?.();
    await until(() => document.activeElement === named("Change the destination page"));
    expect(calls).toMatchObject([{ guideId: "g-1", jobCardId: "job-1", note: "" }]);
  }
);

test.each(LATE)(
  "going back to no page puts the focus on the main button: answer %s",
  async (_when, late) => {
    await open();
    const hear = late ? holdBack() : null;
    await press("Change the destination page");
    await until(dialogIsIn);
    await settled(() => [...dialog().querySelectorAll('[role="radio"]')].at(-1).click());
    await press("Use no page");
    await until(dialogIsGone);
    await hear?.();
    await until(() => named("Use Kashmir") && document.activeElement === named("Use Kashmir"));
    expect(calls).toMatchObject([{ guideId: null, jobCardId: "job-1", note: "Meet at the lake." }]);

    // A question that is only closed gives the focus back to its own button.
    await press("Choose another page");
    await until(dialogIsIn);
    await press("Cancel");
    await until(dialogIsGone);
    await until(() => document.activeElement === named("Choose another page"));
  }
);

test("a refused choice stays in the question", async () => {
  await open();
  answer = () => {
    throw new ConvexError("This destination was removed");
  };
  await press("Change the destination page");
  await until(dialogIsIn);
  await settled(() => dialog().querySelectorAll('[role="radio"]')[1].click());
  await press("Use this page");
  await until(() => dialog().querySelector('[role="alert"]'));
  expect(dialog().textContent).toContain("This destination was removed");
  expect(named("Use this page").disabled).toBe(false);
});

test("the note is saved with the page that is chosen now, and the focus goes back to it", async () => {
  await open();
  await write(" Meet at the hotel. ");
  stored.guideId = "g-1";
  await change({ [TRIP]: { ...answers[TRIP], chosenId: "g-1" } });
  await press("Save the note");
  await until(() => !named("Save the note"));
  await until(() => document.activeElement === field());
  expect(calls).toMatchObject([{ guideId: "g-1", jobCardId: "job-1", note: "Meet at the hotel." }]);
  expect(field().value).toBe("Meet at the hotel.");
  expect(host.textContent).toContain("18 of 600 characters · Saved");
});

test("too long a note is not sent, and says by how much", async () => {
  await open();
  await write("x".repeat(603));
  await press("Save the note");
  expect(host.textContent).toContain("This is 3 characters too long.");
  expect(calls).toEqual([]);
});

test("what someone else saved meanwhile is shown beside what is typed", async () => {
  await open();
  await write("Mine");
  await change({ [TRIP]: { ...answers[TRIP], note: "Theirs" } });
  stored.note = "Theirs";
  expect(host.textContent).toContain("Someone else changed this note");
  expect(host.textContent).toContain("Theirs says: Theirs");
  expect(named("Save the note")).toBeUndefined();
  expect(field().value).toBe("Mine");
  await press("Keep mine");
  await press("Save the note");
  await until(() => calls.length === 1);
  expect(calls[0].note).toBe("Mine");
});

test("their note can be taken instead", async () => {
  await open();
  await write("Mine");
  await change({ [TRIP]: { ...answers[TRIP], note: "Theirs" } });
  await press("Use theirs");
  expect(field().value).toBe("Theirs");
  expect(document.activeElement).toBe(field());
});

test("offline, and after a refused read, the typed note stays", async () => {
  await open();
  await write("Typed");
  await setOnline(false);
  await press("Save the note");
  expect(calls).toEqual([]);
  expect(host.textContent).toContain("You are offline. Your changes are kept here");
  await change({ [TRIP]: new Error("Not reached") });
  expect(host.textContent).toContain("This part could not be read again");
  expect(field().value).toBe("Typed");
});

test("a refused save keeps the text and says why", async () => {
  await open();
  answer = () => {
    throw new ConvexError("Job Card not found or not assigned to you");
  };
  await write("Typed");
  await press("Save the note");
  await until(() => host.textContent.includes("not assigned to you"));
  expect(field().value).toBe("Typed");
  expect(named("Save the note")).toBeDefined();
});

test("a note someone else changed a moment ago is not saved over, and goes once theirs was seen", async () => {
  await open();
  await write("Mine");
  stored.note = "Theirs";
  await press("Save the note");
  await until(() => host.textContent.includes(NOTE_CHANGED));
  expect(stored.note).toBe("Theirs");
  expect(field().value).toBe("Mine");

  await change({ [TRIP]: { ...answers[TRIP], note: "Theirs" } });
  expect(host.textContent).toContain("Theirs says: Theirs");
  await press("Keep mine");
  expect(host.textContent).not.toContain("Someone else");
  await press("Save the note");
  await until(() => !named("Save the note"));
  expect(stored).toEqual({ guideId: "g-2", note: "Mine" });
});

test("a note is not saved with a page someone else has just replaced", async () => {
  await open();
  await write("Mine");
  stored.guideId = "g-1";
  await press("Save the note");
  await until(() => host.textContent.includes(PAGE_CHANGED));
  expect(field().value).toBe("Mine");
  await change({ [TRIP]: { ...answers[TRIP], chosenId: "g-1" } });
  await press("Save the note");
  await until(() => !named("Save the note"));
  expect(stored).toEqual({ guideId: "g-1", note: "Mine" });
});

test("a page someone else has just replaced is not chosen over, and can be once it is seen", async () => {
  await open({ chosenId: null, page: null });
  await press("Choose another page");
  await until(dialogIsIn);
  await settled(() => dialog().querySelectorAll('[role="radio"]')[1].click());
  stored.guideId = "g-2";
  await press("Use this page");
  await until(() => dialog().querySelector('[role="alert"]'));
  expect(dialog().textContent).toContain(PAGE_CHANGED);
  expect(stored.guideId).toBe("g-2");
  await change({ [TRIP]: { ...answers[TRIP], chosenId: "g-2", page: page(KASHMIR) } });
  await press("Use this page");
  await until(dialogIsGone);
  expect(stored.guideId).toBe("g-1");
});

test("the sacred places of a trip are found, chosen and saved over what the page showed", async () => {
  await open();
  const places = () => host.querySelector('[aria-label="Sacred places"]').textContent;
  expect(places()).toContain("Kedarnath");
  expect(places()).toContain("The day after the trip ends");
  await press("Change the sacred places");
  await until(dialogIsIn);
  expect(named("Save the places").disabled).toBe(true);
  // What is chosen already comes first.
  expect(dialog().querySelector("li").textContent).toContain("Kedarnath");
  const search = dialog().querySelector('input[type="search"]');
  await settled(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
      search,
      "konark odisha"
    );
    search.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  expect(dialog().querySelectorAll("li")).toHaveLength(1);
  await settled(() => dialog().querySelector('li [role="checkbox"]').click());

  answer = () => {
    throw new ConvexError("Someone else changed the sacred places. Nothing was saved.");
  };
  await press("Save the places");
  await until(() => dialog().textContent.includes("Someone else changed the sacred places."));
  answer = ({ siteIds }) => {
    tell({ [SACRED]: { hasEndDate: false, siteIds } });
    return null;
  };
  await press("Save the places");
  await until(dialogIsGone);
  const asked = { jobCardId: "job-1", seen: ["kedarnath"], siteIds: ["kedarnath", "konark"] };
  expect(calls).toEqual([asked, asked]);
  expect(places()).toContain("nothing is lit until it has one");
});
