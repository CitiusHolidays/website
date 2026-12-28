import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import type { JSONValue } from "convex/values";
import { isRuntimeBoolean, isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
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

interface CdpResponse {
  error?: { code?: number; message?: string };
  id?: number;
  result?: Record<string, JSONValue>;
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

class CdpConnection {
  private nextId = 0;
  private readonly pending = new Map<number, (message: CdpResponse) => void>();
  private readonly socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.onmessage = (event) => {
      // SAFETY: CDP messages over the WebSocket transport are JSON objects.
      const message = JSON.parse(String(event.data)) as CdpResponse;
      if (message.id !== undefined) {
        const resolver = this.pending.get(message.id);
        if (resolver) {
          this.pending.delete(message.id);
          resolver(message);
        }
      }
    };
  }

  static async connect(wsUrl: string): Promise<CdpConnection> {
    const socket = new WebSocket(wsUrl);
    await new Promise<void>((resolveOpen, rejectOpen) => {
      socket.onopen = () => resolveOpen();
      socket.onerror = () =>
        rejectOpen(new Error(`Failed to connect to blood-browser CDP at ${wsUrl}`));
    });
    return new CdpConnection(socket);
  }

  async send(
    method: string,
    params?: Record<string, JSONValue>,
    sessionId?: string
  ): Promise<Record<string, JSONValue>> {
    this.nextId += 1;
    const id = this.nextId;
    const response = await new Promise<CdpResponse>((resolveMessage, rejectMessage) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectMessage(new Error(`CDP timeout waiting for ${method}`));
      }, DEADLINE_MS);
      if ("unref" in timer) {
        timer.unref();
      }
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        resolveMessage(msg);
      });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
    if (response.error) {
      throw new Error(`CDP ${method} failed: ${response.error.message ?? "unknown error"}`);
    }
    return response.result ?? {};
  }

  close() {
    this.socket.close();
  }
}

interface BloodBrowserHost {
  bundleCss: string;
  bundleJs: string;
  cdp: CdpConnection;
  pendingClosures: Set<Promise<void>>;
  port: number;
  proc: ReturnType<typeof globalThis.Bun.spawn>;
  server: Server;
  sessions: Map<string, BridgePageSession>;
}

let activeHost: BloodBrowserHost | null = null;
let pageCounter = 0;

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
  const localBin = resolve(process.cwd(), "node_modules/.bin/blood-browser");
  if (existsSync(localBin)) {
    return localBin;
  }
  throw new Error(
    "blood-browser binary not found. Install it with `bun add -g @context-dot-dev/blood-browser` " +
      "or pass `--blood-browser-bin /path/to/blood-browser` (or set BLOOD_BROWSER_BIN)."
  );
}

async function buildClientBundle(): Promise<{ css: string; js: string }> {
  const buildResult = await getBunRuntime().build({
    define: {
      "process.env.NEXT_PUBLIC_APP_URL": '"https://citius.test"',
      "process.env.NODE_ENV": '"production"',
    },
    entrypoints: [FLOW_BROWSER_CLIENT_ENTRY],
    jsx: { runtime: "automatic" },
    minify: true,
    target: "browser",
  });
  if (!buildResult.success) {
    const details = buildResult.logs.map((log) => log.message).join("\n");
    throw new Error(`Failed to bundle Tier 2 flow client:\n${details}`);
  }
  const assets = await Promise.all(
    buildResult.outputs.map(async (output) => ({
      path: output.path,
      text: await output.text(),
    }))
  );
  const js = assets.find((asset) => asset.path.endsWith(".js"))?.text ?? "";
  const css = assets.find((asset) => asset.path.endsWith(".css"))?.text ?? "";
  if (!js) {
    throw new Error("Tier 2 flow client bundle produced no JavaScript output.");
  }
  return { css, js };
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
    "<!doctype html><html><head><meta charset='utf-8'>",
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

function handleBridgeRequest(
  host: Pick<BloodBrowserHost, "bundleCss" | "bundleJs" | "sessions">,
  req: IncomingMessage,
  res: ServerResponse
) {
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
  if (url.pathname === "/__boot") {
    const pageId = url.searchParams.get("pageId") ?? "";
    const session = host.sessions.get(pageId);
    if (!session) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `Unknown flow page ${pageId}` }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ access: session.access, view: session.view }));
    return;
  }
  if (url.pathname === "/__rpc" && req.method === "POST") {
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
    return;
  }
  const flowMatch = url.pathname.match(FLOW_ROUTE_PATTERN);
  const pageId = flowMatch?.[1] ?? "default";
  const targetAddress = `${flowMatch?.[2] ?? url.pathname}${url.search}`;
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(renderFlowHtml(pageId, targetAddress));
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
    { stderr: "pipe", stdout: "ignore" }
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

async function ensureBloodBrowserHost(): Promise<BloodBrowserHost> {
  if (activeHost) {
    return activeHost;
  }
  const binary = resolveBloodBrowserBinary();
  const [{ css, js }, { proc, wsUrl }] = await Promise.all([
    buildClientBundle(),
    startBloodBrowserProcess(binary),
  ]);
  const sessions = new Map<string, BridgePageSession>();
  const holder = { bundleCss: css, bundleJs: js, sessions };
  const server = createServer((req, res) => handleBridgeRequest(holder, req, res));
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  const port = address && isRuntimeObject(address) ? address.port : 0;
  if (port <= 0) {
    server.close();
    proc.kill();
    throw new Error("Failed to bind ephemeral loopback port for Tier 2 blood-browser bridge.");
  }
  const cdp = await CdpConnection.connect(wsUrl);
  activeHost = {
    bundleCss: css,
    bundleJs: js,
    cdp,
    pendingClosures: new Set(),
    port,
    proc,
    server,
    sessions,
  };
  return activeHost;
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
  view,
}: OpenFlowPageOptions): Promise<FlowPage> {
  const host = await ensureBloodBrowserHost();
  pageCounter += 1;
  const pageId = `p${pageCounter}`;
  host.sessions.set(pageId, { access, backend, view });

  const normalizedAddress = address.startsWith("/") ? address : `/${address}`;
  const startUrl = `http://127.0.0.1:${host.port}/__flow/${pageId}${normalizedAddress}`;
  const created = await host.cdp.send("Target.createTarget", { url: startUrl });
  const targetId = isRuntimeString(created.targetId) ? created.targetId : "";
  const attached = await host.cdp.send("Target.attachToTarget", { flatten: true, targetId });
  const sessionId = isRuntimeString(attached.sessionId) ? attached.sessionId : "";

  const snapshot = async (): Promise<DomStateSnapshot> => {
    const value = await evaluateInSession<JSONValue>(host.cdp, sessionId, DOM_SNAPSHOT_EXPRESSION);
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
    const causes = backend.failures.map(({ message, name }) => `\nBehind it: ${name}: ${message}`);
    return new Error(`${what}.\nOn screen: ${screen}${bootError}${causes.join("")}`);
  };

  const pause = (ms: number) => new Promise<void>((resolvePause) => setTimeout(resolvePause, ms));

  async function settled(deadline = performance.now() + DEADLINE_MS, quiet = 0): Promise<void> {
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
    deadline = performance.now() + DEADLINE_MS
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

  async function captureBrowserFrame(action: string, withScreenshot: boolean): Promise<FlowFrame> {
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
        const text = (el) => ((el.getAttribute("aria-label") || el.textContent || "").replace(/\\s+/g, " ").trim());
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
}
