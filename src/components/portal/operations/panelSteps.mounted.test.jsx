import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useEffect, useRef, useState, useSyncExternalStore } from "react";

const PAGE = "/portal/operations/trip/jobCards_1";
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: `https://citius.test${PAGE}`,
});
const { history, location } = dom.window;
const real = {
  go: history.go.bind(history),
  pushState: history.pushState.bind(history),
  replaceState: history.replaceState.bind(history),
};
const nothing = () => undefined;
const parts = {};
const watchers = new Set();
/** Steps the page asked the browser for, which it has not taken yet. */
const waiting = [];
/** Every row the server made, by its words, and what went wrong so far. */
let rows = [];
let faults = [];
/** The panel on screen: its words, and whether the server has them. */
let panel = null;
let mayGo = false;
let at = 0;
let turn = 0;
let operations;
/** The question on screen, as the app asks it. Its window draws late, which its own tests cover. */
let asked = null;
let questions = 0;
/** The most panels that lay on top of each other. */
let deepest = 0;
let root;

const tell = () => {
  for (const watcher of [...watchers]) {
    watcher();
  }
};
/** The address the page was told of. A step that the page undoes is never told, as in the real router. */
let address = new URL(location.href);
const follow = () => {
  address = new URL(location.href);
  tell();
};
const watch = (watcher) => {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
};
/** The browser's own list of steps, which knows where each one is. */
const navigation = new dom.window.EventTarget();
Object.defineProperty(navigation, "currentEntry", { get: () => ({ index: at }) });
/** Registered before the page's own listeners, as the browser moves before it tells anybody. */
dom.window.addEventListener(
  "popstate",
  ({ state }) => {
    const from = { index: at };
    at = state?.at ?? 0;
    navigation.dispatchEvent(
      Object.assign(new dom.window.Event("currententrychange"), {
        from,
        navigationType: "traverse",
      })
    );
  },
  true
);

mock.module("next/navigation", () => ({
  usePathname: () => useSyncExternalStore(watch, () => address.pathname),
  useRouter: () => ({ push: nothing }),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(watch, () => address.search)),
}));
mock.module("convex/react", () => ({ useMutation: () => nothing, useQuery: () => undefined }));
mock.module("@/components/portal/PortalConfirmDialog", () => ({
  usePortalConfirm: () => ({
    active: useSyncExternalStore(watch, () => asked !== null),
    confirm: () =>
      new Promise((resolve) => {
        questions += 1;
        asked = (agreed) => {
          asked = null;
          tell();
          resolve(agreed);
        };
        tell();
      }),
  }),
}));
mock.module("@/components/portal/PortalNavigationPalette", () => ({
  default: ({ children }) => children,
}));
mock.module("@/components/portal/PortalAccessContext", () => ({
  usePortalServerAccess: () => ({ allowed: true, permissions: [], roles: ["Operations"] }),
}));

/** A form as the area has them: it saves what was typed, makes a row of it and is finished. */
function Form() {
  const { finish } = parts.useOperations();
  const { run } = parts.useSave();
  const [text, setText] = useState("");
  const own = useRef({ save: nothing, saved: "", text: "" });
  parts.useReportUnsavedChanges(text !== "");
  useEffect(() => {
    const me = own.current;
    panel = me;
    return () => {
      if (me.text !== me.saved && !mayGo) {
        faults.push(`"${me.text}" went without a question`);
      }
      panel = null;
    };
  }, []);
  useEffect(() => {
    const me = own.current;
    me.text = text;
    me.save = async () => {
      const isSaved = await run(() => {
        rows.push(text);
        return Promise.resolve();
      });
      if (isSaved) {
        me.saved = text;
        finish({ message: "Saved." });
      }
    };
  });
  return (
    <input aria-label="Words" onChange={(event) => setText(event.target.value)} value={text} />
  );
}
mock.module("./ThingPanel", () => ({
  ThingPanel: () => {
    operations = parts.useOperations();
    return operations.thing ? (
      <parts.PanelWork>
        <Form key={operations.thing.key} />
      </parts.PanelWork>
    ) : (
      <p>No panel</p>
    );
  },
}));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  dom.window.navigation = navigation;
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
  history.pushState = (state, title, url) => {
    at += 1;
    deepest = Math.max(deepest, state?.operationsDepth ?? 0);
    real.pushState({ ...state, at }, title, url);
    follow();
  };
  history.replaceState = (state, title, url) => {
    real.replaceState({ ...state, at }, title, url);
    follow();
  };
  Object.assign(
    parts,
    ...(await Promise.all([
      import("react-dom/client"),
      import("../PortalToast"),
      import("../PortalUnsavedChanges"),
      import("./operationsContext"),
      import("./OperationsProvider"),
      import("./panels/panelParts"),
    ]))
  );
  dom.window.addEventListener("popstate", follow);
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

const settle = (ms = 8) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const typed = () => panel !== null && panel.text !== panel.saved;

/** The browser takes a step. Steps that the page asks for meanwhile, to undo one, are taken at once. */
async function take(steps) {
  const wait = history.go;
  history.go = real.go;
  await act(() => real.go(steps));
  await settle(20);
  history.go = wait;
}
/** A step that the person took and agreed to is taken at once; one that the page takes may be late. */
async function reply(isAgreed, isTheirStep) {
  const wait = history.go;
  if (isTheirStep) {
    history.go = real.go;
  }
  mayGo = isAgreed;
  await act(() => asked(isAgreed));
  await settle(20);
  history.go = wait;
}
async function type() {
  const field = document.querySelector('[aria-label="Words"]');
  if (!field) {
    return;
  }
  mayGo = false;
  turn += 1;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
      field,
      `words ${turn}`
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
/** What is asked to be saved is saved, or its panel goes, or there is a question about it. */
async function save() {
  const mine = panel;
  if (!mine?.text) {
    return;
  }
  const { text } = mine;
  const wasTyped = typed();
  await act(() => mine.save());
  await settle();
  const count = rows.filter((row) => row === text).length;
  if (count > 1) {
    faults.push(`"${text}" was saved ${count} times`);
  }
  if (wasTyped && count === 0) {
    faults.push(`"${text}" was not saved and nothing was said`);
  }
}

/** Closing or opening does something: the panel goes, or will, or there is a question about it. */
async function move(press) {
  const mine = panel;
  const before = waiting.length;
  await act(press);
  await settle();
  if (mine && panel === mine && !asked && waiting.length === before) {
    faults.push("a press did nothing");
  }
}

const ACTIONS = {
  answer: () => (waiting.length > 0 ? take(waiting.shift()) : undefined),
  "arrow back": () => (operations.thing ? act(() => operations.back()) : undefined),
  close: () => (operations.thing ? move(() => operations.close()) : undefined),
  "open A": () => act(() => operations.open("person.jobCards_1.a")),
  "open B": () => act(() => operations.open("person.jobCards_1.b")),
  "person's Back": () => (at > 2 ? take(-1) : undefined),
  "person's Forward": () => take(1),
  save,
  /** Two steps in a row can lead to one panel, as a link to the panel on screen does. */
  "the same again": () =>
    operations.thing
      ? act(() =>
          history.pushState(
            { operationsDepth: (history.state.operationsDepth ?? 0) + 1 },
            "",
            location.href
          )
        )
      : undefined,
  type,
};
const NAMES = Object.keys(ACTIONS);

/** The same numbers for the same seed, so that a run that fails can be looked at again. */
function numbersFrom(seed) {
  let state = seed;
  return (below) => {
    // biome-ignore lint/suspicious/noBitwiseOperators: a small generator, mulberry32.
    state = (state + 0x6d_2b_79_f5) | 0;
    // biome-ignore lint/suspicious/noBitwiseOperators: as above.
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    // biome-ignore lint/suspicious/noBitwiseOperators: as above.
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    // biome-ignore lint/suspicious/noBitwiseOperators: as above.
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** Walks a list of actions on a fresh page and returns what went wrong. */
async function walk(names, pick = () => 0) {
  rows = [];
  questions = 0;
  deepest = 0;
  asked = null;
  faults = [];
  panel = null;
  mayGo = false;
  waiting.length = 0;
  history.go = (steps) => waiting.push(steps);
  history.back = () => waiting.push(-1);
  for (const path of ["/portal/dashboard", "/portal/queries", PAGE]) {
    history.pushState(null, "", path);
  }
  at = 2;
  history.replaceState(null, "", PAGE);
  const clock = Date.now;
  let later = 0;
  Date.now = () => clock() + later;
  root = parts.createRoot(document.body.appendChild(document.createElement("main")));
  await act(() =>
    root.render(
      <parts.PortalToastProvider>
        <parts.OperationsProvider>{null}</parts.OperationsProvider>
      </parts.PortalToastProvider>
    )
  );
  const done = [];
  const step = async (name) => {
    done.push(name);
    // `pageLeave` lets every step through for two seconds after Leave, which is not looked at here.
    later += 3000;
    await ACTIONS[name]();
    await settle();
    if (asked) {
      const isAgreed = pick(2) === 1;
      done.push(isAgreed ? "Leave" : "Stay");
      await reply(isAgreed, name === "answer" || name.startsWith("person"));
    }
  };
  for (const name of names) {
    // biome-ignore lint/performance/noAwaitInLoops: one person, one thing after the other.
    await step(name);
  }
  // Whatever happened: a panel that is there takes words and saves them once.
  while (waiting.length > 0) {
    // biome-ignore lint/performance/noAwaitInLoops: one step after the other.
    await step("answer");
  }
  if (panel) {
    await step("type");
    await step("save");
  }
  mayGo = true;
  await act(() => root.unmount());
  Date.now = clock;
  document.body.replaceChildren();
  return faults.length > 0 ? [`${done.join(", ")}: ${faults.join("; ")}`] : [];
}

test("A second press on what opened a panel opens it once", async () => {
  expect(await walk(["open A", "open A", "type", "save"])).toEqual([]);
  expect(rows).toHaveLength(1);
  expect(deepest).toBe(1);
});

test("A panel that a step back leads to again still saves, and asks before its words go", async () => {
  const again = ["open A", "the same again", "arrow back", "answer", "type"];
  expect(await walk([...again, "save"])).toEqual([]);
  expect(rows).toHaveLength(1);
  expect(questions).toBe(0);
  expect(await walk([...again, "person's Back"])).toEqual([]);
  expect(questions).toBe(1);
  expect(rows).toHaveLength(1);
});

test("A saved panel that the person's own step leads to again goes, and is not saved twice", async () => {
  expect(await walk(["open A", "the same again", "type", "save", "person's Back", "save"])).toEqual(
    []
  );
  expect(rows).toHaveLength(1);
  expect(questions).toBe(0);
});

/** More runs, from another number on: PANEL_STEPS_RUNS=400 PANEL_STEPS_FROM=1000. */
const RUNS = Number(process.env.PANEL_STEPS_RUNS ?? 20);
const FROM = Number(process.env.PANEL_STEPS_FROM ?? 1);
test("Whatever order a person does things in, typed words are saved once or asked about", async () => {
  const wrong = [];
  for (let seed = FROM; seed < FROM + RUNS; seed += 1) {
    const pick = numbersFrom(seed);
    const names = Array.from({ length: 12 }, () => NAMES[pick(NAMES.length)]);
    // biome-ignore lint/performance/noAwaitInLoops: one address bar, one run at a time.
    wrong.push(...(await walk(names, pick)).map((fault) => `run ${seed}: ${fault}`));
  }
  expect(wrong).toEqual([]);
}, 120_000);
