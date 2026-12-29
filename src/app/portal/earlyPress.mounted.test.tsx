import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, type ReactNode, Suspense, use, useState } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { answerPointerDown, replayEarlyPresses } from "./earlyPress";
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

describe("When the pressed button is gone", () => {
  let stop: () => void;
  /** Draws other buttons in the page's place. Each says its id when it is pressed. */
  const drawAgain = (html: string) => {
    const page = find("[data-portal-entry]");
    page.innerHTML = html;
    for (const button of page.querySelectorAll("button")) {
      button.addEventListener("click", () => presses.push(button.id));
    }
  };
  const tries = () => new Promise((resolve) => setTimeout(resolve, 180));
  const inRow = (id: string, name: string) =>
    `<ul><li>${name} <button type="button" id="${id}">Edit</button></li></ul>`;

  beforeEach(() => {
    stop = () => undefined;
    openPage(<Page />);
  });
  afterEach(() => {
    stop();
    setSystemTime();
  });

  test("The same button drawn again gets the press", async () => {
    press("#new");
    drawAgain('<button type="button" id="again">New Query</button>');
    stop = replayEarlyPresses();
    await tries();
    // Nothing here is React's, so the press is offered until something answers it.
    expect(presses).toContain("again");
  });

  test("A button of the same name in another row does not", async () => {
    drawAgain(inRow("a", "Asha"));
    press("#a");
    presses = [];
    drawAgain(inRow("b", "Bela"));
    stop = replayEarlyPresses();
    await tries();
    expect(presses).toEqual([]);
  });

  test("A button that stands outside the rows does not get a row's press", async () => {
    drawAgain(inRow("a", "Asha"));
    press("#a");
    presses = [];
    drawAgain('<button type="button" id="b">Edit</button>');
    stop = replayEarlyPresses();
    await tries();
    expect(presses).toEqual([]);
  });

  test("A row's button that now stands for another record does not", async () => {
    drawAgain(inRow("a", "Asha"));
    press("#a");
    presses = [];
    const [name] = find("li").childNodes;
    Object.assign(name ?? {}, { data: "Bela " });
    stop = replayEarlyPresses();
    await tries();
    expect(presses).toEqual([]);
  });

  test("Typing forgets the press", async () => {
    press("#new");
    find("input").dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    drawAgain('<button type="button" id="again">New Query</button>');
    stop = replayEarlyPresses();
    await tries();
    expect(presses).toEqual([]);
  });

  test("The press is dropped after the button was gone for five seconds", async () => {
    press("#new");
    drawAgain("");
    stop = replayEarlyPresses();
    await tries();
    setSystemTime(new Date(Date.now() + 5500));
    await tries();
    drawAgain('<button type="button" id="again">New Query</button>');
    await tries();
    expect(presses).toEqual([]);
  });

  test("Another button under the finger when it lifts gets nothing", async () => {
    const pointer = (type: string, selector: string) =>
      find(selector).dispatchEvent(new dom.window.PointerEvent(type, { bubbles: true }));
    drawAgain('<button type="button" id="edit">Edit</button>');
    pointer("pointerdown", "#edit");
    drawAgain('<button type="button" id="delete">Delete</button>');
    pointer("pointerup", "#delete");
    mouse("click", "#delete");
    stop = replayEarlyPresses();
    await tries();
    expect(presses).toEqual([]);
  });
});

describe("A link that is drawn again under the finger", () => {
  const list = (rows: string) =>
    `<table><tbody>${rows}</tbody></table><a href="#all">All Sales Queries</a>`;
  const ROWS = `<tr><td>Baku</td><td><a href="#open">Open</a></td></tr><tr><td>Bali</td><td><a href="#open">Open</a></td></tr>`;
  let followed: string[];
  let stop: () => void;

  function pointer(type: string, target: Element, init: MouseEventInit = {}) {
    const { MouseEvent } = dom.window;
    return target.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...init })
    );
  }
  function drawAgain(html: string) {
    find("main").innerHTML = html;
  }
  /** Presses on `selector`, draws the page again, and lifts the finger off what holds the links. */
  function tapAcross(selector: string, after: string, down: MouseEventInit = {}, up = down) {
    pointer("pointerdown", find(selector), down);
    drawAgain(after);
    pointer("pointerup", find("main"), up);
    pointer("click", find("main"), up);
  }

  beforeEach(() => {
    openPage(<Page />);
    drawAgain(list(ROWS));
    followed = [];
    container().addEventListener("click", ({ target }) => {
      const link = target instanceof dom.window.Element ? target.closest("a") : null;
      if (link) {
        followed.push(`${link.closest("tr")?.textContent ?? ""} ${link.getAttribute("href")}`);
      }
    });
    stop = replayEarlyPresses();
  });
  afterEach(() => stop());

  test("Is followed, once", async () => {
    tapAcross("main > a", list(ROWS));
    await aFewTries();
    await aFewTries();
    expect(followed).toEqual([" #all"]);
  });

  test("Is followed when it comes back a little later", async () => {
    tapAcross("main > a", "<p>Loading</p>");
    await aFewTries();
    expect(followed).toEqual([]);
    drawAgain(list(ROWS));
    await aFewTries();
    expect(followed).toEqual([" #all"]);
  });

  test("Is followed once when the browser's click still reaches it", async () => {
    pointer("pointerdown", find("main > a"));
    drawAgain(list(ROWS));
    pointer("pointerup", find("main > a"));
    pointer("click", find("main > a"));
    await aFewTries();
    expect(followed).toEqual([" #all"]);
  });

  test("Is the one of its own row", async () => {
    tapAcross("tr:nth-child(2) a", list(ROWS));
    await aFewTries();
    expect(followed).toEqual(["BaliOpen #open"]);
  });

  test("Is still itself when the figures of its row have arrived", async () => {
    const figure = (count: string) =>
      `<ul><li>Attention${count}<a href="#late">Reissue</a></li></ul>`;
    drawAgain(figure(""));
    tapAcross("li a", figure("0"));
    await aFewTries();
    expect(followed).toEqual([" #late"]);
  });

  test.each([
    ["another row", ROWS.replace("Bali", "Bern")],
    ["another address", ROWS.replaceAll("#open", "#other")],
    ["other words", ROWS.replaceAll("Open", "Remove")],
  ])("Is not followed with %s", async (_change, rows) => {
    tapAcross("tr:nth-child(2) a", list(rows));
    await aFewTries();
    expect(followed).toEqual([]);
  });

  test("Gives nothing to another link that took its place", async () => {
    pointer("pointerdown", find("main > a"));
    drawAgain('<a href="#other">Other</a>');
    pointer("pointerup", find("main > a"));
    expect(pointer("click", find("main > a"))).toBe(false);
    await aFewTries();
    expect(followed).toEqual([]);
  });

  test.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Shift", { shiftKey: true }],
    ["the middle button", { button: 1 }],
  ])("Is left to the browser with %s", async (_with, init) => {
    tapAcross("main > a", list(ROWS), init);
    await aFewTries();
    expect(followed).toEqual([]);
  });

  test("Is left alone after a drag, a scroll or a move to another page", async () => {
    tapAcross("main > a", list(ROWS), { clientX: 10 }, { clientX: 60 });
    pointer("pointerdown", find("main > a"));
    pointer("pointercancel", find("main > a"));
    pointer("pointerup", find("main"));
    tapAcross("main > a", list(ROWS));
    dom.window.history.pushState(null, "", "/portal/tickets");
    await aFewTries();
    expect(followed).toEqual([]);
  });

  test.each([
    ["keyboard", true],
    ["screen reader, which sends no key", false],
  ])("Does not cost the next press by %s", async (_how, isKeyboard) => {
    // A browser sends no click at all when the pressed link has gone.
    pointer("pointerdown", find("main > a"));
    drawAgain(list(ROWS));
    pointer("pointerup", find("main"));
    await aFewTries();
    if (isKeyboard) {
      const enter = new dom.window.KeyboardEvent("keydown", { key: "Enter" });
      dom.window.document.dispatchEvent(enter);
    }
    // Both send a click without a mouse.
    expect(pointer("click", find("tr:nth-child(1) a"), { detail: 0 })).toBe(true);
    expect(followed).toEqual([" #all", "BakuOpen #open"]);
  });

  test.each([
    [
      "a key",
      () =>
        dom.window.document.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "k" })),
    ],
    ["the wheel", () => pointer("wheel", find("main"))],
    ["another press", () => pointer("pointerdown", find("main"))],
    ["the browser's own menu", () => pointer("contextmenu", find("main"))],
    [
      "a window that has opened",
      () => container().insertAdjacentHTML("beforeend", '<div role="dialog">Search</div>'),
    ],
  ])("Is not followed after %s", async (_what, next) => {
    tapAcross("main > a", "<p>Loading</p>");
    next();
    await aFewTries();
    drawAgain(list(ROWS));
    await aFewTries();
    expect(followed).toEqual([]);
  });

  describe("And only hidden at first", () => {
    /** Hides the pressed link as React does before it takes a part away. */
    function tapWhileHidden() {
      const link = find("main > a");
      pointer("pointerdown", link);
      Object.assign(link, { getClientRects: () => [] });
      pointer("pointerup", find("main"));
      pointer("click", find("main"));
    }
    afterEach(() => setSystemTime());

    test("Is followed when it is back", async () => {
      tapWhileHidden();
      await aFewTries();
      expect(followed).toEqual([]);
      drawAgain(list(ROWS));
      await aFewTries();
      expect(followed).toEqual([" #all"]);
    });

    test("Is forgotten after five seconds", async () => {
      tapWhileHidden();
      await aFewTries();
      setSystemTime(new Date(Date.now() + 5500));
      await aFewTries();
      drawAgain(list(ROWS));
      await aFewTries();
      expect(followed).toEqual([]);
    });
  });

  test("Is followed when only the menu around it had started", async () => {
    pointer("pointerdown", find("main > a"));
    answerPointerDown();
    drawAgain(list(ROWS));
    pointer("pointerup", find("main"));
    await aFewTries();
    expect(followed).toEqual([" #all"]);
  });

  test("Is left to the browser when it writes a mail or calls", async () => {
    const mail = '<a href="mailto:e2e@citius-e2e.test">Write</a>';
    drawAgain(mail);
    tapAcross("main > a", mail);
    await aFewTries();
    expect(followed).toEqual([]);
  });

  test("Is left to the browser when it opens another window", async () => {
    const outside = '<a href="#new" target="_blank">Map</a>';
    drawAgain(outside);
    tapAcross("main > a", outside);
    await aFewTries();
    expect(followed).toEqual([]);
  });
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
