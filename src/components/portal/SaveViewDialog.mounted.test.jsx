// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks stay close to their harness.
// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { dialogIsGone, dialogIsIn, questionIsIn, until } from "./portalTestWaits";

let createRoot;
let PortalConfirmProvider;
let SaveViewDialog;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal/queries",
});
const DESKTOP_QUERY_PATTERN = /min-width:\s*1024px/;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.HTMLInputElement = dom.window.HTMLInputElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.Event = dom.window.Event;
  globalThis.InputEvent = dom.window.InputEvent;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  dom.window.HTMLElement.prototype.attachEvent = () => undefined;
  dom.window.HTMLElement.prototype.detachEvent = () => undefined;
  const matchMedia = (query) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => false,
    matches: DESKTOP_QUERY_PATTERN.test(String(query)),
    media: String(query),
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalConfirmProvider } = await import("./PortalConfirmDialog"));
  ({ default: SaveViewDialog } = await import("./SaveViewDialog"));
});

afterAll(() => dom.window.close());

function Harness({ onSave = async () => undefined, saving = false }) {
  const [open, setOpen] = useState(false);
  return (
    <PortalConfirmProvider>
      <button id="save-view-trigger" onClick={() => setOpen(true)} type="button">
        Save view
      </button>
      <SaveViewDialog onClose={() => setOpen(false)} onSave={onSave} open={open} saving={saving} />
    </PortalConfirmProvider>
  );
}

/** The dialog is ready for keys and clicks once it has moved focus to its field. */
const viewNameHasFocus = () => document.activeElement?.matches('[role="dialog"] input') ?? false;

async function enterViewName(input, value) {
  await act(async () => {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    valueSetter?.call(input, value);
    input.dispatchEvent(
      new InputEvent("input", { bubbles: true, data: value, inputType: "insertText" })
    );
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("SaveViewDialog", () => {
  test("Opens in the staff form frame with its content and controls", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    await act(async () => container.querySelector("#save-view-trigger").click());
    await until(viewNameHasFocus);

    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog.querySelector("input");
    const buttons = [...dialog.querySelectorAll("button")];

    expect(dialog.parentElement.className).toContain("z-[80]");
    expect(dialog.querySelector(`label[for="${input.id}"]`).textContent).toBe("View name");
    expect(input.maxLength).toBe(80);
    expect(dialog.tagName).toBe("FORM");
    expect(dialog.className).toContain("portal-record-drawer");
    expect(dialog.textContent).toContain("Save current view");
    expect(dialog.textContent).toContain("View name");
    expect(input.placeholder).toBe("e.g. My open queries");
    expect(
      buttons.map((button) => button.getAttribute("aria-label") || button.textContent.trim())
    ).toEqual(["Close dialog", "Cancel", "Save"]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Uses modal semantics, traps focus, and restores the trigger on Escape", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    const trigger = container.querySelector("#save-view-trigger");
    trigger.focus();
    await act(async () => trigger.click());
    await until(viewNameHasFocus);

    const dialog = document.querySelector('[role="dialog"]');
    // The page behind stops scrolling a moment after the dialog opens.
    await until(() => document.body.style.overflowY === "hidden");
    const input = dialog.querySelector("input");
    const cancel = dialog.querySelector('button[type="button"]:not([aria-label])');
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBeTruthy();
    expect(container.getAttribute("aria-hidden")).toBe("true");
    expect(document.body.style.overflowY).toBe("hidden");
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked")).toBe(true);
    expect(document.activeElement).toBe(input);

    const [beforeGuard, afterGuard] = dialog.parentElement.querySelectorAll(
      '[data-base-ui-focus-guard][data-type="inside"]'
    );
    await act(async () => beforeGuard.focus());
    await until(() => document.activeElement === cancel);
    expect(document.activeElement).toBe(cancel);

    const close = dialog.querySelector('[aria-label="Close dialog"]');
    await act(async () => afterGuard.focus());
    await until(() => document.activeElement === close);
    expect(document.activeElement).toBe(close);

    await act(async () =>
      dialog.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
      )
    );
    await until(() => dialogIsGone(trigger) && document.body.style.overflowY === "");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.hasAttribute("aria-hidden")).toBe(false);
    expect(document.body.style.overflowY).toBe("");
    expect(document.documentElement.hasAttribute("data-base-ui-scroll-locked")).toBe(false);
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Asks on an outside click, then restores focus and clears the draft", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    const trigger = container.querySelector("#save-view-trigger");
    trigger.focus();
    await act(async () => trigger.click());
    await until(viewNameHasFocus);

    const input = document.querySelector('[role="dialog"] input');
    await enterViewName(input, "Temporary name");
    const backdrop = document.querySelector(".portal-record-scrim");
    await act(async () => {
      backdrop.dispatchEvent(
        new globalThis.PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          pointerType: "mouse",
        })
      );
      backdrop.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await until(() => document.querySelector('[role="alertdialog"]'));
    expect(input.value).toBe("Temporary name");
    const discard = [...document.querySelectorAll('[role="alertdialog"] button')].find(
      (button) => button.textContent.trim() === "Discard changes"
    );
    await act(async () => discard.click());
    await until(() => document.activeElement === trigger);

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());
    await until(viewNameHasFocus);
    expect(document.querySelector('[role="dialog"] input').value).toBe("");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Blocks Escape, outside dismissal, cancel, and submit while saving", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness />));
    await act(async () => container.querySelector("#save-view-trigger").click());
    await until(viewNameHasFocus);
    await act(async () => root.render(<Harness saving />));

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.querySelector("input").matches(":disabled")).toBe(true);
    const [close, cancel, save] = dialog.querySelectorAll("button");
    expect(close.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    expect(save.disabled).toBe(true);

    await act(async () =>
      dialog.dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { bubbles: true, key: "Escape" })
      )
    );
    const backdrop = document.querySelector(".portal-record-scrim");
    await act(async () => {
      backdrop.dispatchEvent(
        new globalThis.PointerEvent("pointerdown", {
          bubbles: true,
          button: 0,
          pointerType: "mouse",
        })
      );
      backdrop.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector('[role="dialog"]')).toBe(dialog);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Trims the saved name, keeps favorite metadata, and closes after success", async () => {
    const saves = [];
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => root.render(<Harness onSave={async (...args) => saves.push(args)} />));
    const trigger = container.querySelector("#save-view-trigger");
    trigger.focus();
    await act(async () => trigger.click());
    await until(viewNameHasFocus);

    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog.querySelector("input");
    await enterViewName(input, "  Leadership view  ");
    expect(input.value).toBe("  Leadership view  ");
    expect(dialog.querySelector('button[type="submit"]').disabled).toBe(false);
    await act(async () => {
      dialog.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }));
    });
    await until(() => dialogIsGone(trigger));

    expect(saves).toEqual([["Leadership view", { isFavorite: true }]]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Asks before a typed name is lost, and keeps it when saving fails", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const press = async (scope, text, seen) => {
      const button = [...scope.querySelectorAll("button")].find(
        (candidate) => candidate.textContent.trim() === text
      );
      await act(async () => button.click());
      await until(seen);
    };
    const refuse = async () => {
      throw new Error("offline");
    };

    await act(async () => root.render(<Harness onSave={refuse} />));
    await act(async () => container.querySelector("#save-view-trigger").click());
    await until(dialogIsIn);
    const dialog = document.querySelector('[role="dialog"]');
    const input = dialog.querySelector("input");
    await enterViewName(input, "Leadership view");
    await act(async () =>
      dialog.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true }))
    );
    await until(() => input.getAttribute("aria-invalid") === "true");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(dialog.textContent).toContain("This view was not saved. Try again.");
    expect(input.value).toBe("Leadership view");

    await press(dialog, "Cancel", questionIsIn);
    const question = document.querySelector('[role="alertdialog"]');
    expect(question?.textContent).toContain("Discard changes?");
    await press(question, "Keep editing", dialogIsIn);
    expect(input.value).toBe("Leadership view");

    await press(dialog, "Cancel", questionIsIn);
    await press(document.querySelector('[role="alertdialog"]'), "Discard changes", () =>
      dialogIsGone()
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });
});
