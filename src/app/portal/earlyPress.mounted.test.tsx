import { afterEach, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, type ReactNode, Suspense, use, useState } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import PortalEntry from "./PortalEntry";

/** Longer than the time between two tries at a held press. */
const aFewTries = () => act(async () => new Promise((resolve) => setTimeout(resolve, 180)));

let dom: JSDOM;
let root: Root | null;
let presses: string[];

function Page({ deleteLabel = "Delete" }: { deleteLabel?: string }) {
  const [opened, setOpened] = useState(0);
  const record = (name: string) => () => {
    presses.push(name);
    setOpened((count) => count + 1);
  };
  return (
    <main data-opened={opened}>
      <button id="new" onClick={record("new")} type="button">
        <span>New Query</span>
      </button>
      <button id="delete" onClick={record("delete")} type="button">
        {deleteLabel}
      </button>
      <a href="#all">All Sales Queries</a>
      <input aria-label="Search" defaultValue="" />
    </main>
  );
}
const entry = (page: ReactNode) => <PortalEntry fallback={<p>shell</p>}>{page}</PortalEntry>;

/** The page as the server sent it: its script has run and React has not started. */
function openPage(page: ReactNode) {
  // On the server the script is written as one that runs.
  const { window } = globalThis;
  Reflect.deleteProperty(globalThis, "window");
  const html = renderToString(entry(page));
  globalThis.window = window;
  dom = new JSDOM(`<!doctype html><html><body><div id="root">${html}</div></body></html>`, {
    pretendToBeVisual: true,
    runScripts: "dangerously",
    url: "https://citiusholidays.com/portal/queries",
  });
  // jsdom has no layout.
  Object.assign(dom.window.HTMLElement.prototype, {
    getClientRects(this: HTMLElement) {
      return this.isConnected ? [{}] : [];
    },
  });
  Object.assign(globalThis, {
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
}
const elementAt = (selector: string) => {
  const element = dom.window.document.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`Missing: ${selector}`);
  }
  return element;
};
const container = () => elementAt("#root");
const find = (selector: string) => elementAt(`#root ${selector}`);
const start = (page: ReactNode) =>
  act(async () => {
    root = await hydrateRoot(container(), entry(page));
  });

function mouse(type: string, selector: string) {
  find(selector).dispatchEvent(
    new dom.window.MouseEvent(type, { bubbles: true, cancelable: true, detail: 1 })
  );
}
function press(selector: string) {
  mouse("mousedown", selector);
  mouse("mouseup", selector);
  mouse("click", selector);
}

beforeEach(() => {
  presses = [];
  root = null;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  dom.window.close();
});

test("A press before React answers acts once when it does", async () => {
  openPage(<Page />);
  press("#new span");
  press("#new span");
  expect(presses).toEqual([]);
  await start(<Page />);
  await aFewTries();
  expect(presses).toEqual(["new"]);
  press("#new");
  await aFewTries();
  expect(presses).toEqual(["new", "new"]);
});

test("A keyboard press before React answers acts once too", async () => {
  openPage(<Page />);
  // The browser turns Enter and Space on a button into a click without a mouse.
  find("#new").click();
  await start(<Page />);
  await aFewTries();
  expect(presses).toEqual(["new"]);
});

test("A press that started before React and ended after it acts once", async () => {
  openPage(<Page />);
  mouse("mousedown", "#new");
  await start(<Page />);
  mouse("mouseup", "#new");
  mouse("click", "#new");
  await aFewTries();
  expect(presses).toEqual(["new"]);
});

test("A press waits for a part of the page whose code is still on its way", async () => {
  const { promise: code, resolve: arrive } = Promise.withResolvers<void>();
  let isServer = true;
  function Late() {
    if (!isServer) {
      use(code);
    }
    return <Page />;
  }
  const page = (
    <Suspense fallback={<p>loading</p>}>
      <Late />
    </Suspense>
  );
  openPage(page);
  isServer = false;
  press("#new");
  await start(page);
  await aFewTries();
  expect(presses).toEqual([]);
  await act(async () => arrive());
  await aFewTries();
  expect(presses).toEqual(["new"]);
});

test("A press whose button is drawn again under the finger acts once", async () => {
  openPage(<Page />);
  const button = find("#new");
  const pointer = (type: string, target: Element) =>
    target.dispatchEvent(new dom.window.PointerEvent(type, { bubbles: true }));
  pointer("pointerdown", button);
  const page = find("main");
  const again = button.cloneNode(true);
  button.remove();
  // The button is gone, so the rest of the press lands on the page around it.
  mouse("mousedown", "main");
  pointer("pointerup", page);
  mouse("mouseup", "main");
  mouse("click", "main");
  page.prepend(again);
  await start(<Page />);
  await aFewTries();
  expect(presses).toEqual(["new"]);
});

test("Only the last button pressed acts", async () => {
  openPage(<Page />);
  press("#delete");
  press("#new");
  await start(<Page />);
  await aFewTries();
  expect(presses).toEqual(["new"]);
});

test.each([
  [
    "Escape",
    () =>
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape" })),
  ],
  ["a link", () => press("a")],
  ["a field", () => press("input")],
])("%s after the press forgets it", async (_name, next) => {
  openPage(<Page />);
  press("#new");
  next();
  await start(<Page />);
  await aFewTries();
  expect(presses).toEqual([]);
});

test("A press is not given to a button that has become another or is switched off", async () => {
  openPage(<Page />);
  press("#delete");
  find("#delete").textContent = "Delete all";
  await start(<Page deleteLabel="Delete all" />);
  await aFewTries();
  expect(presses).toEqual([]);

  await act(async () => root?.unmount());
  dom.window.close();
  openPage(<Page />);
  press("#delete");
  find("#delete").setAttribute("disabled", "");
  await start(<Page />);
  await aFewTries();
  expect(presses).toEqual([]);
});

test("Links and fields are left to the browser", () => {
  openPage(<Page />);
  const field = find("input");
  Object.assign(field, { value: "Goa" });
  const heard: boolean[] = [];
  dom.window.addEventListener("click", (event) => heard.push(event.defaultPrevented));
  press("a");
  press("input");
  expect(heard).toEqual([false, false]);
  expect(field).toHaveProperty("value", "Goa");
});
