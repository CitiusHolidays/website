import { JSDOM } from "jsdom";

/**
 * The page the Travel Account's component tests are drawn in. React DOM looks for a window once, when it
 * loads, and never again, so the page is made first and React DOM loaded after it: a test takes
 * `createRoot` from here and never imports it. It is one page and is never closed, so the files also pass
 * together in one process, where they share that one React. A test that only draws a component to text
 * imports it as well, or the menus it loads would stay without a window for every file after it.
 */
const accountPage = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/account",
}).window;

for (const name of [
  "Element",
  "Event",
  "HTMLElement",
  "HTMLInputElement",
  "KeyboardEvent",
  "MouseEvent",
  "Node",
  "PointerEvent",
]) {
  globalThis[name] = accountPage[name];
}
Object.assign(globalThis, {
  cancelAnimationFrame: (id) => clearTimeout(id),
  document: accountPage.document,
  getComputedStyle: accountPage.getComputedStyle.bind(accountPage),
  IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: (callback) => setTimeout(callback, 0),
  window: accountPage,
});

export const { createRoot, hydrateRoot } = await import("react-dom/client");
