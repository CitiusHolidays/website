import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://citiusholidays.com/mice",
});
const GLOBALS = [
  "document",
  "HTMLElement",
  "HTMLImageElement",
  "Image",
  "IntersectionObserver",
  "matchMedia",
  "navigator",
  "window",
] as const;
const originals = GLOBALS.map((name) => ({
  descriptor: Object.getOwnPropertyDescriptor(globalThis, name),
  name,
}));

/** Everything the scene asks of the browser, in the order it asked. */
let log: string[];
let finishPoster: () => void;
let see: (visible: boolean) => void;
let still: EventTarget & { matches: boolean };
let connection: EventTarget & { effectiveType: string; saveData: boolean };
let renderer: boolean;
let hidden: boolean;
let root: Root;
let DubaiScene: typeof import("./DubaiScene").default;

mock.module("./dubaiPainting", () => ({
  createDubaiPainting: () => {
    log.push("start");
    return renderer
      ? {
          dispose: () => log.push("dispose"),
          play: (on: boolean) => log.push(on ? "play" : "stop"),
        }
      : undefined;
  },
}));

const set = <Value,>(name: (typeof GLOBALS)[number], value: Value) =>
  Object.defineProperty(globalThis, name, { configurable: true, value, writable: true });

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));

async function open(device: { deviceMemory?: number; hardwareConcurrency?: number } = {}) {
  set("navigator", { connection, deviceMemory: 8, hardwareConcurrency: 8, ...device });
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(() =>
    root.render(
      <div>
        {/* biome-ignore lint/performance/noImgElement: stands in for the hero's poster. */}
        <img alt="" height={941} src="/poster.webp" width={1672} />
        <DubaiScene />
      </div>
    )
  );
}

const host = () => document.querySelector<HTMLElement>("[aria-hidden]");

beforeAll(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  set("window", dom.window);
  set("document", dom.window.document);
  set("HTMLElement", dom.window.HTMLElement);
  set("HTMLImageElement", dom.window.HTMLImageElement);
  set("Image", dom.window.Image);
  Object.defineProperty(dom.window.document, "hidden", { get: () => hidden });
  dom.window.HTMLImageElement.prototype.decode = function decode(this: HTMLImageElement) {
    const { pathname } = new URL(this.src);
    log.push(pathname);
    return pathname === "/poster.webp"
      ? new Promise((resolve) => {
          finishPoster = resolve;
        })
      : Promise.resolve();
  };
  class Observer {
    constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
      see = (isIntersecting) => callback([{ isIntersecting }]);
    }
    disconnect() {
      log.push("unobserve");
    }
    observe() {
      // The tests decide what is in view.
    }
  }
  set("IntersectionObserver", Observer);
  Object.assign(dom.window, { IntersectionObserver: Observer });
  ({ default: DubaiScene } = await import("./DubaiScene"));
});

beforeEach(() => {
  log = [];
  hidden = false;
  renderer = true;
  still = Object.assign(new EventTarget(), { matches: false });
  connection = Object.assign(new EventTarget(), { effectiveType: "4g", saveData: false });
  set("matchMedia", () => still);
});

afterEach(async () => {
  await act(() => root.unmount());
  document.body.replaceChildren();
});

afterAll(() => {
  for (const { descriptor, name } of originals) {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, name);
    }
  }
  dom.window.close();
});

async function running() {
  await open();
  see(true);
  finishPoster();
  await settle();
  expect(log.at(-1)).toBe("play");
  log.length = 0;
}

describe("The Dubai scene", () => {
  test("Asks for nothing until the still painting is decoded, then starts", async () => {
    await open();
    see(true);
    await settle();
    expect(log).toEqual(["/poster.webp"]);
    finishPoster();
    await settle();
    expect(log).toEqual(["/poster.webp", "/images/mice/dubai-motion.webp", "start", "play"]);
  });

  test("Stops off screen and in a hidden tab, and picks the same scene up again", async () => {
    await running();
    see(false);
    see(true);
    hidden = true;
    document.dispatchEvent(new dom.window.Event("visibilitychange"));
    expect(host()?.hidden).toBe(false);
    hidden = false;
    document.dispatchEvent(new dom.window.Event("visibilitychange"));
    expect(log).toEqual(["stop", "play", "stop", "play"]);
  });

  test("Gives way to the still painting when someone turns motion off", async () => {
    await running();
    still.matches = true;
    still.dispatchEvent(new Event("change"));
    expect(log).toEqual(["stop"]);
    expect(host()?.hidden).toBe(true);
  });

  test("Lets go of everything when the page is left", async () => {
    await running();
    await act(() => root.render(null));
    expect(log).toEqual(["unobserve", "dispose"]);
  });

  test.each([
    { limit: "reduced motion", reducedMotion: true },
    { limit: "saved data", network: { saveData: true } },
    { limit: "a slow connection", network: { effectiveType: "2g" } },
    { device: { hardwareConcurrency: 4 }, limit: "four processor cores" },
    { device: { deviceMemory: 2 }, limit: "two gigabytes of memory" },
  ])("Stays a still painting and downloads nothing with $limit", async (visitor) => {
    still.matches = visitor.reducedMotion ?? false;
    Object.assign(connection, visitor.network);
    await open(visitor.device);
    see(true);
    await settle();
    expect(log).toEqual([]);
  });

  test("Stays a still painting when the browser has no WebGL2", async () => {
    renderer = false;
    await open();
    see(true);
    finishPoster();
    await settle();
    expect(log.at(-1)).toBe("start");
    expect(host()?.childElementCount).toBe(0);
  });
});
