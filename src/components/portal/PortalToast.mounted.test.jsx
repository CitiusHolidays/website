// biome-ignore-all lint/performance/noJsxPropsBind: mounted test callbacks stay close to their harness.
// biome-ignore-all lint/suspicious/useAwait: React act callbacks intentionally flush synchronously.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";

let createRoot;
let PortalToastProvider;
let usePortalToast;
let sonnerToast;

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/portal",
});
const REDUCED_MOTION_QUERY = /prefers-reduced-motion:\s*reduce/;
const noop = () => undefined;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.PointerEvent = dom.window.PointerEvent ?? dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  dom.window.requestAnimationFrame = globalThis.requestAnimationFrame;
  dom.window.cancelAnimationFrame = globalThis.cancelAnimationFrame;
  const matchMedia = (query) => ({
    addEventListener: noop,
    addListener: noop,
    dispatchEvent: () => false,
    matches: REDUCED_MOTION_QUERY.test(String(query)),
    media: String(query),
    onchange: null,
    removeEventListener: noop,
    removeListener: noop,
  });
  dom.window.matchMedia = matchMedia;
  globalThis.matchMedia = matchMedia;
  ({ createRoot } = await import("react-dom/client"));
  ({ PortalToastProvider, usePortalToast } = await import("./PortalToast"));
  ({ toast: sonnerToast } = await import("@/components/ui/foundation/toast"));
});

afterEach(async () => {
  for (const toast of sonnerToast.getToasts()) {
    sonnerToast.dismiss(toast.id);
  }
  await settle();
  document.body.replaceChildren();
});

afterAll(() => dom.window.close());

function ToastHarness() {
  const toast = usePortalToast();
  return (
    <div>
      <button onClick={() => toast.info("Information message")} type="button">
        Info
      </button>
      <button onClick={() => toast.success("Saved successfully")} type="button">
        Success
      </button>
      <button onClick={() => toast.error("Save failed")} type="button">
        Error
      </button>
    </div>
  );
}

const observedToastApis = [];

function ToastIdentityHarness({ label }) {
  const toast = usePortalToast();
  observedToastApis.push(toast);
  return <span>{label}</span>;
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mountHarness() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <PortalToastProvider>
        <ToastHarness />
      </PortalToastProvider>
    )
  );
  return { container, root };
}

describe("PortalToast public contract", () => {
  test("keeps one provider API identity across parent rerenders", async () => {
    observedToastApis.length = 0;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <ToastIdentityHarness label="first" />
        </PortalToastProvider>
      )
    );
    await act(async () =>
      root.render(
        <PortalToastProvider>
          <ToastIdentityHarness label="second" />
        </PortalToastProvider>
      )
    );

    expect(observedToastApis).toHaveLength(2);
    expect(observedToastApis[1]).toBe(observedToastApis[0]);

    await act(async () => root.unmount());
    container.remove();
  });

  test("Keeps the provider API while Sonner renders the established tones, durations, and ARIA", async () => {
    const { container, root } = await mountHarness();
    const [info, success, error] = container.querySelectorAll("button");
    await act(async () => {
      info.click();
      success.click();
      error.click();
    });
    await settle();

    const toaster = document.querySelector("[data-sonner-toaster]");
    const liveRegion = toaster.parentElement;
    const toasts = [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')];
    const active = sonnerToast.getToasts().filter((toast) => toast.toasterId === "portal");

    expect(toaster.classList.contains("portal-toast-safe-area")).toBe(true);
    expect(toaster.classList.contains("z-[95]")).toBe(true);
    expect(toaster.style.zIndex).toBe("95");
    expect(toaster.style.getPropertyValue("--offset-right")).toContain("safe-area-inset-right");
    expect(toaster.style.getPropertyValue("--offset-bottom")).toContain("safe-area-inset-bottom");
    expect(toaster.style.getPropertyValue("--mobile-offset-left")).toContain(
      "safe-area-inset-left"
    );
    expect(liveRegion.getAttribute("aria-live")).toBe("polite");
    expect(liveRegion.getAttribute("aria-relevant")).toBe("additions text");
    expect(liveRegion.getAttribute("aria-atomic")).toBe("false");
    expect(liveRegion.getAttribute("aria-label")).toContain("Portal notifications");
    expect(toasts.map((toast) => toast.dataset.type).sort((a, b) => a.localeCompare(b))).toEqual([
      "error",
      "info",
      "success",
    ]);
    expect(toasts.every((toast) => toast.classList.contains("portal-sonner-toast"))).toBe(true);
    expect(toasts.map((toast) => toast.textContent)).toEqual([
      expect.stringContaining("Save failed"),
      expect.stringContaining("Saved successfully"),
      expect.stringContaining("Information message"),
    ]);
    expect(toasts.every((toast) => toast.querySelector('[role="status"]') === null)).toBe(true);
    expect(
      toasts.every(
        (toast) =>
          toast.querySelector('button[aria-label="Dismiss notification"]')?.textContent ===
          "Dismiss"
      )
    ).toBe(true);
    expect(active.map((toast) => [toast.type, toast.duration])).toEqual([
      ["info", 5000],
      ["success", 5000],
      ["error", Number.POSITIVE_INFINITY],
    ]);

    await act(async () => root.unmount());
    container.remove();
  });

  describe("stands clear of what is at the foot of the screen", () => {
    const SCREEN_HEIGHT = 800;
    const TOAST_HEIGHT = 50;
    const { prototype } = dom.window.HTMLElement;
    const measured = Object.getOwnPropertyDescriptor(prototype, "offsetHeight");
    const at = (top, bottom) => ({ bottom, height: bottom - top, left: 0, right: 1000, top });
    const clearance = () =>
      document
        .querySelector("[data-sonner-toaster]")
        .style.getPropertyValue("--portal-toast-clearance");

    beforeAll(() => {
      dom.window.innerHeight = SCREEN_HEIGHT;
      Object.defineProperty(prototype, "offsetHeight", {
        configurable: true,
        get: () => TOAST_HEIGHT,
      });
      prototype.getBoundingClientRect = function getBoundingClientRect() {
        if (this.matches("[data-sonner-toaster]")) {
          return at(SCREEN_HEIGHT - 16, SCREEN_HEIGHT - 16);
        }
        return this.dataset.at ? at(...this.dataset.at.split(" ").map(Number)) : at(0, 0);
      };
    });
    afterAll(() => {
      Object.defineProperty(prototype, "offsetHeight", measured);
      Reflect.deleteProperty(prototype, "getBoundingClientRect");
    });

    async function draw(html) {
      const node = document.createElement("div");
      node.innerHTML = html;
      await act(async () => document.body.append(node));
      await settle();
      return node;
    }
    async function showToast() {
      const view = await mountHarness();
      await act(async () => view.container.querySelector("button").click());
      await settle();
      return view;
    }
    const pageBar = (place) =>
      `<main class="portal-content-panel"><div class="sticky bottom-0" data-at="${place}"><button>Save</button></div></main>`;

    test("above a bar that comes while it shows, and back when the bar has gone", async () => {
      const { root } = await showToast();
      expect(clearance()).toBe("");
      const page = await draw(pageBar("730 792"));
      expect(clearance()).toBe("78px");
      await act(async () => page.remove());
      await settle();
      expect(clearance()).toBe("");
      await act(async () => root.unmount());
    });

    test("in its usual place when the bar is higher up the page", async () => {
      await draw(pageBar("300 362"));
      const { root } = await showToast();
      expect(clearance()).toBe("");
      await act(async () => root.unmount());
    });

    test("above an open window's last row of buttons, whatever the page behind it has", async () => {
      await draw(pageBar("600 792"));
      await draw(
        `<div class="portal-dialog" data-open=""><p class="border-t" data-at="500 780"><button>Row</button></p>
          <div class="border-t" data-at="700 800"><span>Choose a Job Card.</span><button>Cancel</button></div></div>`
      );
      const { root } = await showToast();
      expect(clearance()).toBe("108px");
      await act(async () => root.unmount());
    });
  });

  test("Caps active toasts at five, queues overflow, and reveals it after dismissal", async () => {
    const { container, root } = await mountHarness();
    const [info, success, error] = container.querySelectorAll("button");
    await act(async () => {
      info.click();
      success.click();
      error.click();
      info.click();
      success.click();
      error.click();
    });
    await settle();

    const activeBeforeDismiss = sonnerToast
      .getToasts()
      .filter((toast) => toast.toasterId === "portal");
    const visibleBeforeDismiss = document.querySelectorAll(
      '[data-sonner-toast][data-visible="true"]:not([data-removed="true"])'
    );
    expect(activeBeforeDismiss).toHaveLength(5);
    expect(visibleBeforeDismiss).toHaveLength(5);
    const dismissibleToast = [...visibleBeforeDismiss].find(
      (toast) => toast.dataset.type !== "error"
    );

    const dismiss = dismissibleToast.querySelector('button[aria-label="Dismiss notification"]');
    await act(async () => dismiss.click());
    await settle();

    const activeAfterDismiss = sonnerToast
      .getToasts()
      .filter((toast) => toast.toasterId === "portal");
    expect(activeAfterDismiss).toHaveLength(5);
    expect(activeAfterDismiss.some((toast) => toast.type === "error")).toBe(true);
    expect(dismiss.closest("[data-sonner-toast]").dataset.removed).toBe("true");

    await act(async () => root.unmount());
    container.remove();
  });
});
