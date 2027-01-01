import { afterAll, beforeAll, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

mock.module("next/navigation", () => ({
  usePathname: () => "/sacred-bharat/places",
  useSearchParams: () => new URLSearchParams(),
}));

const GLOBALS = ["document", "Event", "HTMLElement", "Node", "window"];
const saved = new Map<string, unknown>();
const dom = new JSDOM("<!doctype html><main></main>", {
  url: "https://citiusholidays.com/sacred-bharat/places",
});

beforeAll(() => {
  for (const name of GLOBALS) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)?.value);
  }
  Object.assign(globalThis, {
    document: dom.window.document,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    Node: dom.window.Node,
    window: dom.window,
  });
});
afterAll(() => {
  mock.restore();
  dom.window.close();
  Object.assign(globalThis, Object.fromEntries(saved));
});

test("The row of collections follows the keyboard and never moves under a finger", async () => {
  const [{ createRoot }, { Filters }] = await Promise.all([
    import("react-dom/client"),
    import("./PlacesScreen"),
  ]);
  const main = dom.window.document.querySelector("main");
  if (!main) {
    throw new Error("The fixture is incomplete");
  }
  const root = createRoot(main);
  await act(() => root.render(<Filters found={0} />));
  const [, chip] = main.querySelectorAll<HTMLButtonElement>("fieldset button");
  if (!chip) {
    throw new Error("The row has no collections");
  }
  const moved = mock();
  chip.scrollIntoView = moved;
  // Only a browser knows which of the two it was. It says so with :focus-visible.
  let isKeyboard = false;
  Object.defineProperty(chip, "matches", {
    value: (selector: string) => selector === ":focus-visible" && isKeyboard,
  });

  await act(() => chip.focus());
  expect(moved).not.toHaveBeenCalled();

  await act(() => chip.blur());
  isKeyboard = true;
  await act(() => chip.focus());
  expect(moved).toHaveBeenCalledTimes(1);
  await act(() => root.unmount());
});
