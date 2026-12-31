import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeString } from "@/lib/runtimeValues";
import type { connectFlowBackend } from "../flowBackend";
import { nameOf, shownText, squash } from "./accessibility";
import type { Anything } from "./anything";
import type { MountedApp } from "./app";
import { flowElapsed, passTime, realNow, realWait } from "./clock";
import { FlowHistory, installNavigation } from "./history";
import { searches } from "./locator";
import { answerOfSpec, answerRequest, type RouteHandler } from "./network";
import { isCodeLoading, type PageState, readPageState, writePageState } from "./pageState";
import {
  currentDevice,
  type Device,
  duringOneLook,
  isVisible,
  setDevice,
  takesPresses,
} from "./visibility";
import { madeFile, newNavigator } from "./window";

const KNOWN_PROTOCOL = /^https?:|^blob:|^data:/;
const FILE_NAME = /filename\*?=(?:UTF-8'')?"?([^";]+)/i;
const CAN_BE_CANCELLED = /down|move/;
const STAYS_IN_PLACE = /enter|leave/;
const LETTER = /^[a-z]$/i;

export const ORIGIN = "http://localhost:4300";
const DESKTOP: Device = { height: 720, phone: false, width: 1280 };
/** A step gives the page this long before the next, about what a real browser takes to answer. */
const STEP_MS = 20;
const LOOK_MS = 5;
/** Real time a flow waits for code or a file that is still being read, before it says no. */
const PATIENCE_MS = 1500;

export type TabEvent =
  | "close"
  | "console"
  | "dialog"
  | "download"
  | "filechooser"
  | "pageerror"
  | "popup"
  | "request"
  | "response";
type Listener = (value: never) => void;

export interface Person {
  /** Null for someone who has not signed in. */
  backend: ReturnType<typeof connectFlowBackend>;
  /** Asks the backend's own web address, as the app's server does for a file. */
  fetchSite: (path: string, init: RequestInit) => Promise<Response>;
  /** Brings the pages up to date with what scheduled functions wrote. */
  hearScheduled: () => Promise<void>;
  /** A function that a save scheduled is running. */
  isBusy: () => boolean;
  role: string;
}

export interface ContextOptions {
  baseURL?: string;
  hasTouch?: boolean;
  isMobile?: boolean;
  reducedMotion?: string;
  storageState?: string;
  viewport?: { height: number; width: number };
}

export class FlowContext {
  readonly clipboard = { text: "" };
  readonly cookies = new Map<string, string>();
  readonly options: ContextOptions;
  readonly role: string;
  readonly scripts: Array<() => void> = [];
  readonly stored = new Map<string, string>();
  readonly tabs: FlowTab[] = [];
  steps = 0;
  readonly world: FlowWorld;
  private readonly onPage: Array<(tab: FlowTab) => void> = [];

  constructor(world: FlowWorld, options: ContextOptions) {
    this.world = world;
    this.options = options;
    this.role = options.storageState ? basename(options.storageState, ".json") : "";
  }
  addInitScript(script: (arg: never) => void, arg?: Anything) {
    this.scripts.push(() => script(fromAny<never, unknown>(arg)));
    return Promise.resolve();
  }
  // Arrow functions: a spec takes `context.close` off its session and puts its own in place.
  close = async () => {
    for (const tab of this.tabs.slice()) {
      // biome-ignore lint/performance/noAwaitInLoops: one tab closes after another.
      await tab.close();
    }
  };
  grantPermissions() {
    return Promise.resolve();
  }
  newPage() {
    const tab = new FlowTab(this);
    this.tabs.push(tab);
    for (const listener of this.onPage) {
      listener(tab);
    }
    return Promise.resolve(tab);
  }
  on(event: string, listener: (tab: FlowTab) => void) {
    if (event !== "page") {
      throw new Error(`Flows do not know the context event ${event}`);
    }
    this.onPage.push(listener);
  }
  pages() {
    return this.tabs;
  }
}

/** What all tabs of one flow share: the company's database, and which tab is on screen. */
export interface FlowWorld {
  /** The tabs that are being closed, in line. */
  closing?: Promise<void>;
  front: FlowTab | null;
  /** Hands a screen on to the layout check, which draws it in a real browser. */
  keepScreen?: ((tab: FlowTab, picture?: string) => void) | undefined;
  mount: (tab: FlowTab) => Promise<MountedApp>;
  signIn: (role: string) => Promise<Person>;
}

/** With the classes src/app/layout.js gives it. */
function newBody() {
  const body = globalThis.document.createElement("body");
  body.className = "bg-brand-light font-sans text-brand-dark";
  return body;
}

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex], [contenteditable="true"]';
const TEXT_FIELD =
  'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="tel"], input[type="url"], input[type="number"], input[type="password"], input[type="date"], input[type="time"], input[type="month"]';

const turn = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

function setValue(field: Element, property: "checked" | "value", value: boolean | string) {
  let proto = Object.getPrototypeOf(field);
  while (proto) {
    const set = Object.getOwnPropertyDescriptor(proto, property)?.set;
    if (set) {
      set.call(field, value);
      return;
    }
    proto = Object.getPrototypeOf(proto);
  }
}

export class FlowTab {
  readonly context_: FlowContext;
  readonly history: FlowHistory;
  readonly keyboard = {
    down: (key: string) => this.step(() => this.keyDown(key)),
    press: (key: string) => this.step(() => this.keyboard.type(key)),
    type: (key: string) => {
      const names = key.split("+").filter(Boolean);
      const last = key.endsWith("+") ? "+" : (names.pop() ?? "");
      this.typeKey(last, new Set(names));
      return Promise.resolve();
    },
    up: () => Promise.resolve(),
  };
  readonly mouse = {
    click: () => this.step(() => this.hovered && this.press(this.hovered)),
    down: () => this.step(() => this.pointerDown(this.hovered, false)),
    move: () => Promise.resolve(),
    up: () =>
      this.step(() => {
        const held = this.pressed;
        this.pointerUp(this.hovered ?? held, false);
        if (held?.isConnected && held === this.hovered) {
          this.clickOn(held, false);
        }
      }),
  };
  readonly getByLabel;
  readonly getByRole;
  readonly getByTestId;
  readonly getByText;
  readonly locator;
  readonly routes: Array<{ handler: RouteHandler; matches: (url: string) => boolean }> = [];
  readonly sessionStored = new Map<string, string>();
  jumpedTo: Element | null = null;
  person: Person | null = null;
  requests = 0;
  steps = 0;
  /** Open, and another tab is on screen. */
  isBehind = false;
  private app: MountedApp | null = null;
  private body = newBody();
  private closed = false;
  private device: Device;
  // biome-ignore lint/style/useReadonlyClassProperties: the tab that comes to the front sets it on the one before.
  private pageState?: PageState;
  private passing = 0;
  private hovered: HTMLElement | null = null;
  private readonly listeners = new Map<TabEvent, Array<{ isOnce: boolean; listener: Listener }>>();
  private pressed: HTMLElement | null = null;
  private readonly scripts: Array<() => void> = [];

  constructor(context: FlowContext) {
    this.context_ = context;
    const { hasTouch, isMobile, viewport } = context.options;
    this.device = { ...DESKTOP, ...viewport, phone: Boolean(hasTouch || isMobile) };
    this.history = new FlowHistory(this);
    const { getByLabel, getByRole, getByTestId, getByText, locator } = searches(this);
    this.getByLabel = getByLabel;
    this.getByRole = getByRole;
    this.getByTestId = getByTestId;
    this.getByText = getByText;
    this.locator = locator;
  }

  get document() {
    return globalThis.document;
  }

  context() {
    return this.context_;
  }
  url() {
    return this.history.href;
  }
  viewportSize() {
    return { height: this.device.height, width: this.device.width };
  }
  title() {
    return Promise.resolve(this.document.title);
  }
  isClosed() {
    return this.closed;
  }

  // Events

  on(event: TabEvent, listener: Listener, isOnce = false) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), { isOnce, listener }]);
    return this;
  }
  off(event: TabEvent, listener: Listener) {
    const others = this.listeners.get(event)?.filter((each) => each.listener !== listener);
    this.listeners.set(event, others ?? []);
    return this;
  }
  once(event: TabEvent, listener: Listener) {
    return this.on(event, listener, true);
  }
  emit(event: TabEvent, value: Anything) {
    for (const { isOnce, listener } of this.listeners.get(event) ?? []) {
      if (isOnce) {
        this.off(event, listener);
      }
      listener(fromAny<never, unknown>(value));
    }
  }
  async waitForEvent(event: TabEvent, { timeout = 30_000 }: { timeout?: number } = {}) {
    let got: { value: unknown } | undefined;
    const listener = (value: Anything) => {
      got = { value };
    };
    this.once(event, fromAny<Listener, unknown>(listener));
    // The spec presses after it began to wait, so this may not hold up the page.
    const deadline = realNow() + Math.min(timeout, 5000);
    while (!got && realNow() < deadline) {
      // biome-ignore lint/performance/noAwaitInLoops: waits for the spec's own next step.
      await realWait(2);
    }
    if (!got) {
      throw this.failure(`No ${event} came`);
    }
    return got.value;
  }

  // Time

  /** Lets the page and the backend finish everything that needs no more time to pass. */
  rest = async () => {
    const started = realNow();
    let still = 0;
    while (still < 3) {
      // biome-ignore lint/performance/noAwaitInLoops: one turn after another, until nothing moves.
      await turn();
      const { person } = this;
      const isBusy =
        (person && (!person.backend.idle() || person.isBusy())) ||
        this.requests > 0 ||
        isCodeLoading();
      still = isBusy ? 0 : still + 1;
      if (person && !isBusy) {
        await person.hearScheduled();
      }
      // The backend may itself be waiting for a moment that only `passTime` brings.
      if (isBusy && realNow() - started > 400) {
        return;
      }
    }
  };

  private async pass(ms: number) {
    this.passing += 1;
    try {
      await this.rest();
      await passTime(ms, this.rest);
    } finally {
      this.passing -= 1;
    }
  }

  /** Lets time go by until `work` is done: a save it waits for takes a moment. */
  private async during<Result>(work: Promise<Result>) {
    let isDone = false;
    const end = () => {
      isDone = true;
    };
    work.then(end, end);
    await this.rest();
    while (!isDone) {
      // biome-ignore lint/performance/noAwaitInLoops: time passes bit by bit.
      await this.pass(LOOK_MS);
    }
    return await work;
  }

  /** The spec itself waits with a timer, and asks the page nothing meanwhile. */
  async passIdleTime() {
    if (this.passing === 0) {
      await this.pass(LOOK_MS);
    }
  }

  /** One thing a person does, and what the page answers at once. */
  async step<Answer>(work: () => Answer) {
    await this.bringToFront();
    this.steps += 1;
    this.context_.steps += 1;
    await work();
    await this.pass(STEP_MS);
    this.context_.world.keepScreen?.(this);
  }

  /** Before a look at the page: a program that asks again and again must see time go by. */
  async look() {
    await this.bringToFront();
    await this.pass(LOOK_MS);
  }

  async until<Found>(find: () => Found | Promise<Found>, timeout: number) {
    const deadline = flowElapsed() + timeout;
    const patience = realNow() + Math.min(PATIENCE_MS, timeout);
    let wait = 16;
    await this.rest();
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: each look waits for the page to go on.
      const found = await find();
      if (found !== undefined && found !== null && found !== false) {
        return found;
      }
      if (flowElapsed() >= deadline) {
        if (realNow() > patience) {
          return;
        }
        await realWait(5);
        await this.rest();
      } else {
        await this.pass(Math.min(wait, deadline - flowElapsed()));
        wait = Math.min(wait * 1.5, 250);
      }
    }
  }

  async waitForTimeout(ms: number) {
    await this.bringToFront();
    await this.pass(ms);
  }
  waitForLoadState() {
    return this.waitForTimeout(500);
  }
  async waitForURL(wanted: RegExp | string, { timeout = 30_000 } = {}) {
    const holds = () =>
      isRuntimeString(wanted)
        ? this.url() === new URL(wanted, ORIGIN).href
        : wanted.test(this.url());
    if (!(await this.until(() => holds() || undefined, timeout))) {
      throw this.failure(`The address never became ${String(wanted)}`);
    }
  }

  // Opening pages

  /** One tab is on screen at a time. The others stay open behind it, and live. */
  async bringToFront() {
    const { world } = this.context_;
    if (world.front === this) {
      return;
    }
    if (this.closed) {
      throw new Error("This tab is closed");
    }
    if (world.front) {
      await world.front.rest();
      world.front.pageState = readPageState();
      world.front.person?.backend.pause();
      world.front.isBehind = true;
    }
    world.front = this;
    this.isBehind = false;
    writePageState(this.pageState);
    this.showBody();
    this.showOn(this.device);
    if (this.history.length > 0) {
      this.history.showAddress();
      installNavigation(this);
      newNavigator();
      // What others saved meanwhile. Drawn now, because both pages share the app's modules.
      await this.person?.backend.resume();
      await this.rest();
    }
  }

  private showBody() {
    this.document.body.replaceWith(this.body);
  }

  private showOn(device: Device) {
    this.device = device;
    const before = currentDevice();
    setDevice(device);
    if (before.width !== device.width || before.height !== device.height) {
      window.dispatchEvent(new window.Event("resize"));
    }
  }

  private async unload() {
    this.hovered = null;
    this.pressed = null;
    this.jumpedTo = null;
    this.person?.backend.close();
    this.person = null;
    this.app?.close();
    this.app = null;
    await passTime(STEP_MS, this.rest);
    writePageState();
    // A new one, so that nothing which watched the old page hears of the next.
    this.body = newBody();
    this.showBody();
    const { documentElement } = this.document;
    for (const { name } of Array.from(documentElement.attributes)) {
      documentElement.removeAttribute(name);
    }
  }

  /** A full load of the address this tab is at: nothing of the page before stays. */
  async load() {
    await this.unload();
    this.history.showAddress();
    installNavigation(this);
    newNavigator();
    for (const script of [...this.context_.scripts, ...this.scripts]) {
      script();
    }
    this.person = await this.context_.world.signIn(this.context_.role);
    this.app = await this.during(this.context_.world.mount(this));
    await this.pass(STEP_MS);
    this.context_.world.keepScreen?.(this);
  }

  async goto(address: string) {
    await this.bringToFront();
    this.steps += 1;
    this.context_.steps += 1;
    this.history.enter(new URL(address, this.history.length > 0 ? this.url() : ORIGIN).href);
    await this.load();
    return null;
  }
  async reload() {
    await this.bringToFront();
    this.steps += 1;
    this.context_.steps += 1;
    this.history.renew();
    await this.load();
    return null;
  }
  async goBack() {
    await this.step(() => this.history.go(-1));
    return null;
  }
  async goForward() {
    await this.step(() => this.history.go(1));
    return null;
  }
  /** Tabs close one after another, also when a spec closes them all at once: one is on screen at a time. */
  close() {
    const { world } = this.context_;
    world.closing = (world.closing ?? Promise.resolve()).then(() => this.shut());
    return world.closing;
  }
  private async shut() {
    if (this.closed) {
      return;
    }
    await this.bringToFront();
    await this.unload();
    this.context_.world.front = null;
    this.closed = true;
    this.context_.tabs.splice(this.context_.tabs.indexOf(this), 1);
  }
  async setViewportSize({ height, width }: { height: number; width: number }) {
    await this.step(() => this.showOn({ ...this.device, height, width }));
  }
  addInitScript(script: (arg: never) => void, arg?: Anything) {
    this.scripts.push(() => script(fromAny<never, unknown>(arg)));
    return Promise.resolve();
  }
  route(pattern: RegExp | string, handler: RouteHandler) {
    const expression = isRuntimeString(pattern)
      ? new RegExp(
          `^${pattern
            .replace(/[.+^${}()|[\]\\]/g, "\\$&")
            .replace(/\*\*\/?/g, "\u0000")
            .replace(/\*/g, "[^/]*")
            .replaceAll("\u0000", ".*")
            .replace(/\?/g, "\\?")}$`
        )
      : pattern;
    this.routes.unshift({ handler, matches: (url) => expression.test(url) });
    return Promise.resolve();
  }
  unroute() {
    this.routes.length = 0;
    return Promise.resolve();
  }
  /** Lets a spec hold up a page that a link asks for, as it can on a real network. */
  async askRoutes(url: URL) {
    await answerOfSpec(this, url, new Request(url.href));
  }
  fetch = (input: RequestInfo | URL, init?: RequestInit) => answerRequest(this, input, init);

  async evaluate<Result, Arg>(work: ((arg: Arg) => Result) | string, arg?: Arg) {
    if (isRuntimeString(work)) {
      throw new Error("Flows run functions in the page, not text");
    }
    await this.look();
    return await duringOneLook(() => work(fromAny<Arg, unknown>(arg)));
  }
  async waitForFunction<Arg>(work: (arg: Arg) => Anything, arg?: Arg, { timeout = 30_000 } = {}) {
    await this.bringToFront();
    if (!(await this.until(() => work(fromAny<Arg, unknown>(arg)) || undefined, timeout))) {
      throw this.failure("What the spec waited for never came");
    }
  }
  /** The layout check draws it, so a spec's own pictures come from there. */
  async screenshot({ path = "" }: { path?: string } = {}) {
    await this.look();
    this.context_.world.keepScreen?.(this, basename(path, ".png"));
    return Buffer.alloc(0);
  }

  /** Where a link leads that the page's own router left to the browser. */
  followLink(link: HTMLAnchorElement) {
    this.openAddress(new URL(link.getAttribute("href") ?? "", this.url()), link);
  }

  /** What the browser itself does with an address: another tab, a file, a place on the page, or a load. */
  openAddress(to: URL, link?: HTMLAnchorElement) {
    const here = new URL(this.url());
    if (!KNOWN_PROTOCOL.test(to.protocol)) {
      return;
    }
    if (link?.hasAttribute("download") || to.pathname.startsWith("/api/")) {
      this.download(to, link?.getAttribute("download") ?? "");
    } else if (to.origin !== here.origin || link?.target === "_blank") {
      this.emit("popup", { url: () => to.href });
    } else if (link && to.hash && to.pathname === here.pathname && to.search === here.search) {
      this.history.push(null, to);
      const target = this.document.getElementById(decodeURIComponent(to.hash.slice(1)));
      target?.scrollIntoView();
      target?.focus();
    } else {
      setTimeout(() => this.goto(to.href), 0);
    }
  }

  private async download(address: URL, name: string) {
    const made = madeFile(address.href);
    const answer = made ? new Response(await made.arrayBuffer()) : await this.fetch(address);
    const sent = FILE_NAME.exec(answer.headers.get("content-disposition") ?? "")?.[1];
    const content = Buffer.from(await answer.arrayBuffer());
    this.emit("download", {
      path: () => {
        const path = join(mkdtempSync(join(tmpdir(), "flow-download-")), "file");
        writeFileSync(path, content);
        return Promise.resolve(path);
      },
      suggestedFilename: () => decodeURIComponent(sent ?? "") || name,
    });
  }

  // Pressing

  /** Why a press would not reach this part, though it is on screen. */
  whatCovers(part: Element) {
    if (part.closest("[inert]")) {
      return "lies under an open window";
    }
    if (!takesPresses(part)) {
      return "takes no presses (pointer-events: none)";
    }
    const modals = [...this.document.querySelectorAll('[aria-modal="true"]')].filter(isVisible);
    const front = modals.at(-1);
    const layer = part.closest(
      '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]'
    );
    return front && !front.contains(part) && !layer ? "lies under an open window" : null;
  }

  private pointer(name: string, target: Element, touch: boolean, extra: MouseEventInit = {}) {
    const isPointer = name.startsWith("pointer");
    const Kind = isPointer ? window.PointerEvent : window.MouseEvent;
    const isHeld = CAN_BE_CANCELLED.test(name);
    return target.dispatchEvent(
      new Kind(name, {
        bubbles: !STAYS_IN_PLACE.test(name),
        button: 0,
        buttons: isHeld ? 1 : 0,
        cancelable: true,
        clientX: 5,
        clientY: 5,
        composed: true,
        detail: isPointer ? 0 : 1,
        // A mouse event does not look at these.
        isPrimary: true,
        pointerId: 1,
        pointerType: touch ? "touch" : "mouse",
        ...extra,
      })
    );
  }

  private touch(name: "touchend" | "touchstart", target: Element) {
    const finger = { clientX: 5, clientY: 5, identifier: 1, pageX: 5, pageY: 5, target };
    const down = name === "touchstart" ? [finger] : [];
    target.dispatchEvent(
      Object.assign(new window.Event(name, { bubbles: true, cancelable: true }), {
        changedTouches: [finger],
        targetTouches: down,
        touches: down,
      })
    );
  }

  moveTo(target: HTMLElement, touch = false) {
    const from = this.hovered;
    if (from === target) {
      return;
    }
    if (from?.isConnected) {
      this.pointer("pointerout", from, touch, { relatedTarget: target });
      this.pointer("mouseout", from, touch, { relatedTarget: target });
    }
    this.hovered = target;
    const relatedTarget = from?.isConnected ? from : null;
    this.pointer("pointerover", target, touch, { relatedTarget });
    this.pointer("mouseover", target, touch, { relatedTarget });
    this.pointer("pointermove", target, touch, { buttons: 0 });
    this.pointer("mousemove", target, touch, { buttons: 0 });
  }

  private pointerDown(target: HTMLElement | null, touch: boolean, button = 0) {
    if (!target) {
      return;
    }
    this.pressed = target;
    this.pointer("pointerdown", target, touch, { button });
    if (touch) {
      this.touch("touchstart", target);
    }
    if (this.pointer("mousedown", target, touch, { button })) {
      const next = target.closest<HTMLElement>(FOCUSABLE);
      if (next) {
        next.focus();
      } else {
        // SAFETY: the element that has the focus is an HTML element or none.
        (this.document.activeElement as HTMLElement | null)?.blur();
      }
    }
  }

  private pointerUp(target: HTMLElement | null, touch: boolean, button = 0) {
    this.pressed = null;
    if (!target?.isConnected) {
      return;
    }
    this.pointer("pointerup", target, touch, { button });
    if (touch) {
      this.touch("touchend", target);
    }
    this.pointer("mouseup", target, touch, { button });
  }

  private clickOn(target: HTMLElement, touch: boolean) {
    const Kind = window.PointerEvent;
    target.dispatchEvent(
      new Kind("click", {
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: 5,
        clientY: 5,
        composed: true,
        detail: 1,
        pointerType: touch ? "touch" : "mouse",
      })
    );
  }

  async press(target: HTMLElement, button: "left" | "right" = "left", touch = false) {
    this.moveTo(target, touch);
    const code = button === "right" ? 2 : 0;
    this.pointerDown(target, touch, code);
    // The finger lifts a moment later, and what the press began has been drawn by then.
    await this.rest();
    this.pointerUp(target, touch, code);
    if (!target.isConnected) {
      return;
    }
    if (button === "right") {
      this.pointer("contextmenu", target, touch, { button: 2 });
    } else {
      this.clickOn(target, touch);
    }
  }

  // Typing

  private focused() {
    // SAFETY: the element that has the focus is an HTML element or none.
    return (this.document.activeElement ?? this.document.body) as HTMLElement;
  }

  private keyEvent(name: "keydown" | "keyup", key: string, held: ReadonlySet<string>) {
    const named = key === " " ? "Space" : key;
    const code = LETTER.test(key) ? `Key${key.toUpperCase()}` : named;
    return this.focused().dispatchEvent(
      new window.KeyboardEvent(name, {
        altKey: held.has("Alt"),
        bubbles: true,
        cancelable: true,
        code,
        composed: true,
        ctrlKey: held.has("Control") || held.has("ControlOrMeta"),
        key,
        metaKey: held.has("Meta"),
        shiftKey: held.has("Shift"),
      })
    );
  }
  private keyDown(key: string) {
    this.keyEvent("keydown", key, new Set());
  }

  private typeKey(named: string, held: ReadonlySet<string>) {
    const key = named === "Space" ? " " : named;
    const isGoingOn = this.keyEvent("keydown", key, held);
    const target = this.focused();
    if (isGoingOn && held.size === 0 && key.length === 1 && target.matches(TEXT_FIELD)) {
      this.typeLetter(key);
    } else if (isGoingOn && key === "Tab") {
      this.moveFocus(held.has("Shift") ? -1 : 1);
    } else if (isGoingOn && key === "Enter") {
      this.answerEnter(target);
    } else if (isGoingOn && key === "Backspace" && target.matches(TEXT_FIELD)) {
      this.fill(target, fromAny<HTMLInputElement, Element>(target).value.slice(0, -1));
    }
    const isReleased = this.keyEvent("keyup", key, held);
    if (
      isGoingOn &&
      isReleased &&
      key === " " &&
      this.focused() === target &&
      target.matches('button, summary, input[type="checkbox"], input[type="radio"]')
    ) {
      target.click();
    }
  }

  private answerEnter(target: HTMLElement) {
    if (target.matches("button, a[href], summary")) {
      target.click();
      return;
    }
    const form = target.matches("input") ? fromAny<HTMLInputElement, Element>(target).form : null;
    const submit = form?.querySelector<HTMLElement>(
      'button:not([type]), button[type="submit"], input[type="submit"]'
    );
    if (submit && !submit.matches(":disabled")) {
      submit.click();
    } else if (form && !submit) {
      form.requestSubmit();
    }
  }

  private moveFocus(by: number) {
    const stops = [...this.document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (each) =>
        each.tabIndex >= 0 && duringOneLook(() => isVisible(each)) && !each.closest("[inert]")
    );
    const here = stops.indexOf(this.focused());
    const next =
      here < 0 && by < 0 ? stops.at(-1) : stops[(here + by + stops.length) % stops.length];
    next?.focus();
  }

  typeLetter(letter: string) {
    const field = fromAny<HTMLInputElement, HTMLElement>(this.focused());
    this.change(field, field.value + letter, letter);
  }

  private change(field: HTMLInputElement, value: string, data: string | null) {
    setValue(field, "value", value);
    field.dispatchEvent(
      new window.InputEvent("input", {
        bubbles: true,
        cancelable: false,
        data,
        inputType: "insertText",
      })
    );
  }

  fill(part: HTMLElement, value: string) {
    if (!part.matches(`${TEXT_FIELD}, [contenteditable="true"]`)) {
      throw new Error(`${part.outerHTML.slice(0, 120)} is not a field to write in`);
    }
    if (part.matches("[readonly]")) {
      throw new Error(`${part.outerHTML.slice(0, 120)} cannot be written in`);
    }
    part.focus();
    this.change(fromAny<HTMLInputElement, Element>(part), value, value);
    if (part.matches('[type="date"], [type="time"], [type="month"]')) {
      part.dispatchEvent(new window.Event("change", { bubbles: true }));
    }
  }

  choose(part: HTMLElement, wanted: string | { index?: number; label?: string; value?: string }) {
    const select = fromAny<HTMLSelectElement, Element>(part);
    const options = [...select.querySelectorAll("option")];
    const option = isRuntimeString(wanted)
      ? options.find((each) => each.value === wanted || squash(each.textContent ?? "") === wanted)
      : options.find(
          (each, index) =>
            (wanted.index === undefined || wanted.index === index) &&
            (wanted.label === undefined ||
              squash(each.textContent ?? "") === squash(wanted.label)) &&
            (wanted.value === undefined || each.value === wanted.value)
        );
    if (!option || option.disabled) {
      throw new Error(`${nameOf(select)} has no option ${JSON.stringify(wanted)}`);
    }
    select.focus();
    setValue(select, "value", option.value);
    select.dispatchEvent(new window.Event("input", { bubbles: true }));
    select.dispatchEvent(new window.Event("change", { bubbles: true }));
  }

  attach(part: HTMLElement, given: { buffer: Buffer; mimeType: string; name: string } | string) {
    const { buffer, mimeType, name } = isRuntimeString(given)
      ? { buffer: readFileSync(given), mimeType: "", name: basename(given) }
      : given;
    const file = new File([fromAny<BlobPart, Buffer>(buffer)], name, { type: mimeType });
    // SAFETY: happy-dom keeps the chosen files in this list, which its form checks read as well.
    const files = fromAny<File[], unknown>(fromAny<HTMLInputElement, Element>(part).files);
    files.length = 0;
    Array.prototype.push.call(files, file);
    part.dispatchEvent(new window.Event("input", { bubbles: true }));
    part.dispatchEvent(new window.Event("change", { bubbles: true }));
  }

  // Failing

  failure(what: string) {
    const causes = (this.person?.backend.failures ?? []).map(
      ({ message, name }) => `\nBehind it: ${name}: ${message}`
    );
    const { front } = this.context_.world;
    const screen = front ? duringOneLook(() => shownText(this.document.body)) : "";
    const windows = [...this.document.querySelectorAll('[role="dialog"], [role="alertdialog"]')]
      .filter(isVisible)
      .map((each) => `\nOpen window: ${squash(shownText(each)).slice(0, 700)}`);
    const main = this.document.querySelector("#portal-main");
    const page = main ? shownText(main) : screen;
    return new Error(
      `${what}.\n${this.context_.role} at ${this.url()} (${currentDevice().width} wide)${windows.join("")}\nOn screen: ${squash(page).slice(0, 900)}${causes.join("")}`
    );
  }
}
