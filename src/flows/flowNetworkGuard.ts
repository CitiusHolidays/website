import { isRuntimeString } from "@/lib/runtimeValues";

/**
 * Browser-side network isolation for Tier 2 flow pages. The bridge loopback origin is the only
 * origin a flow may reach; every other fetch, XHR, WebSocket, EventSource, or sendBeacon is refused.
 */
export type FlowFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface FlowNetworkWindow {
  EventSource?: typeof EventSource;
  fetch: FlowFetch;
  location: Pick<Location, "href" | "origin">;
  navigator: Navigator;
  WebSocket: typeof WebSocket;
  XMLHttpRequest: typeof XMLHttpRequest;
}

function resolveSameOrigin(win: FlowNetworkWindow, raw: string, websocket = false): URL {
  const resolved = new URL(raw, win.location.href);
  if (websocket) {
    let { protocol } = resolved;
    if (protocol === "wss:") {
      protocol = "https:";
    } else if (protocol === "ws:") {
      protocol = "http:";
    }
    if (`${protocol}//${resolved.host}` !== win.location.origin) {
      throw new Error(`A flow may not reach ${resolved.href}`);
    }
    return resolved;
  }
  if (resolved.origin !== win.location.origin) {
    throw new Error(`A flow may not reach ${resolved.href}`);
  }
  return resolved;
}

function rawUrlOf(input: RequestInfo | URL): string {
  if (isRuntimeString(input)) {
    return input;
  }
  return "href" in input ? input.href : input.url;
}

/**
 * Captures the native `window.fetch` for same-origin bridge traffic and installs refusals on all
 * network APIs before React boots. Returns the captured native fetch.
 */
export function installFlowNetworkGuard(win: FlowNetworkWindow): FlowFetch {
  const nativeFetch = win.fetch.bind(win);
  win.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    try {
      resolveSameOrigin(win, rawUrlOf(input));
    } catch (caught) {
      return Promise.reject(caught instanceof Error ? caught : new Error(String(caught)));
    }
    return nativeFetch(input, init);
  };

  const nativeXhrOpen = win.XMLHttpRequest.prototype.open;
  function guardedXhrOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async = true,
    username?: string | null,
    password?: string | null
  ): void {
    resolveSameOrigin(win, String(url));
    nativeXhrOpen.call(this, method, url, async, username, password);
  }
  win.XMLHttpRequest.prototype.open = guardedXhrOpen;

  const NativeWebSocket = win.WebSocket;
  win.WebSocket = class GuardedWebSocket extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      resolveSameOrigin(win, String(url), true);
      super(url, protocols);
    }
  };

  const NativeEventSource = win.EventSource;
  if (NativeEventSource) {
    win.EventSource = class GuardedEventSource extends NativeEventSource {
      constructor(url: string | URL, eventSourceInitDict?: EventSourceInit) {
        resolveSameOrigin(win, String(url));
        super(url, eventSourceInitDict);
      }
    };
  }

  const sendBeacon = win.navigator?.sendBeacon;
  if (sendBeacon) {
    const beacon = sendBeacon.bind(win.navigator);
    win.navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      resolveSameOrigin(win, String(url));
      return beacon(url, data);
    };
  }

  return nativeFetch;
}
