import { afterAll, beforeAll, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";

/** Each field of a checklist item, changed on the form as Operations would, is in what is saved. */
const nothing = () => undefined;
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal/job-cards",
});
const ITEM = { dueDate: null, id: "pack", kind: "traveller", note: null, title: "Pack" };
let parts;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { window } = dom;
  globalThis.window = window;
  for (const name of [
    "document",
    "Element",
    "Event",
    "HTMLButtonElement",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLTextAreaElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
    "SVGElement",
    "navigator",
  ]) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: window[name],
      writable: true,
    });
  }
  globalThis.PointerEvent = window.MouseEvent;
  globalThis.ResizeObserver = class {
    disconnect = nothing;
    observe = nothing;
    unobserve = nothing;
  };
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  window.HTMLElement.prototype.scrollIntoView = nothing;
  window.matchMedia = () => ({
    addEventListener: nothing,
    matches: false,
    removeEventListener: nothing,
  });
  globalThis.matchMedia = window.matchMedia;
  parts = { ...(await import("react-dom/client")), ...(await import("./ItemsForm")) };
});
afterAll(() => dom.window.close());

const soon = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const field = (label) =>
  [...document.querySelectorAll("input, textarea")].find((each) =>
    [...(each.labels ?? [])].some((name) => name.textContent.startsWith(label))
  );
async function type(label, words) {
  await act(() => {
    const input = field(label);
    const { prototype } = input.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(input, words);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function press(target) {
  await act(() => {
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    target.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
    target.click();
  });
  await soon();
}

test("the name, the note, the day and who does it are all saved", async () => {
  const saved = [];
  function Form() {
    const [items, setItems] = useState([ITEM]);
    const desk = { edit: setItems, items, saveDraft: () => saved.push(items), saving: false };
    const { formRef, whenReady: _whenReady, ...form } = parts.useItemsForm(desk);
    return <parts.ItemsForm desk={desk} formRef={formRef} report={nothing} {...form} />;
  }
  const root = parts.createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Form />));
  await press(
    [...document.querySelectorAll("button")].find((each) => each.textContent.startsWith("Pack"))
  );

  await type("Name", "Pack a shawl");
  await type("Note", "It is cold at night");
  await type("Due", "12/12/2026");
  await press(document.querySelector('[data-field-label="Who does it"]'));
  await press(
    [...document.querySelectorAll('[role="option"]')].find((each) =>
      each.textContent.includes("Citius confirms it")
    )
  );
  await act(async () => document.querySelector("form").requestSubmit());

  expect(saved).toEqual([
    [
      {
        ...ITEM,
        dueDate: "2026-12-12",
        kind: "citius",
        note: "It is cold at night",
        title: "Pack a shawl",
      },
    ],
  ]);
  await act(async () => root.unmount());
});
