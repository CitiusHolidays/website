import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { JSDOM } from "jsdom";
import { act, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { until } from "../portalTestWaits";

const PAGE = "https://citius.test/portal/operations/trip/jobCards_1";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: PAGE,
});
const nothing = () => undefined;
const TRIP = {
  destination: "Kashmir",
  jobCardId: "jobCards_1",
  steps: [],
  travelBatchId: null,
};
const { history } = dom.window;
const real = {
  go: history.go.bind(history),
  pushState: history.pushState.bind(history),
  replaceState: history.replaceState.bind(history),
};
/** What the browser was asked to go back by, and has not answered yet. */
const waiting = [];
/** Everybody the server was asked to add. */
const added = [];
/** What the server answers to that, when it takes its time. */
let serverAnswer = null;
const parts = {};
const watchers = new Set();
let operations;
let root;

const tell = () => {
  for (const watcher of watchers) {
    watcher();
  }
};
const watch = (watcher) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};

mock.module("next/navigation", () => ({
  usePathname: () => useSyncExternalStore(watch, () => dom.window.location.pathname),
  useRouter: () => ({ push: nothing }),
  // As Next.js does it: the screen follows pushState, replaceState and popstate.
  useSearchParams: () =>
    new URLSearchParams(useSyncExternalStore(watch, () => dom.window.location.search)),
}));
mock.module("convex/react", () => ({
  useMutation: (reference) => (args) => {
    if (getFunctionName(reference) === "crm/travellers:create") {
      added.push(args.fullName);
      return serverAnswer ?? Promise.resolve(null);
    }
    return Promise.resolve(null);
  },
  useQuery: () => undefined,
}));
mock.module("@/components/portal/PortalNavigationPalette", () => ({
  default: ({ children }) => children,
}));
mock.module("@/components/portal/PortalAccessContext", () => ({
  usePortalServerAccess: () => ({ allowed: true, permissions: [], roles: ["Operations"] }),
}));
/** The real form for a new person, and a second panel that holds typed words. */
function Words() {
  const [text, setText] = useState("");
  parts.useReportUnsavedChanges(text !== "");
  return (
    <>
      <input aria-label="Words" onChange={(event) => setText(event.target.value)} value={text} />
      {createPortal(
        <button aria-selected={false} onClick={() => setText("Chosen")} role="option" type="button">
          The panel's own choice
        </button>,
        document.body
      )}
    </>
  );
}
mock.module("./ThingPanel", () => ({
  ThingPanel: () => {
    operations = parts.useOperations();
    const { thing } = operations;
    if (!thing) {
      return <p>No panel</p>;
    }
    return (
      <parts.PanelWork>
        {thing.kind === "add" ? (
          <parts.AddPersonPanel id="" key={thing.key} trip={TRIP} />
        ) : (
          <Words key={thing.key} />
        )}
      </parts.PanelWork>
    );
  },
}));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "HTMLInputElement",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "PointerEvent",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  for (const name of ["pushState", "replaceState"]) {
    history[name] = (...args) => {
      real[name](...args);
      tell();
    };
  }
  dom.window.addEventListener("popstate", tell);
  Object.assign(
    parts,
    ...(await Promise.all([
      import("react-dom/client"),
      import("../PortalConfirmDialog"),
      import("../PortalToast"),
      import("../PortalUnsavedChanges"),
      import("./operationsContext"),
      import("./OperationsProvider"),
      import("./panels/AddPersonPanel"),
      import("./panels/panelParts"),
    ]))
  );
});
beforeEach(async () => {
  history.go = (steps) => waiting.push(steps);
  history.back = () => waiting.push(-1);
  root = parts.createRoot(document.body.appendChild(document.createElement("main")));
  await act(() =>
    root.render(
      <parts.PortalToastProvider>
        <parts.PortalConfirmProvider>
          <parts.OperationsProvider>
            <input aria-label="Quick search" />
            <button aria-selected={false} role="option" type="button">
              A trip that was found
            </button>
          </parts.OperationsProvider>
        </parts.PortalConfirmProvider>
      </parts.PortalToastProvider>
    )
  );
});
afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
  waiting.length = 0;
  added.length = 0;
  serverAnswer = null;
  real.pushState(null, "", PAGE);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const pause = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const question = () => document.querySelector('[role="alertdialog"]');
const kind = () => operations.thing?.kind ?? "";
const open = (key) => act(() => operations.open(key));
async function type(label, text) {
  const field = [...document.querySelectorAll("input")].find(
    (one) =>
      one.getAttribute("aria-label") === label ||
      [...one.labels].some((entry) => entry.textContent.startsWith(label))
  );
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** The browser answers what the page asked it, as late as this is called. */
async function answer() {
  const steps = waiting.shift();
  history.go = real.go;
  await act(() => real.go(steps));
  await pause(60);
}
/** The person's own Back, which the browser does at once. */
async function pressBack() {
  history.go = real.go;
  await act(() => real.go(-1));
  await pause(120);
}
async function add(name) {
  await type("Given names", name);
  // The choice of a sex has its own tests. Without one the form would not send.
  const form = document.querySelector("form");
  await act(() => {
    const field = form.querySelector('[data-field-key="gender"]');
    field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
  const sexes = () => document.querySelectorAll('[role="listbox"] [role="option"]');
  await until(() => sexes().length > 1);
  await act(() => sexes()[1].click());
  await send();
}
const send = () =>
  act(async () => {
    document
      .querySelector("form")
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
  });

const LATE = 400;
const ADD = "add.jobCards_1";
const WORDS = "person.jobCards_1.traveller-1";

test("A saved panel closes without a question, however late the browser answers", async () => {
  await open(ADD);
  await add("Meera");
  await until(() => waiting.length > 0);
  await pause(LATE);
  await answer();
  expect(question()).toBeNull();
  expect(kind()).toBe("");
  expect(added).toEqual(["Meera"]);
});

test("A second press while a saved panel waits for the browser adds nobody twice", async () => {
  await open(ADD);
  await add("Meera");
  await until(() => waiting.length > 0);
  await pause(LATE);
  await send();
  expect(added).toEqual(["Meera"]);
  expect(waiting).toEqual([-1]);
  await answer();
  expect(kind()).toBe("");
  // Somebody else with the same name is added on purpose, in a form of their own.
  history.go = (steps) => waiting.push(steps);
  await open(ADD);
  await add("Meera");
  expect(added).toEqual(["Meera", "Meera"]);
});

test.each([
  ["the cross", ADD, () => operations.close(), ""],
  ["Back one panel", WORDS, () => operations.back(), "add"],
])("After Leave on %s the late answer is not asked about again", async (...row) => {
  const [, key, leave, lands] = row;
  await open(ADD);
  if (key !== ADD) {
    await open(key);
  }
  await type(key === ADD ? "Given names" : "Words", "Typed");
  await act(() => leave());
  await until(question);
  await act(() =>
    [...question().querySelectorAll("button")]
      .find(({ textContent }) => textContent === "Leave")
      .click()
  );
  await until(() => waiting.length > 0 && !question());
  await pause(LATE);
  await answer();
  expect(question()).toBeNull();
  expect(kind()).toBe(lands);
});

test("The person's own Back right after a save asks on a panel with words typed", async () => {
  await open(ADD);
  await add("Meera");
  await until(() => waiting.length > 0);
  await answer();
  expect(kind()).toBe("");
  await open(WORDS);
  await type("Words", "Typed");
  await pressBack();
  await until(question);
  expect(question().textContent).toContain("Leave without saving what you typed?");
  expect(kind()).toBe("person");
});

test("A save that puts another panel in its place leaves no permission behind", async () => {
  await open(ADD);
  await act(() => operations.finish({ next: WORDS }));
  expect(waiting).toEqual([]);
  await type("Words", "Typed");
  await pressBack();
  await until(question);
  expect(kind()).toBe("person");
});

test("A save that ends after the person went on leaves their next panel alone", async () => {
  await open(ADD);
  const { finish } = operations;
  await open(WORDS);
  await type("Words", "Typed");
  await act(() => finish({ message: "Meera is on the trip." }));
  expect(waiting).toEqual([]);
  expect(kind()).toBe("person");
});

test("Without a step to go back to, the panel closes at once and nothing is waited for", async () => {
  const { length } = history;
  await act(() => history.replaceState({ operationsDepth: length + 5 }, "", `?thing=${ADD}`));
  await type("Given names", "Typed");
  await act(() => operations.finish());
  expect(waiting).toEqual([]);
  expect(kind()).toBe("");
});

const choose = (words) =>
  act(() =>
    [...document.querySelectorAll('[role="option"]')]
      .find(({ textContent }) => textContent === words)
      .click()
  );
async function saveWords() {
  await open(WORDS);
  await type("Words", "Typed");
  await act(() => operations.finish({ message: "Saved." }));
  expect(waiting).toEqual([-1]);
}

test("Typing and choosing outside the panel does not bring a saved panel's question back", async () => {
  await saveWords();
  await type("Quick search", "ho");
  await choose("A trip that was found");
  await answer();
  expect(question()).toBeNull();
  expect(kind()).toBe("");
});

test.each([
  ["typing in the panel", () => type("Words", "Typed more")],
  ["a choice from the panel's own list", () => choose("The panel's own choice")],
  [
    "a choice by the keyboard, which a list may take without a click",
    () =>
      act(() => {
        [...document.querySelectorAll('[role="option"]')]
          .find(({ textContent }) => textContent === "The panel's own choice")
          .dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
      }),
  ],
])("After a save, %s is asked about before it goes", async (_name, work) => {
  await saveWords();
  await work();
  await answer();
  await until(question);
  expect(kind()).toBe("person");
});

const REFUSED = "Somebody of this name is on the trip already.";
/** A person is added, and the server takes its time to refuse. */
async function addAndWait() {
  const { promise, reject } = Promise.withResolvers();
  serverAnswer = promise;
  await open(ADD);
  await add("Meera");
  return () => act(async () => reject(new Error(REFUSED)));
}
const corner = () => document.querySelector(".portal-sonner-title")?.textContent ?? "";
const leaveIt = async () => {
  await act(() => operations.close());
  await until(question);
  await act(() =>
    [...question().querySelectorAll("button")]
      .find(({ textContent }) => textContent === "Leave")
      .click()
  );
};

test("A save that is refused after the person left the panel is told in the corner, by name", async () => {
  const refuse = await addAndWait();
  await leaveIt();
  await until(() => waiting.length > 0);
  await answer();
  expect(kind()).toBe("");
  await refuse();
  await until(corner);
  expect(corner()).toBe(`Meera: ${REFUSED}`);
});

test("A refusal that comes while the panel is on its way out is told in the corner too", async () => {
  const refuse = await addAndWait();
  await leaveIt();
  await until(() => waiting.length > 0);
  await refuse();
  await until(corner);
  expect(corner()).toBe(`Meera: ${REFUSED}`);
  await answer();
});

test("A refusal in an open panel stays in the panel", async () => {
  const refuse = await addAndWait();
  await refuse();
  await until(() => document.querySelector('[role="alert"]')?.textContent);
  await pause(60);
  expect(document.querySelector('[role="alert"]').textContent).toBe(REFUSED);
  expect(corner()).toBe("");
});
