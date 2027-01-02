import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeFunction } from "@/lib/runtimeValues";
import type { Anything } from "./anything";

/**
 * The flow's own time. It stands still until a step moves it, so a wait of two seconds costs nothing
 * and every timer fires in the order it was due. Installed before React, the app and convex-test load.
 */
interface Timer {
  /** The tab whose page set it, or the backend. */
  by: { isBehind: boolean } | "backend" | null;
  due: number;
  every: number | null;
  id: number;
  run: () => void;
  /** How long it was set for. */
  wait: number;
  /** Its own code, for the message about one that never stops. */
  what: string;
}

/** More than any page sets in one step. Past this it is caught in a circle. */
const MOST_TIMERS = 5000;

const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearInterval = globalThis.clearInterval.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const realSetInterval = globalThis.setInterval.bind(globalThis);
const realPerformanceNow = globalThis.performance.now.bind(globalThis.performance);
const RealDate = globalThis.Date;
const startedAt = RealDate.now();

let setBy: () => Timer["by"] = () => null;
/** Says which tab a timer belongs to. One that is behind another tab sets nothing off until it is back. */
export function ownTimers(owner: typeof setBy) {
  setBy = owner;
}

let elapsed = 0;
/** What `performance.now` has beyond `elapsed`: it never goes back, and libraries count on that. */
let behind = 0;
let nextId = 1;
const timers = new Map<number, Timer>();
let installed = false;

const now = () => startedAt + elapsed;

/** The computer's own time, for how long a flow really took and for a hang. */
export const realNow = () => realPerformanceNow();
export const realWait = (ms: number) =>
  new Promise<void>((resolve) => {
    realSetTimeout(resolve, ms);
  });
/** Calls `done` after so long of the computer's own time, unless the function it returns is called first. */
export function realAfter(ms: number, done: () => void) {
  const timer = realSetTimeout(done, ms);
  return () => realClearTimeout(timer);
}
/** Runs again and again in the computer's own time, until the function it returns is called. */
export function realEvery(ms: number, run: () => void) {
  const timer = realSetInterval(run, ms);
  return () => realClearInterval(timer);
}
export const flowElapsed = () => elapsed;

class TimerHandle {
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
  hasRef() {
    return false;
  }
  ref() {
    return this;
  }
  unref() {
    return this;
  }
  [Symbol.toPrimitive]() {
    return this.id;
  }
}

function add(
  handler: TimerHandler,
  wait: number | undefined,
  repeat: boolean,
  values: unknown[],
  by = setBy()
) {
  const id = nextId;
  nextId += 1;
  // At least one: a timer that sets itself again with no wait would hold time still for ever.
  const ms = Math.max(Math.ceil(Number(wait) || 0), 1);
  const run = () => {
    if (isRuntimeFunction(handler)) {
      fromAny<(...args: unknown[]) => void, TimerHandler>(handler)(...values);
    }
  };
  timers.set(id, {
    by,
    due: elapsed + ms,
    every: repeat ? ms : null,
    id,
    run,
    wait: ms,
    what: String(handler).slice(0, 400),
  });
  return new TimerHandle(id);
}

function drop(handle: TimerHandle | number | null | undefined) {
  if (handle !== null && handle !== undefined) {
    timers.delete(Number(handle));
  }
}

function FlowDate(this: Anything, ...values: Anything[]) {
  const args = values.length === 0 ? [now()] : values;
  const date = Reflect.construct(RealDate, args, new.target ?? RealDate);
  return new.target ? date : date.toString();
}

/** What a browser window has under the same names, so that the page and the backend share one time. */
export const clockGlobals = {
  cancelAnimationFrame: drop,
  cancelIdleCallback: drop,
  clearInterval: drop,
  clearTimeout: drop,
  requestAnimationFrame: (run: FrameRequestCallback) =>
    // Nobody's: an animation library draws every tab with one loop.
    Number(add(() => run(elapsed + behind), 16, false, [], null)),
  requestIdleCallback: (run: IdleRequestCallback) =>
    Number(add(() => run({ didTimeout: false, timeRemaining: () => 50 }), 1, false, [])),
  setInterval: (handler: TimerHandler, wait?: number, ...values: unknown[]) =>
    add(handler, wait, true, values),
  setTimeout: (handler: TimerHandler, wait?: number, ...values: unknown[]) =>
    add(handler, wait, false, values),
};

export function installClock() {
  if (installed) {
    return;
  }
  installed = true;
  Object.setPrototypeOf(FlowDate, RealDate);
  FlowDate.prototype = RealDate.prototype;
  Object.assign(FlowDate, { now, parse: RealDate.parse, UTC: RealDate.UTC });
  Object.assign(globalThis, clockGlobals, { Date: FlowDate });
  Object.defineProperty(globalThis.performance, "now", {
    configurable: true,
    value: () => elapsed + behind,
    writable: true,
  });
}

/**
 * Goes to a moment it was before, as each flow starts from the same one. The backend's timers end with
 * the last flow. A library's own stay: cut off, its loop would wait forever for the turn it asked for.
 */
export function resetClock(moment: number) {
  const back = elapsed - moment;
  for (const timer of Array.from(timers.values())) {
    if (timer.by === "backend") {
      timers.delete(timer.id);
    } else {
      timer.due -= back;
    }
  }
  behind += back;
  elapsed = moment;
}

const isHeld = ({ by }: Timer) => by !== null && by !== "backend" && by.isBehind;

function nextTimer(until: number) {
  let next: Timer | null = null;
  for (const timer of timers.values()) {
    if (timer.due <= until && !isHeld(timer) && (next === null || timer.due < next.due)) {
      next = timer;
    }
  }
  return next;
}

/** How long until the next timer, or null when none is set. */
export function timeToNextTimer() {
  const next = nextTimer(Number.POSITIVE_INFINITY);
  return next && Math.max(0, next.due - elapsed);
}

/** Whether something is still to come that was set for this long or less, and does not come again and again. */
export const isSetWithin = (ms: number) =>
  [...timers.values()].some((timer) => timer.every === null && timer.wait <= ms && !isHeld(timer));

/** How many timers there are, and how many there ever were: whether anything was set or ran. */
export const countTimers = () => `${nextId} ${timers.size}`;

/** What the last pages still had in mind is for nobody. A library's loop stays, as in `resetClock`. */
export function forgetTimers() {
  for (const timer of Array.from(timers.values())) {
    if (timer.by !== null) {
      timers.delete(timer.id);
    }
  }
}

/**
 * Lets `ms` pass. After each timer, `rest` lets the page and the backend finish what it started, as
 * they would have long before the next one is due.
 */
export async function passTime(ms: number, rest: () => Promise<void>) {
  // Whole milliseconds, as a clock gives them.
  const until = elapsed + Math.ceil(ms);
  let fired = 0;
  for (let timer = nextTimer(until); timer; timer = nextTimer(until)) {
    elapsed = Math.max(elapsed, timer.due);
    if (timer.every === null) {
      timers.delete(timer.id);
    } else {
      timer.due = elapsed + timer.every;
    }
    fired += 1;
    if (fired > MOST_TIMERS) {
      throw new Error(`The page set ${fired} timers within ${ms} ms. The last one: ${timer.what}`);
    }
    timer.run();
    // biome-ignore lint/performance/noAwaitInLoops: time passes in order.
    await rest();
  }
  elapsed = Math.max(elapsed, until);
}
