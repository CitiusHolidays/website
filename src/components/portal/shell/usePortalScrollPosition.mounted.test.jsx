import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";

const dom = new JSDOM('<!doctype html><html><body><main id="portal-main"></main></body></html>', {
  url: "https://citius.test/portal/queries",
});
let pathname = "/portal/queries";
let entry = "list";
let pageHeight = 3000;
let resized = () => undefined;
let root;

mock.module("next/navigation", () => ({ usePathname: () => pathname }));

function scrollTo(_left, top) {
  dom.window.scrollY = top;
  dom.window.dispatchEvent(new dom.window.Event("scroll"));
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
    }
    disconnect() {
      resized = () => undefined;
    }
    observe() {
      resized = this.callback;
    }
  };
  dom.window.innerHeight = 900;
  dom.window.scrollTo = scrollTo;
  Object.defineProperty(dom.window.document.documentElement, "scrollHeight", {
    get: () => pageHeight,
  });
  dom.window.navigation = {
    get currentEntry() {
      return { key: entry };
    },
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await visit("/portal/queries", "list");
});

afterAll(async () => {
  await act(async () => root.unmount());
  mock.restore();
  dom.window.close();
});

async function visit(path, key) {
  const { usePortalScrollPosition } = await import("./usePortalScrollPosition");
  pathname = path;
  entry = key;
  function Shell() {
    usePortalScrollPosition();
    return null;
  }
  Shell.displayName = "Shell";
  visit.Shell ??= Shell;
  await act(async () => root.render(<visit.Shell path={path} />));
}

function resizeTo(height) {
  pageHeight = height;
  if (dom.window.scrollY > height - 900) {
    scrollTo(0, height - 900);
  }
  resized();
}

test("A new page opens at its top", async () => {
  scrollTo(0, 1200);
  await visit("/portal/visa", "visa");
  expect(dom.window.scrollY).toBe(0);
});

test("Back waits for the rows, and holds through a return to the loading state", async () => {
  pageHeight = 900;
  await visit("/portal/queries", "list");
  expect(dom.window.scrollY).toBe(0);
  resizeTo(3000);
  expect(dom.window.scrollY).toBe(1200);
  resizeTo(900);
  resizeTo(3000);
  expect(dom.window.scrollY).toBe(1200);
});

test("Back holds the row while content above it settles", async () => {
  await visit("/portal/visa", "visa-settle");
  pageHeight = 3048;
  await visit("/portal/queries", "list");
  const { style } = document.documentElement;
  expect(style.overflowAnchor).toBe("none");
  // The browser moves the page up with the 48px that went away above the rows.
  scrollTo(0, 1152);
  resizeTo(3000);
  expect(dom.window.scrollY).toBe(1200);
  dom.window.dispatchEvent(new dom.window.Event("wheel"));
  expect(style.overflowAnchor).toBe("");
});

test("Scrolling by hand ends the restore", async () => {
  await visit("/portal/visa", "visa-2");
  pageHeight = 900;
  await visit("/portal/queries", "list");
  dom.window.dispatchEvent(new dom.window.Event("wheel"));
  resizeTo(3000);
  expect(dom.window.scrollY).toBe(0);
});

test("Changing filters keeps the position", async () => {
  scrollTo(0, 700);
  await visit("/portal/queries", "list");
  expect(dom.window.scrollY).toBe(700);
});
