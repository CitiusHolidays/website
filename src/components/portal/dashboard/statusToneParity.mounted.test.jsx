import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { StatusBadge } from "@/components/portal/workspace/portalWorkspaceListUi";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Element = dom.window.Element;
  globalThis.Node = dom.window.Node;
  globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
});

afterAll(() => dom.window.close());

describe("Mounted status tone parity", () => {
  test("Readiness badges expose the same semantic tone and non-color meaning", () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    act(() => {
      root.render(<StatusBadge domain="dashboardReadiness" status="Docs pending" />);
    });

    const badges = [...container.querySelectorAll('[data-status-tone="warning"]')];
    expect(badges).toHaveLength(1);
    expect(badges.map((badge) => badge.getAttribute("aria-label"))).toEqual([
      "Documents pending before departure",
    ]);
    expect(badges.every((badge) => badge.getAttribute("role") === "img")).toBe(true);
    expect(
      badges.every(
        (badge) =>
          badge.className.includes("rounded-full") && badge.className.includes("font-medium")
      )
    ).toBe(true);

    act(() => root.unmount());
  });

  test("Unknown imported states stay neutral and remain readable", () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    act(() => {
      root.render(<StatusBadge domain="visa" status="Legacy embassy state" />);
    });

    const badge = container.querySelector('[data-status-tone="neutral"]');
    expect(badge?.textContent).toBe("Legacy embassy state");
    expect(badge?.getAttribute("aria-label")).toBe("Status: Legacy embassy state");

    act(() => root.unmount());
  });
});
