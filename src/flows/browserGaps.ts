import { fromAny } from "@total-typescript/shoehorn";
import { Window as HappyWindow } from "happy-dom";
import { isRuntimeFunction } from "@/lib/runtimeValues";

/** What headless DOM leaves out and the Staff Workspace asks for. There is no layout, so nothing moves. */
const nothing = () => undefined;

class NoObserver {
  disconnect = nothing;
  observe = nothing;
  takeRecords = () => [];
  unobserve = nothing;
}

const DOM_GLOBAL_KEYS = [
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
  "HTMLAnchorElement",
  "HTMLFormElement",
  "HTMLDivElement",
  "HTMLSpanElement",
  "HTMLTableElement",
  "HTMLTableRowElement",
  "SVGElement",
  "Element",
  "Node",
  "Text",
  "Document",
  "DocumentFragment",
  "ShadowRoot",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "FocusEvent",
  "InputEvent",
  "PointerEvent",
  "PopStateEvent",
  "EventTarget",
  "MutationObserver",
  "NodeFilter",
  "DOMParser",
  "Range",
  "Selection",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "CSSStyleDeclaration",
  "DOMException",
] as const;

type TimerId = ReturnType<typeof setTimeout>;
interface UnreffableTimer {
  unref?: () => void;
}
interface ElementScrollMethods {
  getAnimations?: () => never[];
  scrollIntoView?: () => void;
  scrollTo?: () => void;
}

const activeTimers = new Set<TimerId>();
let timersTracked = false;
let rawSetTimeout: typeof setTimeout | null = null;
let rawClearTimeout: typeof clearTimeout | null = null;

function createBrowserGaps() {
  return {
    // A flow never leaves this machine: no mail, no live data.
    fetch: (address: RequestInfo | URL) =>
      Promise.reject(new Error(`A flow may not reach ${String(address)}`)),
    IntersectionObserver: NoObserver,
    matchMedia: (query: string) =>
      Object.assign(new EventTarget(), {
        addListener: nothing,
        // A desktop screen that asks for less motion, so no step waits for an animation.
        matches: query.includes("min-width") || query.includes("reduced-motion: reduce"),
        media: query,
        onchange: null,
        removeListener: nothing,
      }),
    ResizeObserver: NoObserver,
    scrollTo: nothing,
  };
}

function patchElementPrototype(proto: ElementScrollMethods | undefined) {
  if (!proto) {
    return;
  }
  proto.scrollIntoView = nothing;
  proto.scrollTo = nothing;
  proto.getAnimations = () => [];
}

/**
 * Tracks `setTimeout` handles created during a Tier 1 flow so `flushFlowTimers()` can clear
 * dangling UI timers (toasts, midnight refresh, debounce) immediately when a flow finishes.
 */
function installTimerTracking() {
  if (timersTracked) {
    return;
  }
  timersTracked = true;
  rawSetTimeout = globalThis.setTimeout.bind(globalThis);
  rawClearTimeout = globalThis.clearTimeout.bind(globalThis);
  const originalSet = rawSetTimeout;
  const originalClear = rawClearTimeout;

  const trackedSetTimeout = (
    handler: TimerHandler,
    timeout?: number,
    ...args: Parameters<typeof setTimeout> extends [TimerHandler, number?, ...infer Rest]
      ? Rest
      : never[]
  ): TimerId => {
    const id = originalSet(() => {
      activeTimers.delete(id);
      if (isRuntimeFunction(handler)) {
        fromAny<(...values: typeof args) => void, typeof handler>(handler)(...args);
      }
    }, timeout);
    // SAFETY: Bun/Node timer handles optionally expose `.unref()` so background UI timers do not stall worker shutdown.
    const unreffable = id as UnreffableTimer;
    unreffable.unref?.();
    activeTimers.add(id);
    return id;
  };

  const trackedClearTimeout = (id?: TimerId) => {
    if (id !== undefined) {
      activeTimers.delete(id);
      originalClear(id);
    }
  };

  Object.assign(globalThis, {
    clearTimeout: trackedClearTimeout,
    setTimeout: trackedSetTimeout,
  });
}

/** Cancels any pending UI `setTimeout` handles left behind by closed in-memory pages. */
export function flushFlowTimers() {
  if (!rawClearTimeout) {
    return;
  }
  for (const id of activeTimers) {
    rawClearTimeout(id);
  }
  activeTimers.clear();
}

let happyDomInstalled = false;

/** Installs a single persistent `happy-dom` window into `globalThis` for Tier 1 Bun workers. */
export function installHappyDom(url = "https://citius.test/portal") {
  if (happyDomInstalled) {
    return;
  }
  happyDomInstalled = true;
  const hw = new HappyWindow({ height: 800, url, width: 1280 });

  Object.assign(globalThis, {
    document: hw.document,
    history: hw.history,
    location: hw.location,
    navigator: hw.navigator,
    self: hw,
    window: hw,
  });

  for (const key of DOM_GLOBAL_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(hw, key);
    if (descriptor && descriptor.value !== undefined) {
      try {
        Object.defineProperty(globalThis, key, {
          configurable: true,
          value: descriptor.value,
          writable: true,
        });
      } catch {
        // Ignore non-configurable built-ins such as DOMException when already present.
      }
    }
  }

  const gaps = createBrowserGaps();
  Object.assign(globalThis, gaps);
  Object.assign(hw, gaps);
  patchElementPrototype(
    fromAny<ElementScrollMethods, typeof hw.Element.prototype>(hw.Element.prototype)
  );
  installTimerTracking();
}

/** Installs browser gap shims when already running inside a DOM environment (e.g. Vitest). */
function installBrowserGaps() {
  const gaps = createBrowserGaps();
  Object.assign(globalThis, gaps);
  if (globalThis.window) {
    Object.assign(globalThis.window, gaps);
  }
  if (globalThis.Element) {
    patchElementPrototype(
      fromAny<ElementScrollMethods, typeof Element.prototype>(globalThis.Element.prototype)
    );
  }
}

// When loaded directly as a Vitest `setupFiles` entry, patch the active DOM environment right away.
if (globalThis.document && !happyDomInstalled) {
  installBrowserGaps();
}
