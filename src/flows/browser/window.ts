import { existsSync } from "node:fs";
import { join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import { Window } from "happy-dom";
import { isRuntimeFunction } from "@/lib/runtimeValues";
import type { Anything, AnythingByName } from "./anything";
import { clockGlobals } from "./clock";
import type { FlowTab } from "./tab";
import { computedStyle, currentDevice, isDrawn, mediaHolds } from "./visibility";

/** The one browser window of a worker: happy-dom's, with what it leaves out and what a layout answers. */
let tabInFront: () => FlowTab | null = () => null;
let isBackendsOwn = () => false;
export const tellBackendApart = (answer: typeof isBackendsOwn) => {
  isBackendsOwn = answer;
};
export const showTabs = (front: () => FlowTab | null) => {
  tabInFront = front;
};

const nothing = () => undefined;

/** Files the page made itself, by address. A real browser has read one before the page lets go of it. */
const madeFiles = new Map<string, Blob>();
export const madeFile = (address: string) => madeFiles.get(address);
export const forgetMadeFiles = () => madeFiles.clear();

function keepMadeFiles() {
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (file: Blob) => {
    const address = create(file);
    madeFiles.set(address, file);
    return address;
  };
}
const cookies = () => tabInFront()?.context_.cookies ?? new Map<string, string>();

class NoObserver {
  disconnect = nothing;
  observe = nothing;
  takeRecords = () => [];
  unobserve = nothing;
}

interface SeenEntry {
  intersectionRatio: number;
  isIntersecting: boolean;
  target: Element;
}

/** Everything is on screen, so whatever waits to be seen is told at once. */
class SeenAtOnce extends NoObserver {
  constructor(tell: (entries: SeenEntry[], observer: SeenAtOnce) => void) {
    super();
    this.observe = fromAny((target: Element) => {
      queueMicrotask(() => tell([{ intersectionRatio: 1, isIntersecting: true, target }], this));
    });
  }
}

const BOX = { bottom: 40, height: 24, left: 16, right: 136, top: 16, width: 120, x: 16, y: 16 };

/** What the page logs, as a browser's console hands it on. */
export function logged(type: string, text: string) {
  tabInFront()?.emit("console", {
    location: () => ({ url: "" }),
    text: () => text,
    type: () => type,
  });
}

function wordsOf(values: unknown[]) {
  return values
    .map((value) => (value instanceof Error ? `${value.name}: ${value.message}` : String(value)))
    .join(" ");
}

function pageError(caught: Anything) {
  const error = caught instanceof Error ? caught : new Error(String(caught));
  tabInFront()?.emit("pageerror", error);
}

function watchAnswers(window: Window) {
  const lists = new Set<{ answer: () => boolean; list: EventTarget & { matches: boolean } }>();
  window.addEventListener("resize", () => {
    for (const { answer, list } of lists) {
      const matches = answer();
      if (matches !== list.matches) {
        list.matches = matches;
        list.dispatchEvent(Object.assign(new Event("change"), { matches }));
      }
    }
  });
  return (query: string) => {
    const answer = () => mediaHolds(query);
    const list = Object.assign(new EventTarget(), {
      matches: answer(),
      media: query,
      onchange: null,
    });
    lists.add({ answer, list });
    return Object.assign(list, {
      addListener: (listener: EventListener) => list.addEventListener("change", listener),
      removeListener: (listener: EventListener) => list.removeEventListener("change", listener),
    });
  };
}

function store(held: () => Map<string, string> | undefined) {
  const map = () => held() ?? new Map<string, string>();
  return {
    clear: () => map().clear(),
    getItem: (key: string) => map().get(String(key)) ?? null,
    key: (index: number) => [...map().keys()][index] ?? null,
    get length() {
      return map().size;
    },
    removeItem: (key: string) => {
      map().delete(String(key));
    },
    setItem: (key: string, value: string) => {
      map().set(String(key), String(value));
    },
  };
}

/** A new one for each page load, because a spec may put its own answer on it. */
export function newNavigator() {
  const clipboard = {
    readText: () => Promise.resolve(tabInFront()?.context_.clipboard.text ?? ""),
    write: () => Promise.resolve(),
    writeText: (text: string) => {
      const context = tabInFront()?.context_;
      if (context) {
        context.clipboard.text = text;
      }
      return Promise.resolve();
    },
  };
  const { phone } = currentDevice();
  const navigator = {
    clipboard,
    cookieEnabled: true,
    hardwareConcurrency: 4,
    language: "en-US",
    languages: ["en-US"],
    maxTouchPoints: phone ? 5 : 0,
    onLine: true,
    platform: "Linux x86_64",
    sendBeacon: () => true,
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36",
    vendor: "Google Inc.",
  };
  for (const place of [globalThis, globalThis.window]) {
    Object.defineProperty(place, "navigator", { configurable: true, value: navigator });
  }
}

/** A link React did not answer goes where a browser would take it. */
function answerLinks(window: Window) {
  window.addEventListener("click", (event) => {
    const target = fromAny<Element | null, unknown>(event.target);
    const file = target?.closest?.('input[type="file"]');
    if (file) {
      tabInFront()?.emit("filechooser", { element: file });
    }
    const link = target?.closest?.("a[href]");
    if (link && !event.defaultPrevented) {
      event.preventDefault();
      // SAFETY: the selector above finds only links.
      tabInFront()?.followLink(link as HTMLAnchorElement);
    }
  });
}

const IN_MEMORY_ADDRESS = /^(?:blob|data):/;
const WHOLE_PAGE = /^(?:HTML|BODY)$/;
const PUBLIC = join(process.cwd(), "public");

/** Every picture that is there loads. What is on it takes a real browser to see. */
function imageOf({ Event, EventTarget }: typeof globalThis) {
  const Target = EventTarget;
  return class FlowImage extends Target {
    complete = false;
    crossOrigin: string | null = null;
    decoding = "auto";
    height = 1350;
    naturalHeight = 1350;
    naturalWidth = 1080;
    onerror: ((event: Event) => void) | null = null;
    onload: ((event: Event) => void) | null = null;
    width = 1080;
    private address = "";
    private loading: Promise<void> = Promise.resolve();

    get src() {
      return this.address;
    }
    set src(address: string) {
      this.address = address;
      const { origin, pathname } = new URL(address, window.location.href);
      const isThere = origin === window.location.origin && existsSync(join(PUBLIC, pathname));
      this.loading =
        isThere || IN_MEMORY_ADDRESS.test(address)
          ? Promise.resolve()
          : Promise.reject(new Error(`There is no picture ${address}`));
      this.loading.then(
        () => {
          this.complete = true;
          const event = new Event("load");
          this.onload?.(event);
          this.dispatchEvent(event);
        },
        () => {
          const event = new Event("error");
          this.onerror?.(event);
          this.dispatchEvent(event);
        }
      );
    }
    decode() {
      return this.loading;
    }
  };
}

/** Takes every stroke and shows none. */
function canvasContext(canvas: Element) {
  const size = { height: 24, width: 120 };
  const answers: AnythingByName = {
    canvas,
    createImageData: () => ({ ...size, data: new Uint8ClampedArray(size.height * size.width * 4) }),
    createLinearGradient: () => ({ addColorStop: nothing }),
    createRadialGradient: () => ({ addColorStop: nothing }),
    getImageData: () => ({ ...size, data: new Uint8ClampedArray(size.height * size.width * 4) }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    measureText: (text: string) => ({
      actualBoundingBoxAscent: 10,
      actualBoundingBoxDescent: 3,
      width: String(text).length * 8,
    }),
  };
  return new Proxy(answers, {
    get: (held, name) => (name in held ? held[name] : nothing),
    set: (held, name, value) => {
      held[name] = value;
      return true;
    },
  });
}

/** The page is as wide as its window. Whether it really is, the layout check measures. */
function installPageSize(window: Window) {
  for (const [name, size] of [
    ["clientHeight", "height"],
    ["clientWidth", "width"],
    ["scrollHeight", "height"],
    ["scrollWidth", "width"],
  ] as const) {
    Object.defineProperty(window.HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return WHOLE_PAGE.test(this.tagName) ? currentDevice()[size] : 0;
      },
    });
  }
}

function installLayoutAnswers(window: Window) {
  installPageSize(window);
  Object.assign(window.HTMLCanvasElement.prototype, {
    getContext(this: Element) {
      return canvasContext(this);
    },
    toBlob: (done: (blob: Blob) => void) => done(new Blob(["picture"], { type: "image/png" })),
    toDataURL: () => "data:image/png;base64,",
  });
  const box = (element: Element) =>
    isDrawn(element)
      ? BOX
      : { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0 };
  Object.assign(window.Element.prototype, {
    getAnimations: () => [],
    getBoundingClientRect(this: Element) {
      const own = box(this);
      return { ...own, toJSON: () => own };
    },
    getClientRects(this: Element) {
      return isDrawn(this) ? [BOX] : [];
    },
    hasPointerCapture: () => false,
    releasePointerCapture: nothing,
    scrollBy: nothing,
    scrollIntoView(this: Element) {
      const tab = tabInFront();
      if (tab) {
        tab.jumpedTo = this;
      }
    },
    scrollTo: nothing,
    setPointerCapture: nothing,
  });
  Object.defineProperty(window.Element.prototype, "checkVisibility", {
    configurable: true,
    value(this: Element, options?: { visibilityProperty?: boolean }) {
      return options?.visibilityProperty ? seen(this) : isDrawn(this);
    },
  });
  Object.defineProperty(window.HTMLElement.prototype, "innerText", {
    configurable: true,
    get(this: HTMLElement) {
      return textShown(this);
    },
    set(this: HTMLElement, text: string) {
      this.textContent = text;
    },
  });
}
let seen = isDrawn;
let textShown = (element: Element) => element.textContent ?? "";

/** accessibility.ts reads the page that this file makes, so it is handed over once both are there. */
export function answerWith(answers: { isVisible: typeof seen; shownText: typeof textShown }) {
  seen = answers.isVisible;
  textShown = answers.shownText;
}

const TAKEN = [
  "Attr CSSStyleDeclaration CSSStyleSheet Comment CustomEvent DOMException DOMParser DOMRect DataTransfer Document",
  "DocumentFragment DragEvent Element Event EventTarget FileList FileReader FocusEvent HTMLAnchorElement HTMLButtonElement",
  "HTMLCanvasElement HTMLDialogElement HTMLDivElement HTMLElement HTMLFormElement HTMLIFrameElement HTMLImageElement",
  "HTMLInputElement HTMLLabelElement HTMLSelectElement HTMLSpanElement HTMLTableElement HTMLTableRowElement",
  "HTMLTextAreaElement InputEvent KeyboardEvent MouseEvent MutationObserver Node NodeFilter NodeList PointerEvent",
  "PopStateEvent Range SVGElement Selection ShadowRoot Text TouchEvent TreeWalker WheelEvent XMLSerializer getSelection",
].flatMap((names) => names.split(" "));

/** What a page listens for on its window or document, it does not hear while it is behind another tab. */
function keepListenersApart(target: EventTarget) {
  const wrapped = new WeakMap<object, WeakMap<object, EventListener>>();
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  const nobody = {};
  target.addEventListener = (
    name: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean
  ) => {
    if (!listener) {
      return;
    }
    const tab = tabInFront();
    const known = wrapped.get(listener) ?? new WeakMap<object, EventListener>();
    const own =
      known.get(tab ?? nobody) ??
      ((event: Event) => {
        if (tab?.isBehind) {
          return;
        }
        if (isRuntimeFunction(listener)) {
          fromAny<(this: EventTarget, event: Event) => void, unknown>(listener).call(target, event);
        } else {
          fromAny<EventListenerObject, unknown>(listener).handleEvent(event);
        }
      });
    known.set(tab ?? nobody, own);
    wrapped.set(listener, known);
    add(name, own, options);
  };
  target.removeEventListener = (
    name: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean
  ) => {
    const known = listener && wrapped.get(listener);
    // A closing page takes its listeners away while it is in front, and a library's own may be nobody's.
    for (const owner of [tabInFront() ?? nobody, nobody]) {
      const own = known?.get(owner);
      if (own) {
        remove(name, own, options);
      }
    }
  };
}

export function installWindow() {
  const window = new Window({ height: 1000, url: "http://localhost:4300/portal", width: 1440 });
  const shared = fromAny<AnythingByName, unknown>(window);
  for (const name of TAKEN) {
    const value = shared[name];
    if (value !== undefined) {
      const isMethod = name.startsWith("get");
      Object.defineProperty(globalThis, name, {
        configurable: true,
        value: isMethod ? fromAny<() => Anything, Anything>(value).bind(window) : value,
        writable: true,
      });
    }
  }
  const page = {
    ...clockGlobals,
    // Bun's own: a file the page sends has to arrive with its bytes.
    Blob: globalThis.Blob,
    document: window.document,
    File: globalThis.File,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const tab = tabInFront();
      return tab
        ? tab.fetch(input, init)
        : Promise.reject(new TypeError(`A flow may not reach ${String(input)}`));
    },
    getComputedStyle: computedStyle,
    Image: imageOf(fromAny(window)),
    IntersectionObserver: SeenAtOnce,
    localStorage: store(() => tabInFront()?.context_.stored),
    location: window.location,
    matchMedia: watchAnswers(window),
    open: (address: string) => {
      tabInFront()?.emit("popup", { url: () => address });
      return null;
    },
    ResizeObserver: NoObserver,
    reportError: pageError,
    scrollBy: nothing,
    scrollTo: nothing,
    self: window,
    sessionStorage: store(() => tabInFront()?.sessionStored),
    window,
  };
  for (const [name, size] of [
    ["innerHeight", "height"],
    ["innerWidth", "width"],
    ["outerHeight", "height"],
    ["outerWidth", "width"],
  ] as const) {
    for (const place of [globalThis, window]) {
      Object.defineProperty(place, name, { configurable: true, get: () => currentDevice()[size] });
    }
  }
  for (const [name, value] of Object.entries(page)) {
    for (const place of [globalThis, window]) {
      Object.defineProperty(place, name, { configurable: true, value, writable: true });
    }
  }
  Object.defineProperty(window.document, "cookie", {
    configurable: true,
    get: () => [...cookies()].map(([name, value]) => `${name}=${value}`).join("; "),
    set: (line: string) => {
      const [pair = ""] = line.split(";");
      const at = pair.indexOf("=");
      cookies().set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    },
  });
  Object.defineProperty(window.document, "fonts", {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      check: () => true,
      load: () => Promise.resolve([]),
      ready: Promise.resolve(),
    }),
  });
  keepMadeFiles();
  keepListenersApart(fromAny(window));
  keepListenersApart(fromAny(window.document));
  newNavigator();
  installLayoutAnswers(window);
  answerLinks(window);
  window.addEventListener("error", (event) => {
    pageError(fromAny<{ error?: unknown }, unknown>(event).error ?? "A script failed");
  });
  process.on("unhandledRejection", pageError);
  process.on("uncaughtException", pageError);
  console.error = (...values: unknown[]) => {
    // What the backend logs stays in its own log, and never reaches the browser's console.
    logged(isBackendsOwn() ? "backend" : "error", wordsOf(values));
  };
  console.warn = (...values: unknown[]) => logged("warning", wordsOf(values));
  console.info = (...values: unknown[]) => logged("info", wordsOf(values));
  console.log = (...values: unknown[]) => logged("log", wordsOf(values));
}
