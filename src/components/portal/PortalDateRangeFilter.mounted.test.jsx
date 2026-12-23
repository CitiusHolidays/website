import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { getFilterDateRangeError, resolveDateRange } from "@/lib/portal/periodFilter";
import { PortalDateRangeFilter } from "./PortalDateRangeFilter";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});
const ERROR_ID_PATTERN = /-error$/;

function Harness({ initialRange, inlineError = false }) {
  const [dateRange, setDateRange] = useState(initialRange);
  return (
    <PortalDateRangeFilter
      dateRange={dateRange}
      inlineError={inlineError}
      setDateRange={setDateRange}
    />
  );
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
});

afterAll(() => dom.window.close());

describe("Mounted PortalDateRangeFilter", () => {
  test("Does not reserve an empty row for an inactive clear action", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness initialRange={{ from: null, to: null }} />));

    expect(container.textContent).not.toContain("Clear dates");
    expect(container.querySelectorAll(".lucide-calendar")).toHaveLength(2);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Surfaces inverted range errors from shared period contracts without swapping dates", async () => {
    const inverted = { from: "2026-03-31", to: "2026-03-01" };
    expect(getFilterDateRangeError(inverted)).toBe("From must be on or before To.");
    expect(resolveDateRange(inverted)).toBeNull();

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness initialRange={inverted} />));

    expect(container.textContent).toContain("From must be on or before To.");
    const textInputs = container.querySelectorAll('input[type="text"]');
    expect(textInputs).toHaveLength(2);
    expect(container.querySelector('input[type="date"]')).not.toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });

  test("Shows inline inverted range errors when requested by list toolbar", async () => {
    const inverted = { from: "2026-04-10", to: "2026-04-01" };
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => root.render(<Harness initialRange={inverted} inlineError />));

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("From must be on or before To.");
    expect(alert?.id).toMatch(ERROR_ID_PATTERN);
    expect(alert?.className).not.toContain("absolute");
    const toInput = container.querySelector('[aria-label="Filter to date"]');
    expect(toInput?.getAttribute("aria-describedby")).toBe(alert?.id);
    expect(toInput?.getAttribute("aria-invalid")).toBe("true");

    await act(async () => root.unmount());
    container.remove();
  });

  test("Gives both fields the whole row on a phone and a bounded width from sm up", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(<Harness initialRange={{ from: "2026-01-01", to: "2026-01-31" }} />)
    );

    const wrapper = container.firstElementChild;
    expect(wrapper?.className).toContain("min-w-0");
    expect(wrapper?.className).toContain("max-w-full");
    expect(container.querySelector(".grid.grid-cols-1")).not.toBeNull();
    expect(container.querySelector(".overflow-x-auto")).toBeNull();

    for (const textInput of container.querySelectorAll('input[type="text"]')) {
      expect(textInput.className).toContain("sm:!w-[9.5rem]");
      // The shared field already has 8px corners; nothing here may round it differently.
      expect(textInput.className).toContain("rounded-lg");
      expect(textInput.className).not.toContain("rounded-xl");
      expect(textInput.closest("label").className).toContain("grid-cols-[2.5rem_minmax(0,1fr)]");
    }

    const clearButton = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Clear dates")
    );
    expect(clearButton?.className).toContain("justify-self-start");

    await act(async () => root.unmount());
    container.remove();
  });
});
