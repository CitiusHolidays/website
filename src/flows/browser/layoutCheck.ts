import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeObject } from "@/lib/runtimeValues";
import { turnInput } from "../../../config/test/turn";
import { findLayoutFaults, type LayoutFault as RuleFault } from "../../../e2e/helpers/layoutRules";
import known from "../../../e2e/layout/known-crm-faults.json";
import type { AnythingByName, TextByName } from "./anything";
import { type LayoutAnswer, measureScreen } from "./layoutPage";
import type { KeptScreen } from "./screens";

const SOCKET_ADDRESS = /ws:\/\/[^\s"]+/;

/**
 * Draws the screens the flows were on in Blood, a real layout engine that comes with `bun install`, and
 * fails for what covers a button and for a page that runs past the edge of its window. The flows themselves run
 * without a layout, so this is where phone bars, sticky heads and windows are really in the way.
 */
const LANES = 4;
const ANSWER_MS = 20_000;
const START_MS = 10_000;
/** A pixel of rounding is no page that scrolls sideways. */
const OVERFLOW_PX = 1;

const TYPES: TextByName = {
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};
/**
 * The app's own fonts, as src/app/layout.js names them. Another font is wider or narrower, and which one a
 * machine has differs. Each file is named in full, so that the dead-code check sees its package in use.
 */
const FONT_FILES = [
  [
    "Inter",
    "100 900",
    import.meta.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
  ],
  [
    "Poppins",
    "400",
    import.meta.resolve("@fontsource/poppins/files/poppins-latin-400-normal.woff2"),
  ],
  [
    "Poppins",
    "500",
    import.meta.resolve("@fontsource/poppins/files/poppins-latin-500-normal.woff2"),
  ],
  [
    "Poppins",
    "600",
    import.meta.resolve("@fontsource/poppins/files/poppins-latin-600-normal.woff2"),
  ],
  [
    "Poppins",
    "700",
    import.meta.resolve("@fontsource/poppins/files/poppins-latin-700-normal.woff2"),
  ],
] as const;
const FONTS = `${FONT_FILES.map(([family, weight, file]) => {
  const data = readFileSync(fileURLToPath(file)).toString("base64");
  return `@font-face{font-family:"App ${family}";font-weight:${weight};src:url(data:font/woff2;base64,${data})}`;
}).join("")}:root{--font-inter:"App Inter";--font-poppins:"App Poppins"}`;

const KNOWN: ReadonlySet<string> = new Set(known.map(({ fault }) => fault));
/** The app measures the page and puts these where there is room, which a drawing cannot. */
const PLACED_LIVE = '[data-sonner-toast], [role=presentation][style*="--anchor-width"]';

/** Blood answers before it has applied a style sheet, and a page without one covers nothing. */
const IS_STYLED = `document.readyState === "complete" && typeof window.measureScreen === "function" && (() => {
  const probe = document.body.appendChild(document.createElement("div"));
  probe.className = "hidden";
  const { display } = getComputedStyle(probe);
  probe.remove();
  return display === "none";
})() && Promise.all([...document.fonts].map((font) => font.load())).then(() => true)`;

export interface LayoutFault {
  /** By the names that e2e/layout/known-crm-faults.json has them under. */
  faults: string[];
  screen: string;
}

function servePage(root: string, css: string) {
  const page = `<!doctype html><html lang="en" data-portal><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${FONTS}</style><style>${css}</style><script>window.measureScreen=${measureScreen.toString()};window.findLayoutFaults=${findLayoutFaults.toString()}</script></head><body></body></html>`;
  return createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(page);
      return;
    }
    // Next.js serves a picture through its own address, which names the file.
    const name = url.searchParams.get("url") ?? url.pathname;
    const wanted = normalize(`/${decodeURIComponent(name)}`);
    // A picture that a module imports has its whole path on this computer for an address.
    const file = wanted.startsWith(join(root, "src")) ? wanted : join(root, "public", wanted);
    const type = TYPES[extname(file)];
    if (type && existsSync(file)) {
      response.setHeader("content-type", type);
      response.end(readFileSync(file));
    } else {
      response.statusCode = 404;
      response.end();
    }
  });
}

const listen = (server: Server) =>
  new Promise<number>((done) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      done(isRuntimeObject(address) ? address.port : 0);
    });
  });

/** What a command of the DevTools protocol takes and gives. Each command has its own names for it. */
type ProtocolValues = AnythingByName;
interface Answer {
  error?: { message?: string };
  result?: ProtocolValues;
}
type Send = (method: string, params?: ProtocolValues, session?: string) => Promise<ProtocolValues>;

async function connect(address: string): Promise<{ close: () => void; send: Send }> {
  const socket = new WebSocket(address);
  await new Promise<void>((done, fail) => {
    socket.onopen = () => done();
    socket.onerror = () => fail(new Error("Blood did not answer"));
  });
  const waiting = new Map<number, (answer: Answer) => void>();
  let last = 0;
  socket.onmessage = ({ data }) => {
    // SAFETY: Blood speaks the DevTools protocol, whose messages are JSON objects.
    const answer = JSON.parse(String(data)) as Answer & { id?: number };
    if (answer.id !== undefined) {
      waiting.get(answer.id)?.(answer);
      waiting.delete(answer.id);
    }
  };
  const send: Send = (method, params, sessionId) =>
    new Promise((done, fail) => {
      last += 1;
      const id = last;
      const timer = setTimeout(
        () => fail(new Error(`Blood gave no answer to ${method}`)),
        ANSWER_MS
      );
      waiting.set(id, ({ error, result }) => {
        clearTimeout(timer);
        if (error) {
          fail(new Error(`Blood refused ${method}: ${error.message}`));
        } else {
          done(result ?? {});
        }
      });
      socket.send(JSON.stringify({ id, method, params: params ?? {}, sessionId }));
    });
  return { close: () => socket.close(), send };
}

async function startBlood() {
  const launcher = fileURLToPath(
    import.meta.resolve("@context-dot-dev/blood-browser/launcher.cjs")
  );
  const process_ = globalThis.Bun.spawn(["node", launcher, "serve", "--cdp", "--port", "0"], {
    // The version is the one in bun.lock: it may neither replace itself nor ask for a newer one.
    env: { ...process.env, BLOOD_BROWSER_AUTO_UPDATE: "0", BLOOD_BROWSER_NO_UPDATE_NOTIFIER: "1" },
    stderr: "pipe",
    // It keeps the turn of a run that was killed until it has ended itself.
    stdin: turnInput(),
    stdout: "ignore",
  });
  // A run that breaks off early ends without `finish`, and may not leave this behind.
  process.once("exit", () => process_.kill());
  let said = "";
  const address = new Promise<string>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`Blood did not start: ${said}`)), START_MS);
    const read = async () => {
      const decoder = new TextDecoder();
      for await (const chunk of process_.stderr) {
        said = (said + decoder.decode(chunk)).slice(-4000);
        const [found] = SOCKET_ADDRESS.exec(said) ?? [];
        if (found) {
          clearTimeout(timer);
          done(found);
        }
      }
      clearTimeout(timer);
      fail(new Error(`Blood stopped: ${said}`));
    };
    read();
  });
  return { address: await address, stop: () => process_.kill() };
}

/** One page of Blood, which can take any window size. */
async function openLane(send: Send, page: string) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { flatten: true, targetId });
  const session = String(sessionId);
  await send("Page.enable", {}, session);
  const resize = async ({
    height,
    phone,
    width,
  }: Pick<KeptScreen, "height" | "phone" | "width">) => {
    await send(
      "Emulation.setDeviceMetricsOverride",
      { deviceScaleFactor: 1, height, mobile: phone, width },
      session
    );
    await send(
      "Emulation.setEmulatedMedia",
      {
        features: [
          { name: "prefers-reduced-motion", value: "reduce" },
          { name: "hover", value: phone ? "none" : "hover" },
          { name: "pointer", value: phone ? "coarse" : "fine" },
        ],
      },
      session
    );
  };
  const evaluate = async (expression: string) => {
    const { exceptionDetails, result } = await send(
      "Runtime.evaluate",
      { awaitPromise: true, expression, returnByValue: true },
      session
    );
    if (exceptionDetails) {
      throw new Error(`Blood could not draw it: ${JSON.stringify(exceptionDetails).slice(0, 400)}`);
    }
    return fromAny<{ value?: unknown }, unknown>(result).value;
  };
  const fresh = async () => {
    await send("Page.navigate", { url: page }, session);
    const until = Date.now() + START_MS;
    // biome-ignore lint/performance/noAwaitInLoops: waits for the page.
    while ((await evaluate(IS_STYLED)) !== true) {
      if (Date.now() > until) {
        throw new Error("Blood did not open the page that screens are drawn on");
      }
      await new Promise((done) => setTimeout(done, 10));
    }
  };
  await fresh();
  return {
    close: () => send("Target.closeTarget", { targetId }),
    draw: async (html: string) =>
      fromAny<LayoutAnswer, unknown>(
        await evaluate(`window.measureScreen(${JSON.stringify(html)})`)
      ),
    fresh,
    picture: async () => {
      await evaluate("window.scrollTo(0, 0)");
      const { data } = await send("Page.captureScreenshot", { format: "png" }, session);
      return Buffer.from(String(data), "base64");
    },
    resize,
    rules: async (isPhone: boolean) =>
      fromAny<RuleFault[], unknown>(
        await evaluate(
          `window.findLayoutFaults(${JSON.stringify({ isPhone, isSecondLook: true, placedLive: PLACED_LIVE, smallestTarget: 24 })})`
        )
      ),
  };
}

export interface LayoutCheck {
  /** Waits for the screens still in line, and stops Blood. */
  finish: () => Promise<{
    checked: number;
    faults: LayoutFault[];
    /** The known faults that were still there. */
    met: ReadonlySet<string>;
    pictures: number;
    screens: number;
  }>;
  take: (screen: KeptScreen) => void;
}

/** Starts Blood at once and draws screens while the flows still run. */
export function startLayoutCheck({
  css,
  pictures,
  root,
}: {
  css: string;
  pictures?: string | undefined;
  root: string;
}): LayoutCheck {
  const line: KeptScreen[] = [];
  const faults: LayoutFault[] = [];
  let checked = 0;
  const met = new Set<string>();
  let isEnding = false;
  let saved = 0;
  let screens = 0;
  const wake: Array<() => void> = [];
  const wakeAll = () => {
    for (const each of wake.splice(0)) {
      each();
    }
  };
  if (pictures) {
    mkdirSync(pictures, { recursive: true });
  }

  const check = async (open: Awaited<ReturnType<typeof openLane>>, screen: KeptScreen) => {
    screens += 1;
    const { checked: count, covered, cut, over } = await open.draw(screen.html);
    checked += count;
    const byRule = (await open.rules(screen.phone)).flatMap(({ part, rule, what }) => {
      const name = `${rule}: ${part}`;
      if (KNOWN.has(name)) {
        met.add(name);
        return [];
      }
      return [`${name}. ${what}`];
    });
    const wide = over > OVERFLOW_PX ? [`The page is ${over} pixels wider than its window`] : [];
    if (covered.length + cut.length + wide.length + byRule.length > 0) {
      faults.push({ faults: [...wide, ...cut, ...covered, ...byRule], screen: screen.name });
    }
    if (pictures && screen.picture) {
      writeFileSync(resolve(pictures, `${screen.picture}.png`), await open.picture());
      saved += 1;
    }
  };
  const run = async () => {
    const server = servePage(root, css);
    const page = `http://127.0.0.1:${await listen(server)}/`;
    const blood = await startBlood();
    const { close, send } = await connect(blood.address);
    const lane = async () => {
      const open = await openLane(send, page);
      let kind = "";
      let drawn = 0;
      for (;;) {
        // The same window again when there is one: another size needs a new page.
        const same = line.findIndex(
          (each) => `${each.phone} ${each.width} ${each.height}` === kind
        );
        const [screen] = line.splice(Math.max(same, 0), 1);
        if (!screen) {
          if (isEnding) {
            break;
          }
          // biome-ignore lint/performance/noAwaitInLoops: waits for the next screen.
          await new Promise<void>((done) => {
            wake.push(done);
          });
          continue;
        }
        const next = `${screen.phone} ${screen.width} ${screen.height}`;
        if (next !== kind) {
          await open.resize(screen);
          kind = next;
        }
        // A page that has drawn one screen can place parts of the next one wrongly, about once in a hundred.
        // A new one never did, and leaving a page is also when Blood gives its memory back.
        if (drawn > 0) {
          await open.fresh();
        }
        drawn += 1;
        await check(open, screen);
      }
      await open.close();
    };
    try {
      await Promise.all(Array.from({ length: LANES }, lane));
    } finally {
      close();
      blood.stop();
      server.close();
    }
  };
  const running = run();
  // Heard in `finish`. Until then a failure may not end the process on its own.
  running.catch(() => undefined);
  return {
    finish: async () => {
      isEnding = true;
      wakeAll();
      await running;
      return { checked, faults, met, pictures: saved, screens };
    },
    take: (screen) => {
      line.push(screen);
      wakeAll();
    },
  };
}
