import { ConvexProviderWithAuth } from "convex/react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import PortalShell from "@/components/portal/PortalShell";
import PortalWorkspace from "@/components/portal/PortalWorkspace";
import type { connectFlowBackend } from "./flowBackend";

const DEADLINE_MS = 5000;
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

/** The address bar, for pages that read it and links that change it. */
function Address({ children }: { children: ReactNode }) {
  const url = new URL(useSyncExternalStore(onAddress, readAddress, readAddress));
  const searchParams = useMemo(() => new URLSearchParams(url.search), [url.search]);
  return (
    <AppRouterContext value={router}>
      <PathnameContext value={url.pathname}>
        <SearchParamsContext value={searchParams}>{children}</SearchParamsContext>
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

interface OpenPage {
  access: object;
  address: string;
  backend: ReturnType<typeof connectFlowBackend>;
  view: string;
}

/** Opens one page of the Staff Workspace as one person, in its real shell, and works it by name. */
export async function openPage({ access, address, backend, view }: OpenPage) {
  window.history.replaceState(null, "", address);
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  const tick = () => new Promise((resolve) => setImmediate(resolve));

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

  /** Everything the page asked for has been answered and drawn. */
  async function settled(quiet = 0): Promise<void> {
    await tick();
    if (!backend.idle()) {
      return await settled();
    }
    return quiet < 2 ? await settled(quiet + 1) : undefined;
  }

  async function until<Found>(
    what: string,
    look: () => Found | undefined,
    deadline = performance.now() + DEADLINE_MS
  ): Promise<Found> {
    const found = look();
    if (found !== undefined) {
      return found;
    }
    if (performance.now() > deadline) {
      const causes = backend.failures.map(
        ({ message, name }) => `\nBehind it: ${name}: ${message}`
      );
      const screen = text(inFront()).slice(0, SCREEN_LETTERS);
      throw new Error(`${what} never came.\nOn screen: ${screen}${causes.join("")}`);
    }
    await change();
    return await until(what, look, deadline);
  }

  const dialog = () => [...document.querySelectorAll('[role="dialog"]')].at(-1);
  const inFront = () => dialog() ?? document.body;
  const row = (words: string) =>
    [...document.getElementsByTagName("tr")].find((each) => each.textContent?.includes(words));
  const button = (name: string, inRow?: string) =>
    [...((inRow ? row(inRow) : inFront())?.getElementsByTagName("button") ?? [])].find(
      (each) => !each.disabled && text(each) === name
    );

  root.render(
    <Address>
      <ConvexProviderWithAuth client={backend.client} useAuth={useSignedIn}>
        <PortalShell access={access}>
          <PortalWorkspace view={view} />
        </PortalShell>
      </ConvexProviderWithAuth>
    </Address>
  );
  await settled();

  let steps = 0;
  return {
    close: () => {
      root.unmount();
      place.remove();
      document.body.replaceChildren();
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
    },
    /** The form in front has been saved and has closed. */
    formCloses: () => until("The form closing", () => (dialog() ? undefined : true)),
    press: async (name: string, inRow?: string) => {
      const target = await until(`The button ${name}`, () => button(name, inRow));
      steps += 1;
      // A real press moves focus first, and a dialog waits for it.
      target.focus();
      target.click();
      await settled();
    },
    steps: () => steps,
  };
}
