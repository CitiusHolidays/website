import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useEffect, useEffectEvent } from "react";
import { requestDocumentPreview } from "@/lib/portal/documentPreview";
import { until } from "../portalTestWaits";

/** Looking for words in a document, over a viewer that finds them three times. */
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citius.test/portal",
});
const PLACE = /(\d) of (\d)/;
const nothing = () => undefined;
const found = { current: 0, total: 3 };
const step = (by) => {
  found.current = ((found.current - 1 + by + found.total) % found.total) + 1;
  return Promise.resolve({ ...found });
};
const asked = [];
const viewer = {
  clearSearch: nothing,
  find: (words) => {
    asked.push(words);
    found.current = 1;
    return Promise.resolve({ ...found });
  },
  findNext: () => step(1),
  findPrevious: () => step(-1),
  fitWidth: nothing,
  supportsSearch: true,
  zoomIn: nothing,
  zoomOut: nothing,
};

let createRoot;
let DocumentPreviewHost;
beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  for (const name of [
    "CustomEvent",
    "document",
    "Element",
    "Event",
    "HTMLElement",
    "KeyboardEvent",
    "MouseEvent",
    "MutationObserver",
    "Node",
  ]) {
    globalThis[name] = dom.window[name];
  }
  globalThis.PointerEvent = dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = clearTimeout;
  dom.window.matchMedia = () => ({ addEventListener: nothing, removeEventListener: nothing });
  globalThis.matchMedia = dom.window.matchMedia;
  mock.module("./DocumentPreviewRenderers", () => ({
    DocumentPreviewRenderer({ onController }) {
      const handOver = useEffectEvent(() => onController(viewer));
      useEffect(() => handOver(), []);
      return <p>The document</p>;
    },
  }));
  ({ createRoot } = await import("react-dom/client"));
  ({ DocumentPreviewHost } = await import("./DocumentPreviewHost"));
});
afterAll(() => {
  globalThis.fetch = undefined;
  mock.restore();
  dom.window.close();
});

const says = (words) => () => document.body.textContent.includes(words);
const press = (words) =>
  act(async () =>
    [...document.querySelectorAll("button")].find((each) => each.textContent === words).click()
  );

test("Find goes to the first place, and again to the next one, round and round", async () => {
  globalThis.fetch = () =>
    Promise.resolve(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        headers: {
          "Content-Disposition": "inline; filename=offer.docx",
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        },
      })
    );
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<DocumentPreviewHost />));
  act(() => requestDocumentPreview({ sourceUrl: "/api/portal/files/commercial/file-1" }));
  await until(says("The document"));
  const field = document.querySelector("#document-preview-search");
  act(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(
      field,
      "Baku"
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const find = () =>
    act(async () =>
      field.closest("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    );
  const place = () => document.body.textContent.match(PLACE)?.slice(1);
  const places = [];
  for (let time = 0; time < 4; time += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one search after another
    await find();
    places.push(place()?.[0]);
  }
  expect(places).toEqual(["1", "2", "3", "1"]);
  expect(asked).toEqual(["Baku"]);
  await press("Previous match");
  expect(place()).toEqual(["3", "3"]);
  await press("Next match");
  expect(place()).toEqual(["1", "3"]);
  await act(async () => root.unmount());
});
