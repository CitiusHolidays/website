import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  PathParamsContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import {
  Activity,
  type ComponentType,
  createContext,
  createElement,
  type ReactNode,
  startTransition,
  use,
  useInsertionEffect,
  useMemo,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import { isRuntimeString } from "@/lib/runtimeValues";
import type { Anything } from "./anything";
import { matchRoute, type RouteMatch, routesIn } from "./routes";
import type { FlowTab } from "./tab";

const CLIENT_MODULE = /^\s*["']use client["']/;
const IN_PORTAL = /^\/portal(?:\/|$)/;

export interface MountedApp {
  close: () => void;
}

/** The pages of the Staff Workspace, from the same folders the app is built from. */
const PORTAL = resolve(import.meta.dirname, "../../app/portal");
const pages = routesIn(PORTAL, "/portal", /^page\.[jt]sx?$/);
/** An area's own frame, such as the one of Operations. The frame of the whole workspace is `mountApp`. */
const layouts = routesIn(PORTAL, "/portal", /^layout\.[jt]sx?$/).filter(
  ({ parts }) => parts.length > 1
);
/** Next.js keeps this many pages a person has left, hidden with everything they typed. */
const KEPT_PAGES = 3;

interface Shown {
  /** The frames around this page, outermost first: the folder of each, and what it draws. */
  frames: Array<{ folder: string; node: ReactNode }>;
  how: "push" | "replace" | null;
  node: ReactNode;
  params: RouteMatch["params"];
  url: string;
}

const clientFiles = new Map<string, boolean>();
function isClientFile(file: string) {
  let isClient = clientFiles.get(file);
  if (isClient === undefined) {
    isClient = CLIENT_MODULE.test(readFileSync(file, "utf8"));
    clientFiles.set(file, isClient);
  }
  return isClient;
}

const digestOf = (caught: Anything) => {
  const digest = caught instanceof Error && "digest" in caught ? caught.digest : "";
  return isRuntimeString(digest) ? digest : "";
};

type Page = ComponentType<{ params: Promise<object>; searchParams: Promise<object> }>;

/** Runs a page's server part and returns what it draws, where it sends the person, or "not found". */
async function openRoute(
  url: URL
): Promise<{ node: ReactNode; params: RouteMatch["params"] } | string> {
  const match = matchRoute(pages, url.pathname);
  if (!match) {
    throw new Error(`${url.pathname} is no page of the Staff Workspace`);
  }
  // SAFETY: Next.js asks every page file for a component as its default export.
  const { default: Page } = (await import(match.route.file)) as { default: Page };
  const props = {
    params: Promise.resolve(match.params),
    searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
  };
  if (isClientFile(match.route.file)) {
    return { node: createElement(Page, props), params: match.params };
  }
  try {
    const draw = fromAny<(given: typeof props) => Promise<ReactNode> | ReactNode, Page>(Page);
    return { node: await draw(props), params: match.params };
  } catch (caught) {
    const digest = digestOf(fromAny<Anything, unknown>(caught));
    if (digest.startsWith("NEXT_REDIRECT")) {
      return digest.split(";").slice(2, -2).join(";");
    }
    if (digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) {
      const { default: NotFound } = await import("../../app/portal/not-found.js");
      return { node: createElement(NotFound), params: match.params };
    }
    throw caught;
  }
}

type Layout = ComponentType<{ children: ReactNode; params: Promise<object> }>;

/** The frames around a page. Next.js keeps each one while a person moves about inside it. */
function framesOf(url: URL, params: RouteMatch["params"]) {
  const words = url.pathname.split("/").filter(Boolean);
  const around = layouts
    .filter(({ parts }) =>
      parts.every((part, index) => part.startsWith("[") || part === words[index])
    )
    .sort((one, other) => one.parts.length - other.parts.length);
  return Promise.all(
    around.map(async ({ file, parts }, index) => {
      // SAFETY: Next.js asks every layout file for a component as its default export.
      const { default: Frame } = (await import(file)) as { default: Layout };
      const props = {
        children: <Pages key="pages" level={index + 1} />,
        params: Promise.resolve(params),
      };
      const draw = fromAny<(given: typeof props) => Promise<ReactNode> | ReactNode, Layout>(Frame);
      return {
        folder: `/${words.slice(0, parts.length).join("/")}`,
        node: isClientFile(file) ? createElement(Frame, props) : await draw(props),
      };
    })
  );
}

async function settleRoute(address: string): Promise<Omit<Shown, "how">> {
  let url = new URL(address);
  for (let redirects = 0; redirects < 5; redirects += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each redirect names the next address.
    const opened = await openRoute(url);
    if (!isRuntimeString(opened)) {
      return { ...opened, frames: await framesOf(url, opened.params), url: url.href };
    }
    url = new URL(opened, url);
  }
  throw new Error(`${address} redirects without end`);
}

/** How to change what a tab shows, and which of its page changes was asked for last. */
interface Opened {
  latest: number;
  show: ((next: (now: Shown) => Shown) => void) | null;
}
const openedIn = new WeakMap<FlowTab, Opened>();
let front: () => FlowTab | null = () => null;
export const showFront = (tab: () => FlowTab | null) => {
  front = tab;
};

export const frontTab = () => {
  const tab = front();
  if (!tab) {
    throw new Error("No page is open");
  }
  return tab;
};

/** The page changed its own address: the hooks that read it must hear. */
export function followAddress() {
  const tab = frontTab();
  const url = tab.url();
  const { pathname } = new URL(url);
  openedIn
    .get(tab)
    ?.show?.((now) => (new URL(now.url).pathname === pathname ? { ...now, how: null, url } : now));
}

export interface LinkInstance {
  setOptimisticLinkStatus: (status: { pending: boolean }) => void;
}

/** Opens another page as Next.js does: the page on screen stays until the next one is ready. */
export function followRoute(
  href: string,
  how: "push" | "replace" | null,
  link: LinkInstance | null = null
) {
  const tab = frontTab();
  const url = new URL(href, tab.url());
  const opened = openedIn.get(tab);
  if (!opened) {
    return;
  }
  opened.latest += 1;
  const mine = opened.latest;
  if (url.origin !== new URL(tab.url()).origin || !IN_PORTAL.test(url.pathname)) {
    tab.openAddress(url);
    return;
  }
  startTransition(async () => {
    // Shown for as long as this transition lasts, and gone by itself after it.
    link?.setOptimisticLinkStatus({ pending: true });
    try {
      await tab.askRoutes(url);
      const next = await settleRoute(url.href);
      if (mine === opened.latest) {
        startTransition(() => opened.show?.(() => ({ ...next, how })));
      }
    } catch (caught) {
      globalThis.reportError(caught);
    }
  });
}

export const router: AppRouterInstance = fromAny({
  back: () => window.history.back(),
  bfcacheId: "flow",
  forward: () => window.history.forward(),
  prefetch: () => undefined,
  push: (href: string) => {
    followRoute(href, "push");
  },
  refresh: () => undefined,
  replace: (href: string) => {
    followRoute(href, "replace");
  },
});

const ShownContext = createContext<Shown | null>(null);

/**
 * The page on screen, and hidden behind it the last few the person left, as Next.js keeps them. In a
 * frame's place stands the frame, which holds the pages of its own folder in the same way.
 */
function Pages({ level = 0 }: { level?: number }) {
  const shown = use(ShownContext);
  const [kept, setKept] = useState<Array<{ node: ReactNode; path: string }>>([]);
  const [folder] = useState(shown?.frames[level - 1]?.folder);
  if (!shown) {
    return null;
  }
  // Left with its whole frame, it stays as it was until the person comes back.
  const isHere = shown.frames[level - 1]?.folder === folder;
  const frame = shown.frames[level];
  const path = isHere ? (frame?.folder ?? new URL(shown.url).pathname) : kept[0]?.path;
  if (path && kept[0]?.path !== path) {
    // A page the person comes back to stays as they left it.
    const same = kept.find((one) => one.path === path);
    const others = kept.filter((one) => one.path !== path);
    setKept([same ?? { node: frame?.node ?? shown.node, path }, ...others].slice(0, KEPT_PAGES));
  }
  return [...kept]
    .sort((one, other) => one.path.localeCompare(other.path))
    .map((one) => (
      <Activity key={one.path} mode={one.path === path ? "visible" : "hidden"}>
        {one.node}
      </Activity>
    ));
}

function Router({
  children,
  initialShown,
  tab,
}: {
  children: ReactNode;
  initialShown: Shown;
  tab: FlowTab;
}) {
  const [shown, setShown] = useState(initialShown);
  const { pathname, search } = new URL(shown.url);
  useInsertionEffect(() => {
    openedIn.set(tab, { latest: 0, show: setShown });
    return () => {
      openedIn.delete(tab);
    };
  }, [tab]);
  useInsertionEffect(() => {
    if (shown.how) {
      if (shown.how === "push" && tab.url() !== shown.url) {
        tab.history.push(null, shown.url);
      } else {
        tab.history.replace(null, shown.url);
      }
    }
  }, [shown, tab]);
  const searchParams = useMemo(() => new URLSearchParams(search), [search]);
  return (
    <AppRouterContext value={router}>
      <PathnameContext value={pathname}>
        <PathParamsContext value={shown.params}>
          <SearchParamsContext value={searchParams}>
            <ShownContext value={shown}>{children}</ShownContext>
          </SearchParamsContext>
        </PathParamsContext>
      </PathnameContext>
    </AppRouterContext>
  );
}

/** Opens the whole workspace at the tab's address, through the same sign-in check the server runs. */
export async function mountApp(tab: FlowTab): Promise<MountedApp> {
  const [{ default: PortalAuthBoundary }, opened] = await Promise.all([
    import("../../app/portal/PortalAuthBoundary.js"),
    settleRoute(tab.url()),
  ]);
  if (opened.url !== tab.url()) {
    tab.history.replace(null, opened.url);
  }
  const workspace = await PortalAuthBoundary({ children: <Pages /> });
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  const onTraverse = () => {
    if (front() === tab) {
      followRoute(tab.url(), null);
    }
  };
  window.addEventListener("popstate", onTraverse);
  root.render(
    <Router initialShown={{ ...opened, how: null }} tab={tab}>
      {workspace}
    </Router>
  );
  return {
    close: () => {
      window.removeEventListener("popstate", onTraverse);
      root.unmount();
      place.remove();
    },
  };
}
