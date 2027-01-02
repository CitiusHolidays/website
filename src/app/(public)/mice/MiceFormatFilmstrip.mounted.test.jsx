import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { PROGRAMME_FORMATS } from "./miceContent";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citius.test/mice",
});
mock.module("next/image", () => ({ default: ({ alt }) => <span>{alt}</span> }));
mock.module("@/components/layout/AnimatedSection", () => ({
  default: ({ children }) => <section>{children}</section>,
}));

let MiceFormatFilmstrip;
let createRoot;
beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
  ({ createRoot } = await import("react-dom/client"));
  ({ default: MiceFormatFilmstrip } = await import("./MiceFormatFilmstrip"));
});
afterAll(() => {
  mock.restore();
  dom.window.close();
});

function Strip() {
  const [id, setId] = useState(PROGRAMME_FORMATS[0].id);
  return <MiceFormatFilmstrip activeFormatId={id} onSelectFormat={setId} />;
}

test("the arrow, Home and End keys reach every event type, also from one that is closed", async () => {
  const page = document.body.appendChild(document.createElement("div"));
  const root = createRoot(page);
  await act(async () => root.render(<Strip />));
  const tab = ({ id }) => page.querySelector(`#filmstrip-tab-${id}`);
  const press = (format, key) =>
    act(async () =>
      tab(format).dispatchEvent(
        new dom.window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, key })
      )
    );
  const open = () =>
    PROGRAMME_FORMATS.filter((format) => tab(format).getAttribute("aria-selected") === "true");
  const [first, second, third] = PROGRAMME_FORMATS;
  const last = PROGRAMME_FORMATS.at(-1);
  await press(first, "End");
  expect(open()).toEqual([last]);
  // Each of these is pressed on a type that is closed at that moment.
  for (const [from, key, to] of [
    [second, "ArrowRight", third],
    [first, "ArrowLeft", last],
    [second, "Home", first],
    [third, "ArrowDown", PROGRAMME_FORMATS[3 % PROGRAMME_FORMATS.length]],
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one key after another
    await press(from, key);
    expect(open()).toEqual([to]);
  }
  await act(async () => root.unmount());
});
