import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

const dom = new JSDOM("<!doctype html><main></main>", {
  url: "https://citiusholidays.com/contact",
});
const printed = spyOn(console, "error").mockImplementation(() => undefined);
const parts = {};
let asked = 0;
let isLineGood = false;
let pathname = "/contact";
let root;

mock.module("next/navigation", () => ({ usePathname: () => pathname }));

const Late = () => <p>The late part</p>;
const load = () => {
  asked += 1;
  return isLineGood ? Promise.resolve(Late) : Promise.reject(new Error("Failed to load chunk"));
};
function Page() {
  const { hasFailed, part: Part, retry } = parts.useLatePart("the late part", load);
  return (
    <>
      <input aria-label="Name" />
      {Part ? <Part /> : null}
      {hasFailed ? (
        <button onClick={retry} type="button">
          Try again
        </button>
      ) : null}
    </>
  );
}

beforeAll(async () => {
  Object.assign(globalThis, {
    document: dom.window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    window: dom.window,
  });
  Object.assign(parts, await import("react-dom/client"), await import("./useLatePart"));
});
const show = () =>
  act(async () => {
    root.render(<Page />);
    await Promise.resolve();
  });
beforeEach(async () => {
  asked = 0;
  isLineGood = false;
  pathname = "/contact";
  printed.mockClear();
  root = parts.createRoot(document.querySelector("main"));
  await show();
  document.querySelector("input").value = "Asha Rao";
});
afterEach(() => act(() => root.unmount()));
afterAll(() => {
  mock.restore();
  dom.window.close();
});
const button = () => document.querySelector("button");
const isShown = () => document.body.textContent.includes("The late part");

test("The page and what was typed stay when the part does not come, and the console says why", () => {
  expect(document.querySelector("input").value).toBe("Asha Rao");
  expect(button()).not.toBeNull();
  expect(printed.mock.calls.map(([words]) => words)).toEqual(["Did not load: the late part."]);
});

test.each([
  ["when the line is back", () => dom.window.dispatchEvent(new dom.window.Event("online"))],
  ["when it is asked to", () => button().click()],
  [
    "on the next page",
    () => {
      pathname = "/about";
      root.render(<Page />);
    },
  ],
])("It is asked for again %s", async (_when, again) => {
  isLineGood = true;
  await act(async () => {
    again();
    await Promise.resolve();
  });
  expect(isShown()).toBe(true);
  expect(button()).toBeNull();
  expect(document.querySelector("input").value).toBe("Asha Rao");
  expect(asked).toBe(2);
});
