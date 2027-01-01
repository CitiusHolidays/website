import { ConvexProviderWithAuth } from "convex/react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  PathParamsContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { type ComponentProps, type ReactNode, useMemo, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import PortalShell from "@/components/portal/PortalShell";
import PortalWorkspace from "@/components/portal/PortalWorkspace";
import type { connectFlowBackend } from "./flowBackend";
import { resolvePortalRoute } from "./flowPortalRouting";
import { type FlowFrame, getFlowRuntime, hashFlowContent } from "./flowRuntime";

const DEADLINE_MS = 5000;
/** A process that uses less of a moment than this is waiting. One that is starved uses all it gets. */
const STANDSTILL = 0.02;

/** The time and the work that `settled` goes by. A test hands in its own, which no slow machine can move. */
export interface FlowClock {
  /** Milliseconds that have passed. */
  now: () => number;
  /** Calls `done` after so many milliseconds, unless the function it gives back is called first. */
  wait: (ms: number, done: () => void) => () => void;
  /** Milliseconds this process has worked. */
  worked: () => number;
}

const MACHINE_CLOCK: FlowClock = {
  now: () => performance.now(),
  wait: (ms, done) => {
    const timer = setTimeout(done, ms);
    return () => clearTimeout(timer);
  },
  worked: () => {
    const { system, user } = process.cpuUsage();
    return (system + user) / 1000;
  },
};
const SCREEN_LETTERS = 600;
const signedIn = {
  fetchAccessToken: async () => "flow",
  isAuthenticated: true,
  isLoading: false,
};
const useSignedIn = () => signedIn;

const readAddress = () => window.location.href;
function onAddress(changed: () => void) {
  window.addEventListener("popstate", changed);
  return () => window.removeEventListener("popstate", changed);
}
const go = (how: "pushState" | "replaceState") => (to: string) => {
  window.history[how](null, "", to);
  window.dispatchEvent(new PopStateEvent("popstate"));
};
const nothing = () => undefined;
const router = {
  back: () => window.history.back(),
  bfcacheId: "flow",
  forward: () => window.history.forward(),
  prefetch: nothing,
  push: go("pushState"),
  refresh: nothing,
  replace: go("replaceState"),
};

/** The address bar, for pages that read pathname/params/search and links that navigate between views. */
function Address({
  children,
  initialView,
}: {
  children: (view: string) => ReactNode;
  initialView: string;
}) {
  const url = new URL(useSyncExternalStore(onAddress, readAddress, readAddress));
  const searchParams = useMemo(() => new URLSearchParams(url.search), [url.search]);
  const resolved = useMemo(
    () => resolvePortalRoute(url.pathname, initialView),
    [initialView, url.pathname]
  );
  return (
    <AppRouterContext value={router}>
      <PathnameContext value={url.pathname}>
        <PathParamsContext value={resolved.params}>
          <SearchParamsContext value={searchParams}>{children(resolved.view)}</SearchParamsContext>
        </PathParamsContext>
      </PathnameContext>
    </AppRouterContext>
  );
}

const text = (element: Element) =>
  (element.getAttribute("aria-label") ?? element.textContent ?? "").replace(/\s+/g, " ").trim();

function namedBy(field: HTMLInputElement) {
  const labels = field.labels ?? [];
  return [field.getAttribute("aria-label") ?? "", ...[...labels].map(text)];
}

export type PortalShellAccess = ComponentProps<typeof PortalShell>["access"];

export interface OpenFlowPageOptions {
  access: PortalShellAccess;
  address: string;
  backend: ReturnType<typeof connectFlowBackend>;
  clock?: FlowClock;
  deadlineMs?: number;
  view: string;
}

export interface FlowPage {
  close: () => void;
  fill: (label: string, value: string) => Promise<void>;
  /** The form in front has been saved and has closed. */
  formCloses: () => Promise<true>;
  /** Captures the current screen state frame (and a real PNG screenshot in Tier 2 blood-browser mode). */
  frame: (label?: string) => Promise<FlowFrame>;
  frames: () => readonly FlowFrame[];
  press: (name: string, inRow?: string) => Promise<void>;
  steps: () => number;
}

// Single-page-per-worker root reuse cuts repeated React createRoot setup in warm Tier 1 workers
// while preserving full isolation whenever multiple pages are mounted concurrently.
let sharedPlace: HTMLDivElement | null = null;
let sharedRoot: Root | null = null;
let sharedRootInUse = false;

/** Opens one page of the Staff Workspace as one person, in its real shell, and works it by name. */
export async function openPage({
  access,
  address,
  backend,
  clock = MACHINE_CLOCK,
  deadlineMs = DEADLINE_MS,
  view,
}: OpenFlowPageOptions): Promise<FlowPage> {
  window.history.replaceState(null, "", address);
  const canReuseRoot = getFlowRuntime().reuseRoot && !sharedRootInUse;
  let place: HTMLDivElement;
  let root: Root;
  let usingSharedRoot = false;

  if (canReuseRoot) {
    if (!(sharedPlace && sharedRoot && document.body.contains(sharedPlace))) {
      sharedPlace = document.body.appendChild(document.createElement("div"));
      sharedRoot = createRoot(sharedPlace);
    }
    place = sharedPlace;
    root = sharedRoot;
    sharedRootInUse = true;
    usingSharedRoot = true;
  } else {
    place = document.body.appendChild(document.createElement("div"));
    root = createRoot(place);
  }

  const dialog = () => [...document.querySelectorAll('[role="dialog"]')].at(-1);
  const inFront = () => dialog() ?? place;
  const row = (words: string) =>
    [...place.getElementsByTagName("tr")].find((each) => each.textContent?.includes(words));
  const button = (name: string, inRow?: string) =>
    [...((inRow ? row(inRow) : inFront())?.getElementsByTagName("button") ?? [])].find(
      (each) => !each.disabled && text(each) === name
    );

  const diagnostic = (what: string) => {
    const causes = backend.failures.map(({ message, name }) => `\nBehind it: ${name}: ${message}`);
    const screen = text(inFront()).slice(0, SCREEN_LETTERS);
    return new Error(`${what}.\nOn screen: ${screen}${causes.join("")}`);
  };

  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

  /** The page is drawn again, or a moment passes: a field can fill without a new element. */
  const change = () =>
    new Promise<void>((resolve) => {
      const done = () => {
        watcher.disconnect();
        clearTimeout(timer);
        resolve();
      };
      const watcher = new MutationObserver(done);
      watcher.observe(document.body, { attributes: true, childList: true, subtree: true });
      const timer = setTimeout(done, 20);
    });

  /**
   * Everything the page asked for has been answered and drawn. The limit is for a page that waits for
   * nothing: time in which this process hardly worked counts in full, and otherwise only the work does.
   * A machine that is busy with other things gives it a tenth of a second for each one that passes.
   */
  async function settled(): Promise<void> {
    let left = deadlineMs;
    while (!backend.idle()) {
      if (left <= 0) {
        throw diagnostic("The screen did not settle");
      }
      const from = clock.now();
      const before = clock.worked();
      let stopWaiting: (() => void) | undefined;
      const moment = new Promise<void>((resolve) => {
        stopWaiting = clock.wait(deadlineMs / 5, resolve);
      });
      // biome-ignore lint/performance/noAwaitInLoops: waits for the page's own next step.
      await Promise.race([backend.whenIdle(), moment]);
      stopWaiting?.();
      await tick();
      const worked = clock.worked() - before;
      const passed = clock.now() - from;
      left -= worked < passed * STANDSTILL ? passed : worked;
    }
    await tick();
    if (!backend.idle()) {
      await settled();
    }
  }

  async function until<Found>(
    what: string,
    look: () => Found | undefined,
    deadline = performance.now() + deadlineMs
  ): Promise<Found> {
    const found = look();
    if (found !== undefined) {
      return found;
    }
    if (performance.now() > deadline) {
      throw diagnostic(`${what} never came`);
    }
    const from = performance.now();
    if (backend.idle()) {
      await change();
      return await until(what, look, deadline);
    }
    // While answers are still on their way, `settled` keeps the time.
    await settled();
    return await until(what, look, deadline + performance.now() - from);
  }

  const capturedFrames: FlowFrame[] = [];
  function captureStateFrame(action: string): FlowFrame {
    const activeDialog = dialog();
    const content = (activeDialog ?? place).textContent ?? "";
    const entry: FlowFrame = {
      action,
      dialogOpen: Boolean(activeDialog),
      hash: hashFlowContent(content),
      url: window.location.pathname,
    };
    capturedFrames.push(entry);
    return entry;
  }

  try {
    root.render(
      <Address initialView={view}>
        {(activeView) => (
          <ConvexProviderWithAuth client={backend.client} useAuth={useSignedIn}>
            <PortalShell access={access}>
              <PortalWorkspace view={activeView} />
            </PortalShell>
          </ConvexProviderWithAuth>
        )}
      </Address>
    );
    await settled();
  } catch (caught) {
    if (usingSharedRoot) {
      try {
        flushSync(() => root.render(null));
      } catch {
        // The failed tree may already be gone; unmount and removal below still clear the container.
      } finally {
        sharedRootInUse = false;
      }
      try {
        root.unmount();
      } finally {
        sharedPlace?.remove();
        sharedPlace = null;
        sharedRoot = null;
      }
    } else {
      try {
        root.unmount();
      } finally {
        place.remove();
      }
    }
    throw caught;
  }
  captureStateFrame("open");

  let steps = 0;
  let closed = false;
  return {
    close: () => {
      if (closed) {
        return;
      }
      closed = true;
      if (usingSharedRoot) {
        flushSync(() => root.render(null));
        sharedRootInUse = false;
      } else {
        root.unmount();
        place.remove();
      }
    },
    fill: async (label: string, value: string) => {
      const field = await until(`The field ${label}`, () =>
        [...inFront().querySelectorAll<HTMLInputElement>("input, textarea, select")].find((each) =>
          namedBy(each).some((name) => name.startsWith(label))
        )
      );
      steps += 1;
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
      set?.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      captureStateFrame(`fill:${label}`);
    },
    formCloses: async () => {
      const result = await until("The form closing", () => (dialog() ? undefined : true));
      captureStateFrame("formCloses");
      return result;
    },
    frame: (label = "frame") => Promise.resolve(captureStateFrame(label)),
    frames: () => capturedFrames,
    press: async (name: string, inRow?: string) => {
      const target = await until(`The button ${name}`, () => button(name, inRow));
      steps += 1;
      // A real press moves focus first, and a dialog waits for it.
      target.focus();
      target.click();
      await settled();
      captureStateFrame(inRow ? `press:${name}:${inRow}` : `press:${name}`);
    },
    steps: () => steps,
  };
}
