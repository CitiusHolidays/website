import { resolve } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeFunction, isRuntimeString } from "@/lib/runtimeValues";
import type { Anything } from "./anything";
import { matchRoute, routesIn } from "./routes";
import type { FlowTab } from "./tab";

/** What the page asks the network for. Nothing here leaves the computer. */
export interface FlowRoute {
  abort: () => Promise<void>;
  continue: () => Promise<void>;
  fulfill: (answer: {
    body?: string;
    contentType?: string;
    json?: unknown;
    status?: number;
  }) => Promise<void>;
  request: () => { method: () => string; url: () => string };
}
export type RouteHandler = (route: FlowRoute) => Anything;

type Storage = (blob: Blob) => Promise<string>;
type StoredFile = (id: string) => Promise<Blob | null>;
let storage: { read: StoredFile; store: Storage } | null = null;

/** Where files go that the page sends to the backend's own storage. */
export function connectStorage(next: { read: StoredFile; store: Storage }) {
  storage = next;
}

const API = resolve(import.meta.dirname, "../../app/api");
const apiRoutes = routesIn(API, "/api", /^route\.[jt]s$/);

const isStorageAddress = ({ hostname, pathname }: URL) =>
  hostname.endsWith(".convex.cloud") && pathname.startsWith("/api/storage");

async function answerStorage(url: URL, request: Request) {
  if (request.method === "POST") {
    const type = request.headers.get("content-type") ?? "";
    const blob = new Blob([await request.arrayBuffer()], { type });
    return Response.json({ storageId: await storage?.store(blob) });
  }
  const file = await storage?.read(decodeURIComponent(url.pathname.split("/").slice(3).join("/")));
  return file ? new Response(file) : new Response(null, { status: 404 });
}

interface RouteContext {
  params: Promise<Record<string, string | string[]>>;
}

/** Runs the app's own route handler for this address, signed in as the person whose page asks. */
async function answerApi(url: URL, request: Request) {
  const match = matchRoute(apiRoutes, url.pathname);
  if (!match) {
    return new Response("Not found", { status: 404 });
  }
  const [{ NextRequest }, handlers] = await Promise.all([
    import("next/server"),
    import(match.route.file),
  ]);
  const { [request.method]: handler } = handlers;
  if (!isRuntimeFunction(handler)) {
    return new Response(null, { status: 405 });
  }
  const answer = fromAny<(request: Request, context: RouteContext) => Promise<Response>, unknown>(
    handler
  );
  return await answer(new NextRequest(request), { params: Promise.resolve(match.params) });
}

/** What the spec put in the way of this address. Null when it lets the request go on. */
export async function answerOfSpec(tab: FlowTab, url: URL, request: Request) {
  const route = tab.routes.find(({ matches }) => matches(url.href));
  if (route) {
    let made: Response | "abort" | null = null;
    await route.handler({
      abort: () => {
        made = "abort";
        return Promise.resolve();
      },
      continue: async () => undefined,
      fulfill: ({ body, contentType, json, status = 200 }) => {
        made =
          json === undefined
            ? new Response(body ?? "", {
                headers: { "content-type": contentType ?? "text/plain" },
                status,
              })
            : Response.json(json, { status });
        return Promise.resolve();
      },
      request: () => ({ method: () => request.method, url: () => url.href }),
    });
    // SAFETY: the handler above may have set it, which the type checker does not follow.
    const answer = made as Response | "abort" | null;
    if (answer === "abort") {
      throw new TypeError("Failed to fetch");
    }
    return answer;
  }
  return null;
}

async function chooseAnswer(tab: FlowTab, url: URL, request: Request) {
  const answer = await answerOfSpec(tab, url, request);
  if (answer) {
    return answer;
  }
  if (isStorageAddress(url)) {
    return await answerStorage(url, request);
  }
  if (url.origin === process.env.NEXT_PUBLIC_CONVEX_SITE_URL && tab.person) {
    return await tab.person.fetchSite(`${url.pathname}${url.search}`, {
      body: request.body ? await request.arrayBuffer() : null,
      headers: request.headers,
      method: request.method,
    });
  }
  if (url.origin !== new URL(tab.url()).origin) {
    throw new TypeError(`A flow may not reach ${url.origin}${url.pathname}`);
  }
  if (url.pathname.startsWith("/api/")) {
    return await answerApi(url, request);
  }
  return new Response(null, { status: url.pathname === "/robots.txt" ? 200 : 404 });
}

export async function answerRequest(tab: FlowTab, input: RequestInfo | URL, init?: RequestInit) {
  const asked = isRuntimeString(input) ? { url: input } : input;
  const address = "url" in asked ? asked.url : asked.href;
  const url = new URL(address, tab.url());
  // Bun's own Request: the page's window has no network of its own.
  const { signal: _signal, ...rest } = init ?? {};
  const request = new Request(url.href, fromAny<RequestInit, object>(rest));
  // What a browser adds to every request of a page.
  request.headers.set("referer", tab.url());
  request.headers.set("user-agent", navigator.userAgent);
  if (request.method !== "GET" && request.method !== "HEAD") {
    request.headers.set("origin", new URL(tab.url()).origin);
  }
  tab.requests += 1;
  try {
    const answer = await chooseAnswer(tab, url, request);
    tab.emit("response", {
      status: () => answer.status,
      url: () => url.href,
    });
    if (answer.status >= 400) {
      tab.emit("console", {
        location: () => ({ url: url.href }),
        text: () =>
          `Failed to load resource: the server responded with a status of ${answer.status}`,
        type: () => "error",
      });
    }
    return answer;
  } finally {
    tab.requests -= 1;
  }
}
