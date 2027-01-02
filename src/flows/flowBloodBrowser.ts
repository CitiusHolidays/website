import {
  type Dirent,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { basename, dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { fromAny } from "@total-typescript/shoehorn";
import type { JSONValue } from "convex/values";
import { isRuntimeBoolean, isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { turnInput } from "../../config/test/turn";
import type { FlowRpcKind } from "./flowBackend";
import { FLOW_BROWSER_CLIENT_ENTRY } from "./flowBrowserClient";
import type { FlowPage, OpenFlowPageOptions } from "./flowPage";
import { type FlowFrame, getFlowRuntime, hashFlowContent } from "./flowRuntime";

const DEADLINE_MS = 10_000;
const SCREEN_LETTERS = 600;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CDP_WS_PATTERN = /ws:\/\/[^\s]+/;
const FLOW_ROUTE_PATTERN = /^\/__flow\/([^/]+)(\/.*)$/;
const SAFE_FILENAME_CHARS = /[^a-zA-Z0-9._-]+/g;
const URL_SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const OUTPUT_PREFIX_PATTERN = /^(?:\.\/|\/+)/;

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const GLOBALS_CSS_PATH = resolve(PROJECT_ROOT, "src/app/globals.css");
const PUBLIC_DIR = resolve(PROJECT_ROOT, "public");
const TAILWIND_CACHE_DIR = resolve(PROJECT_ROOT, "node_modules/.cache/flow-tailwind");
const TAILWIND_SOURCE_DIRS = [
  resolve(PROJECT_ROOT, "src/app"),
  resolve(PROJECT_ROOT, "src/components"),
  resolve(PROJECT_ROOT, "src/lib"),
];

const FLOW_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "frame-src 'none'",
].join("; ");

const FONT_FALLBACKS = [
  "--font-inter:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif",
  "--font-poppins:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif",
].join(";");

const CONTENT_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".gif", "image/gif"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".mp4", "video/mp4"],
  [".otf", "font/otf"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".ttf", "font/ttf"],
  [".txt", "text/plain; charset=utf-8"],
  [".webm", "video/webm"],
  [".webp", "image/webp"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
]);

function contentTypeForPath(path: string): string {
  return CONTENT_TYPES.get(extname(path).toLowerCase()) ?? "application/octet-stream";
}

function getBunRuntime() {
  const bun = globalThis.Bun;
  if (!bun) {
    throw new Error("Tier 2 blood-browser flows require the Bun runtime.");
  }
  return bun;
}

interface BridgePageSession {
  access: OpenFlowPageOptions["access"];
  backend: OpenFlowPageOptions["backend"];
  view: string;
}

interface BridgeAsset {
  bytes: Uint8Array;
  contentType: string;
}

interface BloodBrowserBridge {
  assets: Map<string, BridgeAsset>;
  bundleCss: string;
  bundleJs: string;
  publicDir: string;
  sessions: Map<string, BridgePageSession>;
}

interface CdpMessage {
  error?: { code?: number; message?: string };
  id?: number;
  method?: string;
  params?: Record<string, JSONValue>;
  result?: Record<string, JSONValue>;
  sessionId?: string;
}

interface CdpEvent {
  method: string;
  params?: Record<string, JSONValue>;
  sessionId?: string;
}

interface EvalValueResult {
  exceptionDetails?: { text?: string };
  result?: { description?: string; value?: JSONValue };
}

interface RpcRequestPayload {
  args: JSONValue;
  kind: FlowRpcKind;
  name: string;
}

interface DomStateSnapshot {
  bootError: string | null;
  dialogOpen: boolean;
  errs: string[];
  idle: boolean;
  mounted: boolean;
  screenText: string;
  url: string;
}

interface PendingCdpCommand {
  method: string;
  reject: (error: Error) => void;
  resolve: (message: CdpMessage) => void;
  timer: ReturnType<typeof setTimeout>;
}

class CdpConnection {
  private readonly eventListeners = new Set<(event: CdpEvent) => void>();
  private nextId = 0;
  private readonly pending = new Map<number, PendingCdpCommand>();
  private readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.onmessage = (messageEvent) => {
      // SAFETY: CDP messages over the WebSocket transport are JSON objects.
      const message = JSON.parse(String(messageEvent.data)) as CdpMessage;
      if (message.id !== undefined) {
        const command = this.pending.get(message.id);
        if (command) {
          this.pending.delete(message.id);
          clearTimeout(command.timer);
          command.resolve(message);
        }
        return;
      }
      if (message.method) {
        const cdpEvent: CdpEvent = {
          method: message.method,
          params: message.params,
          sessionId: message.sessionId,
        };
        for (const listener of Array.from(this.eventListeners)) {
          listener(cdpEvent);
        }
      }
    };
    socket.onclose = () => this.rejectPending(new Error("blood-browser CDP connection closed"));
    socket.onerror = () => this.rejectPending(new Error("blood-browser CDP connection error"));
  }

  static async connect(wsUrl: string): Promise<CdpConnection> {
    const socket = new WebSocket(wsUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.onopen = () => resolveOpen();
      socket.onerror = () => {
        try {
          socket.close();
        } catch {
          // Ignore close errors on a failed handshake.
        }
        rejectOpen(new Error(`Failed to connect to blood-browser CDP at ${wsUrl}`));
      };
      socket.onclose = () => {
        rejectOpen(new Error(`Failed to connect to blood-browser CDP at ${wsUrl} (socket closed)`));
      };
    });
    return new CdpConnection(socket);
  }

  async send(
    method: string,
    params?: Record<string, JSONValue>,
    sessionId?: string
  ): Promise<Record<string, JSONValue>> {
    if (this.socket.readyState !== WebSocket.OPEN) {
      throw new Error(`CDP ${method} failed: connection is closed`);
    }
    this.nextId += 1;
    const id = this.nextId;
    const response = await new Promise<CdpMessage>((resolveMessage, rejectMessage) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectMessage(new Error(`CDP timeout waiting for ${method}`));
      }, DEADLINE_MS);
      if ("unref" in timer) {
        timer.unref();
      }
      this.pending.set(id, {
        method,
        reject: rejectMessage,
        resolve: resolveMessage,
        timer,
      });
      try {
        this.socket.send(JSON.stringify({ id, method, params, sessionId }));
      } catch (caught) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectMessage(caught instanceof Error ? caught : new Error(String(caught)));
      }
    });
    if (response.error) {
      throw new Error(`CDP ${method} failed: ${response.error.message ?? "unknown error"}`);
    }
    return response.result ?? {};
  }

  onEvent(listener: (event: CdpEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  private rejectPending(error: Error) {
    const commands = [...this.pending.values()];
    this.pending.clear();
    for (const command of commands) {
      clearTimeout(command.timer);
      command.reject(new Error(`${error.message} while waiting for ${command.method}`));
    }
  }

  close() {
    this.socket.close();
  }
}

interface BloodBrowserHost extends BloodBrowserBridge {
  cdp: CdpConnection;
  pendingClosures: Set<Promise<void>>;
  port: number;
  proc: ReturnType<typeof globalThis.Bun.spawn>;
  server: Server;
}

let activeHost: BloodBrowserHost | null = null;
let pageCounter = 0;
let tailwindCssMemo: { key: string; css: string } | null = null;

function resolveBloodBrowserBinary(): string {
  const configured = getFlowRuntime().bloodBrowserBin;
  if (configured) {
    if (existsSync(configured)) {
      return configured;
    }
    throw new Error(`Configured blood-browser binary does not exist: ${configured}`);
  }
  const onPath = getBunRuntime().which("blood-browser");
  if (onPath) {
    return onPath;
  }
  const localBin = resolve(PROJECT_ROOT, "node_modules/.bin/blood-browser");
  if (existsSync(localBin)) {
    return localBin;
  }
  throw new Error(
    "blood-browser binary not found. Install it with `bun add -g @context-dot-dev/blood-browser` " +
      "or pass `--blood-browser-bin /path/to/blood-browser` (or set BLOOD_BROWSER_BIN)."
  );
}

function sourceTreeStamp(directories: readonly string[]): string {
  const entries: string[] = [];
  function walk(directory: string) {
    let dirents: Dirent[];
    try {
      dirents = readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of dirents) {
      const full = resolve(directory, dirent.name);
      if (dirent.isDirectory()) {
        walk(full);
      } else if (dirent.isFile()) {
        try {
          const stat = statSync(full);
          entries.push(`${full}:${stat.mtimeMs}:${stat.size}`);
        } catch {
          // A file removed mid-walk does not change the compiled stylesheet.
        }
      }
    }
  }
  for (const directory of directories) {
    walk(directory);
  }
  entries.sort((left, right) => left.localeCompare(right));
  return hashFlowContent(entries.join("\n"));
}

function packageVersion(name: string): string {
  try {
    const raw = readFileSync(resolve(PROJECT_ROOT, "node_modules", name, "package.json"), "utf8");
    // SAFETY: package.json is a JSON object; only the `version` string is read here.
    const parsed = JSON.parse(raw) as { version?: unknown };
    return isRuntimeString(parsed.version) ? parsed.version : "";
  } catch {
    return "";
  }
}

async function compileTailwindCss(): Promise<string> {
  const globalsCss = readFileSync(GLOBALS_CSS_PATH, "utf8");
  const cacheKey = hashFlowContent(
    [
      globalsCss,
      sourceTreeStamp(TAILWIND_SOURCE_DIRS),
      packageVersion("@tailwindcss/postcss"),
      packageVersion("tailwindcss"),
    ].join("\n")
  );
  if (tailwindCssMemo?.key === cacheKey) {
    return tailwindCssMemo.css;
  }
  const cacheFile = resolve(TAILWIND_CACHE_DIR, `${cacheKey}.css`);
  if (existsSync(cacheFile)) {
    const cached = readFileSync(cacheFile, "utf8");
    tailwindCssMemo = { css: cached, key: cacheKey };
    return cached;
  }
  const [postcssModule, tailwindModule] = await Promise.all([
    import("postcss"),
    import("@tailwindcss/postcss"),
  ]);
  const compiled = await postcssModule.default([tailwindModule.default()]).process(globalsCss, {
    from: GLOBALS_CSS_PATH,
  });
  tailwindCssMemo = { css: compiled.css, key: cacheKey };
  try {
    mkdirSync(TAILWIND_CACHE_DIR, { recursive: true });
    writeFileSync(cacheFile, compiled.css);
  } catch {
    // The disk cache is an optimization; the in-process stylesheet is already ready.
  }
  return compiled.css;
}

async function buildClientBundle(): Promise<{
  assets: Map<string, BridgeAsset>;
  css: string;
  js: string;
}> {
  const [buildResult, tailwindCss] = await Promise.all([
    getBunRuntime().build({
      define: {
        "process.env.NEXT_PUBLIC_APP_URL": '"https://citius.test"',
        "process.env.NODE_ENV": '"production"',
      },
      entrypoints: [FLOW_BROWSER_CLIENT_ENTRY],
      jsx: { runtime: "automatic" },
      minify: true,
      target: "browser",
    }),
    compileTailwindCss(),
  ]);
  if (!buildResult.success) {
    const details = buildResult.logs.map((log) => log.message).join("\n");
    throw new Error(`Failed to bundle Tier 2 flow client:\n${details}`);
  }
  const outputs = await Promise.all(
    buildResult.outputs.map(async (output) => {
      const isText = output.path.endsWith(".js") || output.path.endsWith(".css");
      return {
        bytes: isText ? null : new Uint8Array(await output.arrayBuffer()),
        path: output.path,
        text: isText ? await output.text() : "",
      };
    })
  );
  const assets = new Map<string, BridgeAsset>();
  const emittedCss: string[] = [];
  let js = "";
  for (const output of outputs) {
    if (output.path.endsWith(".js")) {
      js ||= output.text;
      continue;
    }
    if (output.path.endsWith(".css")) {
      emittedCss.push(output.text);
      continue;
    }
    if (output.path.endsWith(".map") || !output.bytes) {
      continue;
    }
    const normalized = output.path.replace(OUTPUT_PREFIX_PATTERN, "");
    const fileName = basename(normalized);
    const asset: BridgeAsset = {
      bytes: output.bytes,
      contentType: contentTypeForPath(fileName),
    };
    assets.set(`/${normalized}`, asset);
    assets.set(`/${fileName}`, asset);
  }
  if (!js) {
    throw new Error("Tier 2 flow client bundle produced no JavaScript output.");
  }
  const css = [tailwindCss, ...emittedCss].filter(Boolean).join("\n");
  return { assets, css, js };
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function escapeJsonForScript(value: string): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

function renderFlowHtml(pageId: string, address: string): string {
  return [
    "<!doctype html><html lang='en' data-portal><head><meta charset='utf-8'>",
    "<meta name='viewport' content='width=device-width, initial-scale=1'>",
    `<style>:root{${FONT_FALLBACKS}}</style>`,
    "<link rel='stylesheet' href='/bundle.css'>",
    "</head><body><div id='flow-browser-root'></div><script>",
    'window.process={env:{NODE_ENV:"production",NEXT_PUBLIC_APP_URL:"https://citius.test"}};',
    `window.__FLOW_PAGE_ID=${escapeJsonForScript(pageId)};`,
    `window.history.replaceState(null,"",${escapeJsonForScript(address)});`,
    "window.__FLOW_ERR=[];",
    'window.onerror=function(m,s,l,c){window.__FLOW_ERR.push(String(m)+"@"+l+":"+c);};',
    'window.addEventListener("unhandledrejection",function(e){window.__FLOW_ERR.push("REJ:"+String(e.reason));});',
    "</script><script type='module' src='/bundle.js'></script></body></html>",
  ].join("");
}

function resolvePublicFile(publicDir: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (!decoded.startsWith("/") || decoded.includes("\0")) {
    return null;
  }
  let realBase: string;
  try {
    realBase = realpathSync(publicDir);
  } catch {
    return null;
  }
  const resolved = resolve(publicDir, `.${decoded}`);
  const base = resolve(publicDir);
  if (resolved !== base && !resolved.startsWith(`${base}${sep}`)) {
    return null;
  }
  try {
    if (!statSync(resolved).isFile()) {
      return null;
    }
    const realFile = realpathSync(resolved);
    if (realFile !== realBase && !realFile.startsWith(`${realBase}${sep}`)) {
      return null;
    }
    return resolved;
  } catch {
    return null;
  }
}

function resolveFlowAsset(
  bridge: Pick<BloodBrowserBridge, "assets" | "publicDir">,
  rawUrl: string
): BridgeAsset | null {
  const trimmed = rawUrl.trim();
  if (!trimmed || URL_SCHEME_PATTERN.test(trimmed) || trimmed.startsWith("//")) {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(trimmed, "http://127.0.0.1/").pathname);
  } catch {
    return null;
  }
  const direct = bridge.assets.get(pathname) ?? bridge.assets.get(`/${basename(pathname)}`);
  if (direct) {
    return direct;
  }
  const publicFile = resolvePublicFile(bridge.publicDir, pathname);
  if (!publicFile) {
    return null;
  }
  try {
    return {
      bytes: new Uint8Array(readFileSync(publicFile)),
      contentType: contentTypeForPath(publicFile),
    };
  } catch {
    return null;
  }
}

function respondText(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

function allowsBridgeRequest(rawUrl: string, port: number): boolean {
  if (rawUrl.startsWith("data:") || rawUrl.startsWith("blob:") || rawUrl.startsWith("about:")) {
    return true;
  }
  try {
    return new URL(rawUrl).origin === `http://127.0.0.1:${port}`;
  } catch {
    return false;
  }
}

function isKnownPortalRoute(pathname: string): boolean {
  return pathname === "/portal" || pathname.startsWith("/portal/");
}

function serveAsset(res: ServerResponse, asset: BridgeAsset) {
  res.writeHead(200, { "content-type": asset.contentType });
  res.end(asset.bytes);
}

function serveHtmlPage(res: ServerResponse, pageId: string, address: string) {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(renderFlowHtml(pageId, address));
}

function serveBootRequest(host: BloodBrowserBridge, url: URL, res: ServerResponse) {
  const pageId = url.searchParams.get("pageId") ?? "";
  const session = host.sessions.get(pageId);
  if (!session) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: `Unknown flow page ${pageId}` }));
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ access: session.access, view: session.view }));
}

function serveRpcRequest(
  host: BloodBrowserBridge,
  url: URL,
  req: IncomingMessage,
  res: ServerResponse
) {
  const pageId = url.searchParams.get("pageId") ?? "";
  const session = host.sessions.get(pageId);
  if (!session) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: `Unknown flow page ${pageId}`, ok: false }));
    return;
  }
  readRequestBody(req)
    .then(async (raw) => {
      // SAFETY: the browser client sends JSON matching `RpcRequestPayload`.
      const payload = JSON.parse(raw) as RpcRequestPayload;
      const result = await session.backend.invokeRpc(payload.kind, payload.name, payload.args);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
    })
    .catch((caught) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: caught instanceof Error ? caught.message : String(caught),
          ok: false,
        })
      );
    });
}

function servePublicFile(publicDir: string, pathname: string, res: ServerResponse): boolean {
  const publicFile = resolvePublicFile(publicDir, pathname);
  if (!publicFile) {
    return false;
  }
  try {
    res.writeHead(200, { "content-type": contentTypeForPath(publicFile) });
    res.end(readFileSync(publicFile));
  } catch {
    respondText(res, 404, "Not Found");
  }
  return true;
}

function handleBridgeRequest(host: BloodBrowserBridge, req: IncomingMessage, res: ServerResponse) {
  res.setHeader("content-security-policy", FLOW_CSP);
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/bundle.js") {
    res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
    res.end(host.bundleJs);
    return;
  }
  if (url.pathname === "/bundle.css") {
    res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
    res.end(host.bundleCss);
    return;
  }
  if (url.pathname === "/_next/image") {
    const asset = resolveFlowAsset(host, url.searchParams.get("url") ?? "");
    if (asset) {
      serveAsset(res, asset);
    } else {
      respondText(res, 404, "Not Found");
    }
    return;
  }
  if (url.pathname === "/__boot") {
    serveBootRequest(host, url, res);
    return;
  }
  if (url.pathname === "/__rpc" && req.method === "POST") {
    serveRpcRequest(host, url, req, res);
    return;
  }
  const emittedAsset = host.assets.get(url.pathname);
  if (emittedAsset) {
    serveAsset(res, emittedAsset);
    return;
  }
  if (servePublicFile(host.publicDir, url.pathname, res)) {
    return;
  }
  const flowMatch = url.pathname.match(FLOW_ROUTE_PATTERN);
  if (flowMatch) {
    const [, pageId, flowPath] = flowMatch;
    serveHtmlPage(res, pageId, `${flowPath || "/"}${url.search}`);
    return;
  }
  if (isKnownPortalRoute(url.pathname)) {
    const activePages = [...host.sessions.keys()];
    serveHtmlPage(res, activePages.at(-1) ?? "default", `${url.pathname}${url.search}`);
    return;
  }
  respondText(res, 404, "Not Found");
}

async function readWsUrlFromStderr(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadline: number,
  decoder = new TextDecoder(),
  accumulated = ""
): Promise<{ stderrText: string; wsUrl: string | null }> {
  if (performance.now() >= deadline) {
    return { stderrText: accumulated, wsUrl: null };
  }
  const chunk = await Promise.race([
    reader.read(),
    new Promise<{ done: true; value: undefined }>((resolveTimeout) => {
      const timer = setTimeout(() => resolveTimeout({ done: true, value: undefined }), 5000);
      if ("unref" in timer) {
        timer.unref();
      }
    }),
  ]);
  const nextText = chunk.value ? accumulated + decoder.decode(chunk.value) : accumulated;
  const match = nextText.match(CDP_WS_PATTERN);
  if (match?.[0]) {
    await reader.cancel().catch(() => undefined);
    return { stderrText: nextText, wsUrl: match[0] };
  }
  if (chunk.done) {
    return { stderrText: nextText, wsUrl: null };
  }
  return await readWsUrlFromStderr(reader, deadline, decoder, nextText);
}

async function startBloodBrowserProcess(binary: string) {
  const proc = getBunRuntime().spawn(
    [binary, "serve", "--cdp", "--port=0", "--allow-private-networks", "--window-size=1280,800"],
    { stderr: "pipe", stdin: turnInput(), stdout: "ignore" }
  );
  const { stderrText, wsUrl } = await readWsUrlFromStderr(
    proc.stderr.getReader(),
    performance.now() + DEADLINE_MS
  );
  if (wsUrl) {
    return { proc, wsUrl };
  }
  proc.kill();
  await proc.exited;
  throw new Error(`blood-browser CDP server did not announce a WebSocket URL.\n${stderrText}`);
}

interface StartedHostResources {
  bundle: Awaited<ReturnType<typeof buildClientBundle>>;
  proc: ReturnType<typeof globalThis.Bun.spawn>;
  wsUrl: string;
}

async function startHostResources(
  binary: string,
  buildBundle: () => Promise<StartedHostResources["bundle"]>
): Promise<StartedHostResources> {
  const [bundleOutcome, browserOutcome] = await Promise.allSettled([
    buildBundle(),
    startBloodBrowserProcess(binary),
  ]);
  if (browserOutcome.status === "fulfilled") {
    const { proc, wsUrl } = browserOutcome.value;
    if (bundleOutcome.status === "fulfilled") {
      return { bundle: bundleOutcome.value, proc, wsUrl };
    }
    proc.kill();
    await proc.exited.catch(() => undefined);
    throw bundleOutcome.reason instanceof Error
      ? bundleOutcome.reason
      : new Error(String(bundleOutcome.reason));
  }
  if (bundleOutcome.status === "rejected") {
    throw bundleOutcome.reason instanceof Error
      ? bundleOutcome.reason
      : new Error(String(bundleOutcome.reason));
  }
  throw browserOutcome.reason instanceof Error
    ? browserOutcome.reason
    : new Error(String(browserOutcome.reason));
}

async function listenOnLoopback(server: Server): Promise<number> {
  await new Promise<void>((resolveListen, rejectListen) => {
    const onError = (error: Error) => rejectListen(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolveListen();
    });
  });
  const address = server.address();
  const port = address && isRuntimeObject(address) ? address.port : 0;
  if (port <= 0) {
    throw new Error("Failed to bind ephemeral loopback port for Tier 2 blood-browser bridge.");
  }
  return port;
}

async function cleanupFailedBloodBrowserHost(
  cdp: CdpConnection | null,
  server: Server | null,
  proc: ReturnType<typeof globalThis.Bun.spawn> | null
) {
  if (cdp) {
    try {
      cdp.close();
    } catch {
      // Ignore close errors during failed startup cleanup.
    }
  }
  if (server) {
    server.closeAllConnections?.();
    try {
      server.close();
    } catch {
      // Server may not have started listening.
    }
  }
  if (proc) {
    try {
      proc.kill();
    } catch {
      // Ignore already-exited daemon.
    }
    try {
      await proc.exited;
    } catch {
      // Ignore exit wait errors during cleanup.
    }
  }
}

/** Exposed for failure-cleanup regression tests, which may inject a lightweight bundle. */
export async function ensureBloodBrowserHost(
  buildBundle: () => Promise<StartedHostResources["bundle"]> = buildClientBundle
): Promise<BloodBrowserHost> {
  if (activeHost) {
    return activeHost;
  }
  const binary = resolveBloodBrowserBinary();
  let proc: ReturnType<typeof globalThis.Bun.spawn> | null = null;
  let server: Server | null = null;
  let cdp: CdpConnection | null = null;
  try {
    const { bundle, proc: startedProc, wsUrl } = await startHostResources(binary, buildBundle);
    proc = startedProc;
    const sessions = new Map<string, BridgePageSession>();
    const bridge: BloodBrowserBridge = {
      assets: bundle.assets,
      bundleCss: bundle.css,
      bundleJs: bundle.js,
      publicDir: PUBLIC_DIR,
      sessions,
    };
    server = createServer((req, res) => handleBridgeRequest(bridge, req, res));
    const port = await listenOnLoopback(server);
    cdp = await CdpConnection.connect(wsUrl);
    const host: BloodBrowserHost = {
      assets: bundle.assets,
      bundleCss: bundle.css,
      bundleJs: bundle.js,
      cdp,
      pendingClosures: new Set(),
      port,
      proc,
      publicDir: PUBLIC_DIR,
      server,
      sessions,
    };
    activeHost = host;
    return host;
  } catch (caught) {
    await cleanupFailedBloodBrowserHost(cdp, server, proc);
    throw caught;
  }
}

/** Shuts down the shared Tier 2 loopback server and blood-browser CDP daemon cleanly. */
export async function closeBloodBrowserHost(): Promise<void> {
  const host = activeHost;
  if (!host) {
    return;
  }
  activeHost = null;
  await Promise.allSettled(host.pendingClosures);
  host.pendingClosures.clear();
  host.sessions.clear();
  try {
    host.cdp.close();
  } catch {
    // Ignore close errors during shutdown.
  }
  try {
    host.proc.kill();
    await host.proc.exited;
  } catch {
    // Ignore already-exited daemon.
  }
  host.server.closeAllConnections?.();
  await new Promise<void>((resolveClose) => {
    host.server.close(() => resolveClose());
  });
}

async function evaluateInSession<Result extends JSONValue>(
  cdp: CdpConnection,
  sessionId: string,
  expression: string
): Promise<Result> {
  const raw = await cdp.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
  const parsed = fromAny<EvalValueResult, Record<string, JSONValue>>(raw);
  if (parsed.exceptionDetails?.text) {
    throw new Error(`Browser evaluation error: ${parsed.exceptionDetails.text}`);
  }
  // SAFETY: caller specifies the JSON shape returned by the evaluated script.
  return parsed.result?.value as Result;
}

const DOM_SNAPSHOT_EXPRESSION = `(() => {
  const dlgs = [...document.querySelectorAll('[role="dialog"]')];
  const dlg = dlgs.at(-1) || null;
  const front = dlg || document.body;
  const text = (front && (front.innerText || front.textContent) || "").replace(/\\s+/g, " ").trim();
  return {
    bootError: window.__FLOW_BOOT_ERROR || null,
    dialogOpen: Boolean(dlg),
    errs: Array.isArray(window.__FLOW_ERR) ? window.__FLOW_ERR : [],
    idle: typeof window.__FLOW_IDLE === "function" ? Boolean(window.__FLOW_IDLE()) : false,
    mounted: Boolean(window.__FLOW_MOUNTED),
    screenText: text,
    url: window.location.pathname,
  };
})()`;

/**
 * Opens one Staff Workspace page inside real `blood-browser` (real layout, CSS, and PNG screenshots)
 * backed by the in-memory `convex-test` loopback RPC bridge.
 */
export async function openBloodBrowserPage({
  access,
  address,
  backend,
  deadlineMs = DEADLINE_MS,
  view,
}: OpenFlowPageOptions): Promise<FlowPage> {
  const host = await ensureBloodBrowserHost();
  pageCounter += 1;
  const pageId = `p${pageCounter}`;
  host.sessions.set(pageId, { access, backend, view });

  const normalizedAddress = address.startsWith("/") ? address : `/${address}`;
  const startUrl = `http://127.0.0.1:${host.port}/__flow/${pageId}${normalizedAddress}`;
  let targetId = "";
  let stopFetchGuard: (() => void) | null = null;

  try {
    const created = await host.cdp.send("Target.createTarget", { url: startUrl });
    targetId = isRuntimeString(created.targetId) ? created.targetId : "";
    const attached = await host.cdp.send("Target.attachToTarget", { flatten: true, targetId });
    const sessionId = isRuntimeString(attached.sessionId) ? attached.sessionId : "";
    if (!sessionId) {
      throw new Error("blood-browser did not attach a CDP session to the page target.");
    }

    stopFetchGuard = host.cdp.onEvent((event) => {
      if (event.method !== "Fetch.requestPaused") {
        return;
      }
      if (event.sessionId !== undefined && event.sessionId !== sessionId) {
        return;
      }
      const { params } = event;
      const requestId = isRuntimeString(params?.requestId) ? params.requestId : "";
      if (!requestId) {
        return;
      }
      const request = params?.request;
      const requestObject =
        request && isRuntimeObject(request) && !Array.isArray(request) ? request : null;
      const rawUrl = requestObject && isRuntimeString(requestObject.url) ? requestObject.url : "";
      if (allowsBridgeRequest(rawUrl, host.port)) {
        host.cdp.send("Fetch.continueRequest", { requestId }, sessionId).catch(() => undefined);
      } else {
        host.cdp
          .send("Fetch.failRequest", { errorReason: "BlockedByClient", requestId }, sessionId)
          .catch(() => undefined);
      }
    });
    try {
      await host.cdp.send(
        "Fetch.enable",
        { patterns: [{ requestStage: "Request", urlPattern: "*" }] },
        sessionId
      );
    } catch {
      // Older blood-browser builds may not expose Fetch interception; the JS guard and CSP still hold.
    }

    const snapshot = async (): Promise<DomStateSnapshot> => {
      const value = await evaluateInSession<JSONValue>(
        host.cdp,
        sessionId,
        DOM_SNAPSHOT_EXPRESSION
      );
      return fromAny<DomStateSnapshot, JSONValue>(value);
    };

    const diagnostic = async (what: string): Promise<Error> => {
      let screen = "";
      let bootError = "";
      try {
        const snap = await snapshot();
        screen = snap.screenText.slice(0, SCREEN_LETTERS);
        if (snap.bootError) {
          bootError = `\nBoot error: ${snap.bootError}`;
        }
        if (snap.errs.length > 0) {
          bootError += `\nBrowser errors: ${snap.errs.join(" | ")}`;
        }
      } catch {
        screen = "(unavailable)";
      }
      const causes = backend.failures.map(
        ({ message, name }) => `\nBehind it: ${name}: ${message}`
      );
      return new Error(`${what}.\nOn screen: ${screen}${bootError}${causes.join("")}`);
    };

    const pause = (ms: number) => new Promise<void>((resolvePause) => setTimeout(resolvePause, ms));

    async function settled(deadline = performance.now() + deadlineMs, quiet = 0): Promise<void> {
      if (performance.now() >= deadline) {
        throw await diagnostic("The screen did not settle");
      }
      const snap = await snapshot();
      if (snap.bootError) {
        throw await diagnostic("The browser page failed to boot");
      }
      const nextQuiet = snap.mounted && snap.idle && backend.idle() ? quiet + 1 : 0;
      if (nextQuiet >= 2) {
        return;
      }
      await pause(25);
      return await settled(deadline, nextQuiet);
    }

    async function untilTrue(
      what: string,
      expression: string,
      deadline = performance.now() + deadlineMs
    ): Promise<void> {
      const ok = await evaluateInSession<JSONValue>(host.cdp, sessionId, expression);
      if (isRuntimeBoolean(ok) && ok) {
        return;
      }
      if (performance.now() >= deadline) {
        throw await diagnostic(`${what} never came`);
      }
      await pause(25);
      return await untilTrue(what, expression, deadline);
    }

    const capturedFrames: FlowFrame[] = [];
    let frameIndex = 0;

    async function captureBrowserFrame(
      action: string,
      withScreenshot: boolean
    ): Promise<FlowFrame> {
      const snap = await snapshot();
      let screenshotBytes: number | undefined;
      let screenshotPath: string | undefined;
      let hash = hashFlowContent(snap.screenText);

      if (withScreenshot) {
        const shot = await host.cdp.send("Page.captureScreenshot", { format: "png" }, sessionId);
        const b64 = isRuntimeString(shot.data) ? shot.data : "";
        const png = Buffer.from(b64, "base64");
        if (png.length < PNG_MAGIC.length || !png.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
          throw new Error(`Invalid PNG screenshot captured for ${action} (${png.length} bytes).`);
        }
        screenshotBytes = png.length;
        hash = hashFlowContent(png);
        const { screenshotDir } = getFlowRuntime();
        if (screenshotDir) {
          mkdirSync(screenshotDir, { recursive: true });
          frameIndex += 1;
          const safe = `${pageId}-${String(frameIndex).padStart(2, "0")}-${action.replace(SAFE_FILENAME_CHARS, "_")}.png`;
          screenshotPath = resolve(screenshotDir, safe);
          writeFileSync(screenshotPath, png);
        }
      }

      const entry: FlowFrame = {
        action,
        dialogOpen: snap.dialogOpen,
        hash,
        screenshotBytes,
        screenshotPath,
        url: snap.url,
      };
      capturedFrames.push(entry);
      return entry;
    }

    await settled();
    await captureBrowserFrame("open", false);

    let steps = 0;
    let closed = false;
    return {
      close: () => {
        if (closed) {
          return;
        }
        closed = true;
        stopFetchGuard?.();
        stopFetchGuard = null;
        host.sessions.delete(pageId);
        const closing = host.cdp
          .send("Target.closeTarget", { targetId })
          .then(
            () => undefined,
            () => undefined
          )
          .finally(() => {
            host.pendingClosures.delete(closing);
          });
        host.pendingClosures.add(closing);
      },
      fill: async (label: string, value: string) => {
        const expr = `(() => {
          const dlgs = [...document.querySelectorAll('[role="dialog"]')];
          const front = dlgs.at(-1) || document.body;
          const text = (el) => ((el.getAttribute("aria-label") || el.textContent || "").replace(/\\s+/g, " ").trim());
          const field = [...front.querySelectorAll("input, textarea, select")].find((el) => {
            const labels = [...(el.labels || [])].map(text);
            return [el.getAttribute("aria-label") || "", ...labels].some((n) => n.startsWith(${JSON.stringify(label)}));
          });
          if (!field) return false;
          const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set;
          set?.call(field, ${JSON.stringify(value)});
          field.dispatchEvent(new Event("input", { bubbles: true }));
          field.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        })()`;
        await untilTrue(`The field ${label}`, expr);
        steps += 1;
        await captureBrowserFrame(`fill:${label}`, false);
      },
      formCloses: async () => {
        await untilTrue(
          "The form closing",
          `document.querySelectorAll('[role="dialog"]').length === 0`
        );
        await captureBrowserFrame("formCloses", false);
        return true;
      },
      frame: (label = "frame") => captureBrowserFrame(label, true),
      frames: () => capturedFrames,
      press: async (name: string, inRow?: string) => {
        const expr = `(() => {
          const dlgs = [...document.querySelectorAll('[role="dialog"]')];
          const front = dlgs.at(-1) || document.body;
          const text = (el) => ((el.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim());
          const rowFilter = ${inRow === undefined ? "null" : JSON.stringify(inRow)};
          const scope = rowFilter
            ? [...document.getElementsByTagName("tr")].find((tr) => tr.textContent && tr.textContent.includes(rowFilter))
            : front;
          if (!scope) return false;
          const target = [...scope.getElementsByTagName("button")].find((btn) => !btn.disabled && text(btn) === ${JSON.stringify(name)});
          if (!target) return false;
          target.focus();
          target.click();
          return true;
        })()`;
        await untilTrue(`The button ${name}`, expr);
        steps += 1;
        await settled();
        await captureBrowserFrame(inRow ? `press:${name}:${inRow}` : `press:${name}`, false);
      },
      steps: () => steps,
    };
  } catch (caught) {
    stopFetchGuard?.();
    host.sessions.delete(pageId);
    if (targetId) {
      try {
        await host.cdp.send("Target.closeTarget", { targetId });
      } catch {
        // The daemon may already be gone; the session entry is removed regardless.
      }
    }
    throw caught;
  }
}
