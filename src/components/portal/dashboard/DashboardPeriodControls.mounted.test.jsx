// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks are intentionally local.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { dateRangeQueryArg } from "@/lib/portal/periodFilter";

// Imported after the DOM globals exist: React decides then how it hears typing.
let createRoot;
let DashboardPeriodControls;
let getDashboardPeriodPresetId;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "https://citiusholidays.com/portal",
});

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.KeyboardEvent = dom.window.KeyboardEvent;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent;
  globalThis.MutationObserver = dom.window.MutationObserver;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (frame) => clearTimeout(frame);
  const noop = () => undefined;
  const matchMedia = (query) => ({
    addEventListener: noop,
    addListener: noop,
    dispatchEvent: () => false,
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: noop,
    removeListener: noop,
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
  ({ createRoot } = await import("react-dom/client"));
  ({ DashboardPeriodControls } = await import("./DashboardPeriodControls"));
  ({ getDashboardPeriodPresetId } = await import("./periodPresets"));
});

afterAll(() => dom.window.close());
afterEach(() => {
  setSystemTime();
});

function Harness({ initialRange }) {
  const [dateRange, setDateRange] = useState(initialRange);
  return <DashboardPeriodControls dateRange={dateRange} setDateRange={setDateRange} />;
}

async function mountPeriodControls(initialRange) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Harness initialRange={initialRange} />));
  return { container, root };
}

describe("Mounted dashboard period disclosure", () => {
  test("Summarizes a custom range and restores trigger focus after Escape", async () => {
    const { container, root } = await mountPeriodControls({
      from: "2026-08-02",
      to: "2026-08-11",
    });
    const trigger = container.querySelector('button[aria-label="Period: 02/08/2026 – 11/08/2026"]');
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("[data-dashboard-period-desktop]")).not.toBeNull();

    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const popup = document.querySelector('[aria-label="dashboard period filters"]');
    expect(popup).not.toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(popup.textContent).toContain("From");
    expect(popup.textContent).toContain("To");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.querySelector('[aria-label="dashboard period filters"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps invalid custom ranges visible and unapplied", async () => {
    const { container, root } = await mountPeriodControls({
      from: "2026-08-12",
      to: "2026-08-01",
    });
    const trigger = container.querySelector(
      'button[aria-label="Period: 12/08/2026 – 01/08/2026, check dates"]'
    );
    expect(trigger).not.toBeNull();
    await act(async () => trigger.click());
    expect(
      document.querySelector('[aria-label="dashboard period filters"] [role="alert"]')
    ).not.toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  test("Updates the compact summary when a preset is selected", async () => {
    const { container, root } = await mountPeriodControls({ from: null, to: null });
    const trigger = container.querySelector('button[aria-label="Period: All time"]');
    await act(async () => trigger.click());
    const popup = document.querySelector('[aria-label="dashboard period filters"]');
    const thirtyDays = [...popup.querySelectorAll("button")].find(
      (button) => button.textContent.trim() === "30d"
    );
    await act(async () => thirtyDays.click());
    expect(container.querySelector('button[aria-label="Period: 30d"]')).not.toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });
});

const INVERTED = { from: "2026-08-12", to: "2026-08-01" };
const NO_DATES = { from: null, to: null };
const dateBoxes = (part) => part.querySelectorAll('input[type="text"]').length;
const partButton = (part, label) =>
  [...part.querySelectorAll("button")].find(({ textContent }) => textContent.trim() === label);

/** The controls as a wide window shows them, and as the phone's period window does. */
const PLACES = {
  "in the phone's window": async (container) => {
    await act(async () => container.querySelector('button[aria-label^="Period: "]').click());
    return document.querySelector('[aria-label="dashboard period filters"]');
  },
  "on a wide window": (container) => container.querySelector("[data-dashboard-period-desktop]"),
};

describe("The two dates", () => {
  // On the last day of a 31-day month, This month and 30d are the same dates, so use another day.
  beforeEach(() => {
    setSystemTime(new Date("2026-08-12T12:00:00+05:30"));
  });

  for (const [place, open] of Object.entries(PLACES)) {
    test(`Come with Custom and go with a preset ${place}`, async () => {
      const { container, root } = await mountPeriodControls(NO_DATES);
      const part = await open(container);
      const custom = partButton(part, "Custom");
      expect(dateBoxes(part)).toBe(0);
      expect(custom.getAttribute("aria-expanded")).toBe("false");
      await act(async () => custom.click());
      expect(dateBoxes(part)).toBe(2);
      expect(custom.getAttribute("aria-expanded")).toBe("true");
      expect(custom.getAttribute("aria-pressed")).toBe("true");
      expect(partButton(part, "All time").getAttribute("aria-pressed")).toBe("false");
      await act(async () => partButton(part, "This month").click());
      expect(dateBoxes(part)).toBe(0);
      expect(partButton(part, "This month").getAttribute("aria-pressed")).toBe("true");
      await act(async () => root.unmount());
      container.remove();
    });

    test(`Stay while the last date is taken out of its box ${place}`, async () => {
      const { container, root } = await mountPeriodControls({ from: "2026-08-02", to: null });
      const part = await open(container);
      const from = part.querySelector('input[type="text"]');
      const setValue = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        "value"
      ).set;
      act(() => {
        setValue.call(from, "");
        from.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () =>
        from.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }))
      );
      expect(Boolean(partButton(part, "Clear dates"))).toBe(false);
      expect(dateBoxes(part)).toBe(2);
      await act(async () => root.unmount());
      container.remove();
    });

    test(`Are there from the start when the page opens with dates ${place}`, async () => {
      const { container, root } = await mountPeriodControls(INVERTED);
      const part = await open(container);
      expect(dateBoxes(part)).toBe(2);
      expect(partButton(part, "Custom").getAttribute("aria-pressed")).toBe("true");
      expect(part.querySelector('[role="alert"]').textContent).toBe(
        "From must be on or before To."
      );
      // Without dates the figures are for all time, so the switch says that and takes the focus.
      partButton(part, "Clear dates").focus();
      await act(async () => partButton(part, "Clear dates").click());
      expect(dateBoxes(part)).toBe(0);
      expect(partButton(part, "All time").getAttribute("aria-pressed")).toBe("true");
      expect(partButton(part, "Custom").getAttribute("aria-pressed")).toBe("false");
      expect(document.activeElement).toBe(partButton(part, "All time"));
      await act(async () => root.unmount());
      container.remove();
    });
  }
});

/** What a preset sets when it is pressed at this moment. */
async function pressPreset(label) {
  let picked;
  const pick = (range) => {
    picked = range;
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <DashboardPeriodControls dateRange={{ from: null, to: null }} setDateRange={pick} />
    )
  );
  const button = [...container.querySelectorAll("button")].find(
    ({ textContent }) => textContent === label
  );
  await act(async () => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await act(async () => root.unmount());
  container.remove();
  return picked;
}

const PRESET_DAYS = [
  ["2026-04-01", "2026-03-02", "2026-04-01"],
  ["2026-04-30", "2026-03-31", "2026-04-01"],
  ["2026-05-31", "2026-05-01", "2026-05-01"],
  ["2027-01-01", "2026-12-02", "2027-01-01"],
  ["2027-03-01", "2027-01-30", "2027-03-01"],
  ["2028-02-29", "2028-01-30", "2028-02-01"],
  ["2028-03-01", "2028-01-31", "2028-03-01"],
];
const PRESET_TIMES = ["00:00:00", "02:00:00", "05:29:59", "05:30:00", "23:59:59"];

describe("Period presets on the day in India", () => {
  for (const [day, monthAgo, monthStart] of PRESET_DAYS) {
    for (const time of PRESET_TIMES) {
      test(`Pressed on ${day} at ${time}, both end on that day`, async () => {
        setSystemTime(new Date(`${day}T${time}+05:30`));
        const month = { from: monthStart, to: day };
        expect(await pressPreset("30d")).toEqual({ from: monthAgo, to: day });
        expect(await pressPreset("This month")).toEqual(month);
        expect(dateRangeQueryArg(month)).toEqual(month);
        // In a month of 31 days both presets mean the same on its last day.
        expect(getDashboardPeriodPresetId(month)).toBe(monthAgo === monthStart ? "30d" : "mtd");
      });
    }
  }
});
