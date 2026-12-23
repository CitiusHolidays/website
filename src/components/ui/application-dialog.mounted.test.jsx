// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are local to the harness.
// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { aMoment, dialogIsGone, dialogIsIn, until } from "../portal/portalTestWaits";

let createRoot;
let ControlledDialog;
let ControlledDialogClose;
let ControlledDialogTitle;
let PortalActionMenu;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

/** How long a window waits for the opener to get the focus. The test plays this timer itself. */
const PATIENCE_MS = 250;
let patience = [];
const runPatience = () =>
  act(async () => {
    const due = patience;
    patience = [];
    for (const callback of due) {
      callback();
    }
  });

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { window } = dom;
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
  ]) {
    globalThis[name] = window[name];
  }
  globalThis.window = window;
  globalThis.PointerEvent = window.PointerEvent ?? window.MouseEvent;
  globalThis.getComputedStyle = window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  window.requestAnimationFrame = globalThis.requestAnimationFrame;
  window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  const startTimer = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay) => {
    if (delay !== PATIENCE_MS) {
      return startTimer(callback, delay);
    }
    patience.push(callback);
    return 0;
  };
  ({ createRoot } = await import("react-dom/client"));
  ({ ControlledDialog, ControlledDialogClose, ControlledDialogTitle } = await import(
    "./application-dialog"
  ));
  ({ PortalActionMenu } = await import("../portal/PortalActionMenu"));
});

afterEach(() => {
  patience = [];
  Reflect.deleteProperty(dom.window.HTMLElement.prototype, "getAnimations");
  document.body.replaceChildren();
});
afterAll(() => dom.window.close());

function MenuWithWindow() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [windowOpen, setWindowOpen] = useState(false);
  return (
    <>
      <PortalActionMenu
        aria-label="List actions"
        onOpenChange={setMenuOpen}
        open={menuOpen}
        trigger={(props) => (
          <button {...props} type="button">
            More
          </button>
        )}
      >
        <button onClick={() => setWindowOpen(true)} type="button">
          Export
        </button>
      </PortalActionMenu>
      <ControlledDialog onOpenChange={setWindowOpen} open={windowOpen} triggerless>
        <ControlledDialogTitle>Export</ControlledDialogTitle>
        <ControlledDialogClose>Cancel</ControlledDialogClose>
      </ControlledDialog>
    </>
  );
}

/** Keeps every menu on its way out until the returned function runs. */
function holdMenuExit() {
  let release;
  const finished = new Promise((resolve) => {
    release = resolve;
  });
  dom.window.HTMLElement.prototype.getAnimations = function getAnimations() {
    return this.matches('[role="menu"][data-closed]') ? [{ finished }] : [];
  };
  return release;
}

const menu = () => document.querySelector('[role="menu"]');
const focusIsIn = (node) => node?.contains(document.activeElement);

test("A window opened from a menu that is slow to close gives the focus back to the menu's button", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<MenuWithWindow />));
  const more = container.querySelector("button");
  const releaseMenu = holdMenuExit();
  await act(async () => {
    more.focus();
    more.click();
  });
  await until(() => focusIsIn(menu()));
  const exportItem = menu().querySelector('[role="menuitem"]');
  await act(async () => {
    exportItem.focus();
    exportItem.click();
  });
  await until(() => menu().hasAttribute("data-closed"));

  await runPatience();
  await act(async () => releaseMenu());
  await until(() => !menu() && dialogIsIn());
  expect(focusIsIn(document.querySelector('[role="dialog"]'))).toBe(true);

  await act(async () => document.querySelector('[role="dialog"] button').click());
  await until(() => dialogIsGone(more));
  expect(document.activeElement).toBe(more);
  await act(async () => root.unmount());
});

const windows = () => document.querySelectorAll('[role="dialog"]');

/** A press on what lies behind the window. `clicks` counts them as the browser does. */
const pressBackdrop = (clicks) =>
  act(async () => {
    const backdrop = windows()[0].parentElement.querySelector('[role="presentation"]');
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      const init = { bubbles: true, button: 0, cancelable: true, detail: clicks };
      backdrop.dispatchEvent(new dom.window.MouseEvent(type, init));
    }
  });

/**
 * Mounts the page, opens its menu and presses Export, with the menu kept on its way out. A second
 * press follows with no pause: once the window is there, it covers the menu and no press reaches it.
 */
async function openFromLeavingMenu({ pressTwice = false } = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<MenuWithWindow />));
  const more = container.querySelector("button");
  const releaseMenu = holdMenuExit();
  await act(async () => {
    more.focus();
    more.click();
  });
  await until(() => focusIsIn(menu()));
  const item = menu().querySelector('[role="menuitem"]');
  act(() => {
    item.focus();
    item.click();
  });
  if (pressTwice) {
    expect(menu().hasAttribute("data-closed")).toBe(true);
    expect(windows()).toHaveLength(0);
    act(() => item.click());
  }
  await until(() => menu().hasAttribute("data-closed"));
  return { more, releaseMenu, root };
}

test("A window opened from a menu does not wait for the menu to go, and keeps the focus when it has", async () => {
  const { more, releaseMenu, root } = await openFromLeavingMenu();
  await until(dialogIsIn);
  expect(menu()).not.toBeNull();
  await until(() => focusIsIn(windows()[0]));

  await act(async () => releaseMenu());
  await until(() => !menu());
  expect(focusIsIn(windows()[0])).toBe(true);

  await act(async () => windows()[0].querySelector("button").click());
  await until(() => dialogIsGone(more));
  expect(document.activeElement).toBe(more);
  await act(async () => root.unmount());
});

test("Escape closes the window while the menu is still going, and the focus is on the menu's button", async () => {
  const { more, releaseMenu, root } = await openFromLeavingMenu();
  await until(() => focusIsIn(windows()[0]));
  await act(async () =>
    document.activeElement.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" })
    )
  );
  await until(() => windows().length === 0);
  await act(async () => releaseMenu());
  await until(() => !menu() && document.activeElement === more);
  expect(document.activeElement).toBe(more);
  await act(async () => root.unmount());
});

test("A second press on the way opens no second window, and does not close the first", async () => {
  const { releaseMenu, root } = await openFromLeavingMenu({ pressTwice: true });
  await until(dialogIsIn);
  expect(windows()).toHaveLength(1);

  // The rest of a double click falls on the backdrop, which is already under the pointer.
  await pressBackdrop(2);
  await aMoment();
  expect(windows()).toHaveLength(1);
  await act(async () => releaseMenu());
  await until(() => !menu());
  expect(windows()).toHaveLength(1);

  await pressBackdrop(1);
  await until(() => windows().length === 0);
  expect(windows()).toHaveLength(0);
  await act(async () => root.unmount());
});
