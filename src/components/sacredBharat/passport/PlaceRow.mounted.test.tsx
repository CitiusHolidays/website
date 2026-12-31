import { afterEach, beforeEach, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import type { Root } from "react-dom/client";
import { getSite } from "@/lib/sacredBharat/catalogue";

const DRAFT_KEY = "citius-sacred-bharat-draft";
const GLOBALS = ["document", "Event", "HTMLElement", "Node", "window"];
const SAME_PRESS_MS = 460;
const saved = new Map<string, unknown>();
let dom: JSDOM;
let root: Root;

beforeEach(async () => {
  dom = new JSDOM("<!doctype html><ul></ul>", { url: "https://citiusholidays.com/" });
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
  const [{ createRoot }, { PlaceRow }, { passport, usePassport }] = await Promise.all([
    import("react-dom/client"),
    import("./PlaceRow"),
    import("./passport"),
  ]);
  const site = getSite("kedarnath");
  const list = dom.window.document.querySelector("ul");
  if (!(site && list)) {
    throw new Error("The fixture is incomplete");
  }
  function OnePlace() {
    const { planned, visits } = usePassport();
    const visit = visits.find(({ templeId }) => templeId === "kedarnath");
    return site ? (
      <PlaceRow
        isVisited={Boolean(visit)}
        isWish={planned.length > 0}
        site={site}
        visitedOn={visit?.visitedOn}
      />
    ) : null;
  }
  root = createRoot(list);
  await act(() => {
    passport.shelfChanged();
    root.render(<OnePlace />);
  });
});
afterEach(async () => {
  await act(() => root.unmount());
  dom.window.close();
  Object.assign(globalThis, Object.fromEntries(saved));
});

const text = () => dom.window.document.body.textContent ?? "";
const button = (name: string) => {
  const found = [...dom.window.document.querySelectorAll("button")].find(
    ({ textContent }) => textContent === name
  );
  if (!found) {
    throw new Error(`No button "${name}" in: ${text()}`);
  }
  return found;
};
const press = (name: string) => act(() => button(name).click());
const kept = () => dom.window.localStorage.getItem(DRAFT_KEY);
const pause = () => new Promise((resolve) => setTimeout(resolve, SAME_PRESS_MS));

test("A quick double press marks a place once, and a later press undoes it", async () => {
  const mark = button("Been here");
  mark.focus();
  await act(() => {
    mark.click();
    mark.click();
  });
  expect(text()).toContain("Visited, 120 points earned");
  expect(kept()).toContain("kedarnath");
  // The keyboard is still on the button, which now undoes.
  expect(dom.window.document.activeElement?.textContent).toBe("Undo");
  await pause();
  await press("Undo");
  expect(text()).toContain("Been here");
  expect(kept()).not.toContain("kedarnath");
});

test("A visit keeps a year alone, and refuses a date that never was", async () => {
  await pause();
  await press("Been here");
  await press("Add a date");
  const year = dom.window.document.querySelector<HTMLInputElement>("input[name=year]");
  const type = (value: string) =>
    act(() => {
      const { set } =
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value") ?? {};
      if (year) {
        set?.call(year, value);
      }
      year?.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
  await type("3024");
  await press("Save date");
  expect(text()).toContain("a day that has passed");
  expect(year?.getAttribute("aria-invalid")).toBe("true");
  await type("2019");
  await press("Save date");
  expect(text()).toContain("Visited 2019, 120 points earned");
  expect(kept()).toContain('"visitedOn":"2019"');
});
