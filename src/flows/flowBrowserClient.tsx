import { fromAny } from "@total-typescript/shoehorn";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError, convexToJson, type JSONValue, jsonToConvex, type Value } from "convex/values";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathnameContext,
  PathParamsContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import PortalShell from "@/components/portal/PortalShell";
import PortalWorkspace from "@/components/portal/PortalWorkspace";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import type { PortalShellAccess } from "./flowPage";
import { resolvePortalRoute } from "./flowPortalRouting";

export const FLOW_BROWSER_CLIENT_ENTRY = import.meta.filename;

type Args = Record<string, Value>;

interface RpcEnvelope {
  convexErrorData?: JSONValue;
  error?: string;
  ok: boolean;
  value?: JSONValue;
}

interface BootEnvelope {
  access: PortalShellAccess;
  view: string;
}

interface ReadEntry {
  args: Args;
  error?: Error;
  key: string;
  listeners: Set<() => void>;
  name: string;
  value?: Value;
  valueText?: string;
}

interface PaginatedPageResult {
  continueCursor: string;
  isDone: boolean;
  page: Value[];
}

interface FlowWindowGlobals {
  __FLOW_BOOT_ERROR?: string;
  __FLOW_IDLE?: () => boolean;
  __FLOW_MOUNTED?: boolean;
  __FLOW_PAGE_ID?: string;
}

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

const silentLogger = {
  error: nothing,
  log: nothing,
  logVerbose: nothing,
  warn: nothing,
};

function BrowserAddress({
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

function createLoopbackConvexClient(pageId: string): ConvexReactClient {
  const reads = new Map<string, ReadEntry>();
  let busy = 0;

  async function rpc(kind: "action" | "mutation" | "query", name: string, args: Args) {
    busy += 1;
    try {
      const response = await fetch(`/__rpc?pageId=${encodeURIComponent(pageId)}`, {
        body: JSON.stringify({ args: convexToJson(args), kind, name }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      if (!response.ok) {
        throw new Error(`Flow RPC HTTP ${response.status}`);
      }
      // SAFETY: the loopback bridge returns JSON matching `RpcEnvelope`.
      const body = (await response.json()) as RpcEnvelope;
      if (!body.ok) {
        if (body.convexErrorData !== undefined) {
          throw new ConvexError(jsonToConvex(body.convexErrorData));
        }
        throw new Error(body.error ?? "Flow RPC error");
      }
      return body.value === undefined ? undefined : jsonToConvex(body.value);
    } finally {
      busy -= 1;
    }
  }

  async function answerRead(read: ReadEntry) {
    const before = read.error ? read.error.message : read.valueText;
    try {
      const value = await rpc("query", read.name, read.args);
      const valueText = JSON.stringify(convexToJson(value ?? null));
      Object.assign(read, { error: undefined, value, valueText });
    } catch (caught) {
      const error = caught instanceof Error ? caught : new Error(String(caught));
      Object.assign(read, { error, value: undefined, valueText: undefined });
    }
    if (before !== (read.error ? read.error.message : read.valueText)) {
      const listening = Array.from(read.listeners);
      for (const listener of listening) {
        listener();
      }
    }
  }

  async function write(
    kind: "action" | "mutation",
    reference: FunctionReference<"action" | "mutation">,
    args: Args
  ) {
    const result = await rpc(kind, getFunctionName(reference), args);
    await Promise.all(
      [...reads.values()].filter(({ listeners }) => listeners.size > 0).map(answerRead)
    );
    return result;
  }

  function createWatch(reference: FunctionReference<"query">, args: Args = {}) {
    const name = getFunctionName(reference);
    const key = `${name}:${JSON.stringify(convexToJson(args))}`;
    return {
      journal: nothing,
      localQueryResult: () => {
        const read = reads.get(key);
        if (read?.error) {
          throw read.error;
        }
        return read?.value;
      },
      onUpdate: (listener: () => void) => {
        let read = reads.get(key);
        if (!read) {
          read = { args, key, listeners: new Set(), name };
          reads.set(key, read);
          answerRead(read);
        }
        read.listeners.add(listener);
        return () => {
          read.listeners.delete(listener);
          setTimeout(() => read.listeners.size === 0 && reads.delete(key), 0);
        };
      },
    };
  }

  function watchPaginatedQuery(
    reference: FunctionReference<"query">,
    args: Args = {},
    options: { initialNumItems: number } = { initialNumItems: 25 }
  ) {
    const listeners = new Set<() => void>();
    const pages: Value[][] = [];
    let nextCursor: string | null = null;
    let isDone = false;
    let loadingFirst = true;
    let loadingMore = false;
    let unsubscribes: Array<() => void> = [];
    let pageCounter = 0;

    const notify = () => {
      const listening = Array.from(listeners);
      for (const listener of listening) {
        listener();
      }
    };

    const subscribePage = (cursor: string | null, numItems: number, pageIndex: number) => {
      pageCounter += 1;
      const watch = createWatch(reference, {
        ...args,
        paginationOpts: { cursor, id: pageCounter, numItems },
      });
      const sync = () => {
        const result = watch.localQueryResult();
        if (!(result && isRuntimeObject(result) && !Array.isArray(result))) {
          return;
        }
        const paginated = fromAny<PaginatedPageResult, typeof result>(result);
        pages[pageIndex] = Array.isArray(paginated.page) ? paginated.page : [];
        if (pageIndex === pages.length - 1) {
          isDone = Boolean(paginated.isDone);
          nextCursor = isRuntimeString(paginated.continueCursor) ? paginated.continueCursor : null;
        }
        loadingFirst = false;
        loadingMore = false;
        notify();
      };
      unsubscribes.push(watch.onUpdate(sync));
      sync();
    };

    const loadMore = (numItems: number) => {
      if (isDone || loadingFirst || loadingMore || !nextCursor) {
        return;
      }
      loadingMore = true;
      notify();
      subscribePage(nextCursor, numItems, pages.length);
    };

    return {
      localQueryResult: () => {
        const results = pages.flat();
        let status: "CanLoadMore" | "Exhausted" | "LoadingFirstPage" | "LoadingMore" = "Exhausted";
        if (loadingFirst) {
          status = "LoadingFirstPage";
        } else if (loadingMore) {
          status = "LoadingMore";
        } else if (!isDone) {
          status = "CanLoadMore";
        }
        return { loadMore, results, status };
      },
      onUpdate: (listener: () => void) => {
        const first = listeners.size === 0;
        listeners.add(listener);
        if (first && unsubscribes.length === 0) {
          subscribePage(null, options.initialNumItems, 0);
        }
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0) {
            for (const unsub of unsubscribes) {
              unsub();
            }
            unsubscribes = [];
          }
        };
      },
    };
  }

  const globals = fromAny<FlowWindowGlobals, Window>(window);
  globals.__FLOW_IDLE = () => busy === 0;

  const client = {
    action: (reference: FunctionReference<"action">, args: Args = {}) =>
      write("action", reference, args),
    clearAuth: nothing,
    connectionState: () => ({ hasInflightRequests: busy > 0, isWebSocketConnected: true }),
    logger: silentLogger,
    mutation: (reference: FunctionReference<"mutation">, args: Args = {}) =>
      write("mutation", reference, args),
    prewarmQuery: nothing,
    query: (reference: FunctionReference<"query">, args: Args = {}) =>
      rpc("query", getFunctionName(reference), args),
    setAuth: (_token: () => Promise<string>, onChange: (signed: boolean) => void) => onChange(true),
    subscribeToConnectionState: () => nothing,
    watchPaginatedQuery,
    watchQuery: createWatch,
  };
  return fromAny<ConvexReactClient, typeof client>(client);
}

async function bootFlowBrowserClient(rootElement: HTMLElement) {
  const globals = fromAny<FlowWindowGlobals, Window>(window);
  try {
    const pageId = globals.__FLOW_PAGE_ID ?? "default";
    const response = await fetch(`/__boot?pageId=${encodeURIComponent(pageId)}`);
    if (!response.ok) {
      throw new Error(`Flow boot HTTP ${response.status}`);
    }
    // SAFETY: the loopback bridge returns JSON matching `BootEnvelope`.
    const { access, view } = (await response.json()) as BootEnvelope;
    const client = createLoopbackConvexClient(pageId);
    createRoot(rootElement).render(
      <BrowserAddress initialView={view}>
        {(activeView) => (
          <ConvexProviderWithAuth client={client} useAuth={useSignedIn}>
            <PortalShell access={access}>
              <PortalWorkspace view={activeView} />
            </PortalShell>
          </ConvexProviderWithAuth>
        )}
      </BrowserAddress>
    );
    globals.__FLOW_MOUNTED = true;
  } catch (caught) {
    const message = caught instanceof Error ? (caught.stack ?? caught.message) : String(caught);
    globals.__FLOW_BOOT_ERROR = message;
    document.body.textContent = `BOOT_ERROR: ${message}`;
  }
}

const mountPoint = globalThis.document?.getElementById("flow-browser-root");
if (mountPoint) {
  bootFlowBrowserClient(mountPoint);
}
