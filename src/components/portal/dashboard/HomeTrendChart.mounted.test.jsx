import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { axisTicks, HomeTrendChart, placePoints } from "./HomeTrendChart";

const dom = new JSDOM("<!doctype html><html><body></body></html>");

// React checks which events the browser has when it is first loaded, so load it after the DOM.
let createRoot;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  ({ createRoot } = await import("react-dom/client"));
});

afterAll(() => dom.window.close());

const POINTS = [
  { date: "2026-10-01", name: "October 2026", tick: "Oct" },
  { date: "2026-11-01", name: "November 2026", tick: "Nov" },
  { date: "2026-12-01", name: "December 2026 so far", tick: "Dec" },
];

describe("Home trend chart", () => {
  test("Places each month by its real date", () => {
    const [first, middle, last] = placePoints(POINTS);
    expect([first, last]).toEqual([0, 100]);
    expect(middle).toBeCloseTo((31 / 61) * 100, 5);
  });

  test("Uses few, even axis steps that reach the highest value", () => {
    expect(axisTicks(7, true)).toEqual([0, 3, 6, 9]);
    expect(axisTicks(2, true)).toEqual([0, 1, 2]);
    expect(axisTicks(0, true)).toEqual([0, 1]);
    const money = axisTicks(35_600_000, false);
    expect(money.length).toBeLessThanOrEqual(5);
    expect(money.at(-1)).toBeGreaterThanOrEqual(35_600_000);
  });

  test("Reads every value to a keyboard and to a screen reader", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() =>
      root.render(
        <HomeTrendChart
          caption="Confirmed orders by month"
          points={POINTS}
          series={[
            {
              format: String,
              id: "confirmed",
              label: "Confirmed orders",
              tone: "accent",
              values: [4, 9, 2],
            },
          ]}
          tickFormat={String}
          whole
        />
      )
    );
    const slider = container.querySelector('input[type="range"]');
    expect(slider.getAttribute("aria-valuetext")).toBe("December 2026 so far: Confirmed orders 2");
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value"
      ).set;
      setValue.call(slider, "1");
      slider.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    expect(slider.getAttribute("aria-valuetext")).toBe("November 2026: Confirmed orders 9");
    expect([...container.querySelectorAll("tbody tr")].map((row) => row.textContent)).toEqual([
      "October 20264",
      "November 20269",
      "December 2026 so far2",
    ]);
    // Hidden by a box around it: a hidden table itself keeps its rows' height and lengthens the page.
    const table = container.querySelector("table");
    expect(table.classList.contains("sr-only")).toBe(false);
    expect(table.parentElement.className).toBe("sr-only");
    act(() => root.unmount());
  });
});
