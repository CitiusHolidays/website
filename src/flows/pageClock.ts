import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { fromAny } from "@total-typescript/shoehorn";
import { isRuntimeObject } from "@/lib/runtimeValues";
import {
  clockGlobals,
  countTimers,
  flowElapsed,
  forgetTimers,
  isSetWithin,
  ownTimers,
  passTime,
  realNow,
  timeToNextTimer,
} from "./browser/clock";
import { anyOf, isCodeLoading, lateCode, rewrittenModules } from "./browser/pageState";

/**
 * How every walk waits. For a page no time passes while anything goes on: it is drawn, the backend
 * answers, code loads. Only when nothing is left to do does its clock (`browser/clock.ts`) go to the next
 * timer, at once. So a slow computer changes no answer, and no walk sleeps.
 *
 * Every wait in this folder is one of two questions:
 * - `comes`: something has to come. It fails when the page has nothing left to do and it is not there.
 * - `settle`: nothing more comes by itself. Then what is not there does not come, and was not sent.
 */
const { clearImmediate, clearTimeout, setImmediate, setTimeout } = globalThis;

/** What the app itself does this soon belongs to the step before. A longer one is a reminder or a poll. */
const SOON_MS = 250;
/** Something that has to come is given this much of the page's time, for what is held or comes in turns. */
const PATIENCE_MS = 5000;
/** A page that draws frame after frame is as still as it will be. */
const MOST_FRAMES = 200;
/** Each turn lets every answer that is there go as far as it can. */
const QUIET_TURNS = 3;

/** Whose timers they are: a walk has one page, which is never behind another tab. */
const PAGE = { isBehind: false };
let isInstalled = false;
/** Work outside the page's own timers, by its name: what the backend does, and sums of a file. */
const underWay = new Map<number, string>();
let immediates = 0;
/** Goes up with everything that happens, so that two turns can tell whether something did. */
let happened = 0;

function begin(what: string) {
  happened += 1;
  const id = happened;
  underWay.set(id, what);
  return () => {
    underWay.delete(id);
    happened += 1;
  };
}

/** Counts a piece of work until it is done. */
export function coming<Result>(work: Promise<Result>, what: string): Promise<Result> {
  const end = begin(what);
  work.then(end, end);
  return work;
}

/** Milliseconds of the computer's own time, and not the same each time, so that answers swap places. */
const HELD_MS = [0, 10, 2, 40, 5];
let held = 0;
let isSlow = false;
/** From now on this process answers late. */
export const answerLate = () => {
  isSlow = true;
};
/**
 * `test:flows --slow` holds back every answer of the backend and every piece of code that loads late, as
 * a computer does that is busy with something else. No walk may answer differently for it.
 */
export function heldBack<Result>(answer: Promise<Result>): Promise<Result> {
  if (!isSlow) {
    return answer;
  }
  held += 1;
  const wait = HELD_MS[held % HELD_MS.length] ?? 0;
  const later = () => new Promise<void>((resolve) => setTimeout(resolve, wait));
  return answer.finally(later);
}

let isInBackendCall = () => false;
/** Says whether the code that asks runs inside a backend function, and not in a page. */
export function tellBackendApart(answer: () => boolean) {
  isInBackendCall = answer;
}

type Work = (...args: unknown[]) => void;

/**
 * What the backend sets for soon goes by the computer's clock: a function that waits for it holds up the
 * page, whose time stands still meanwhile. What it schedules for later comes when the page gets there.
 */
function setBackendTimeout(work: Work, wait: number, args: readonly unknown[]) {
  if (wait > SOON_MS) {
    return clockGlobals.setTimeout(work, wait, ...args);
  }
  const end = begin("a timer of the backend");
  const timer = setTimeout(() => {
    try {
      work(...args);
    } finally {
      end();
    }
  }, wait);
  ends.set(timer, end);
  timer.unref();
  return timer;
}
interface Scheduler {
  add: (running: Promise<void>) => void;
}
/**
 * convex-test starts what was scheduled in a timer that says nothing of when it ends, and keeps its own
 * list of what runs. Each backend is met here before it starts the first, and its list is counted.
 */
function countScheduledFunctions() {
  const met = new WeakSet<Scheduler>();
  const count = (scheduler: Scheduler) => {
    met.add(scheduler);
    const { add } = scheduler;
    scheduler.add = (running) => {
      add.call(scheduler, running);
      // A fault of it goes on to whoever hears of those that nobody caught.
      running.finally(begin("what the backend scheduled"));
    };
  };
  const { run } = AsyncLocalStorage.prototype;
  function counted<Store, Result, Args extends unknown[]>(
    this: AsyncLocalStorage<Store>,
    store: Store,
    work: (...args: Args) => Result,
    ...args: Args
  ) {
    if (isRuntimeObject(store) && "components" in store && "scheduler" in store) {
      const scheduler = fromAny<Scheduler, unknown>(store.scheduler);
      if (!met.has(scheduler)) {
        count(scheduler);
      }
    }
    return run.call(this, store, () => work(...args));
  }
  AsyncLocalStorage.prototype.run = fromAny<typeof run, unknown>(counted);
}

/** By what a timer or an immediate of the computer is known: what to do when it is called off. */
const ends = new WeakMap<object, () => void>();
type TimerLike = Parameters<typeof clearImmediate>[0] | Parameters<typeof clearTimeout>[0];
const endOf = (handle?: TimerLike) => (isRuntimeObject(handle) ? ends.get(handle) : undefined);

const page = {
  clearImmediate: (handle?: Parameters<typeof clearImmediate>[0]) => {
    endOf(handle)?.();
    clearImmediate(handle);
  },
  clearTimeout: (handle?: Parameters<typeof clearTimeout>[0]) => {
    const end = endOf(handle);
    if (end) {
      end();
      clearTimeout(handle);
    } else {
      clockGlobals.clearTimeout(fromAny(handle));
    }
  },
  setImmediate: (work: Work, ...args: unknown[]) => {
    immediates += 1;
    happened += 1;
    let isDone = false;
    const end = () => {
      immediates -= isDone ? 0 : 1;
      isDone = true;
    };
    const handle = setImmediate(() => {
      end();
      work(...args);
    });
    ends.set(handle, end);
    return handle;
  },
  setTimeout: (work: Work, wait = 0, ...args: unknown[]) =>
    isInBackendCall()
      ? setBackendTimeout(work, Number(wait) || 0, args)
      : clockGlobals.setTimeout(work, wait, ...args),
};

/** A worker of the page runs on another thread, so it is counted from a question to its answer. */
function countedWorker(Real: typeof Worker) {
  return class CountedWorker extends Real {
    readonly #ends: Array<() => void> = [];
    constructor(...given: ConstructorParameters<typeof Worker>) {
      super(...given);
      for (const answer of ["message", "messageerror", "error"]) {
        this.addEventListener(answer, () => this.#ends.pop()?.());
      }
    }
    override postMessage(...given: unknown[]) {
      this.#ends.push(begin("a worker of the page"));
      fromAny<Work, unknown>(super.postMessage).apply(this, given);
    }
    override terminate() {
      for (const end of this.#ends.splice(0)) {
        end();
      }
      return super.terminate();
    }
  };
}

const PDF_CODE = /node_modules\/pdfjs-dist\/build\/pdf\.mjs$/;
const LATE_IN_PDF = /import\((?:\s*\/\*[^*]*\*\/)*\s*this\.workerSrc\)/;

/** Every `import()` of the app is counted, so that a page is not taken for still while code loads. */
function countLateCode() {
  Object.assign(globalThis, {
    __lateCode: (code: Promise<unknown>) => lateCode(heldBack(code)),
  });
  if (!("Bun" in globalThis)) {
    // `vitest.flows.config.mts` marks them there.
    return;
  }
  const late = rewrittenModules(process.cwd(), { onlyLate: true });
  globalThis.Bun.plugin({
    name: "late code",
    setup(build) {
      build.onLoad({ filter: anyOf(late.keys()) }, ({ path }) => {
        const module = late.get(path);
        if (!module) {
          throw new Error(`${path} was not read before it was loaded`);
        }
        return {
          ...module,
          contents: module.contents.replaceAll(
            "__lateCode(import(",
            "globalThis.__lateCode(import("
          ),
        };
      });
      build.onLoad({ filter: PDF_CODE }, ({ path }) => ({
        contents: readFileSync(path, "utf8").replace(
          LATE_IN_PDF,
          "globalThis.__lateCode(import(this.workerSrc))"
        ),
        loader: "js",
      }));
    },
  });
}

/** React asks each document for it a single time, with the first page, and never calls it off. */
const ONCE_FOR_GOOD = "selectionchange";
const SPACES = /\s+/g;
const SAID = 160;
/** What a page of this walk still listened to when it was gone. */
const leftBehind = new Set<string>();
interface Listening {
  /** Ends what was set only to hear when it is over. */
  end: AbortController;
  listener: EventListenerOrEventListenerObject;
  stop: () => void;
  type: string;
}
/** What listens on the window and its document, which every page of this process shares. */
const listening = new Set<Listening>();
function noteListeners(place: Document | Window) {
  const { addEventListener, removeEventListener } = place;
  const forget = (type: string, listener: EventListenerOrEventListenerObject) => {
    for (const one of listening) {
      if (one.type === type && one.listener === listener) {
        listening.delete(one);
        one.end.abort();
      }
    }
  };
  place.addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    how?: AddEventListenerOptions | boolean
  ) => {
    addEventListener.call(place, type, listener, how);
    forget(type, listener);
    const end = new AbortController();
    const stop = () => removeEventListener.call(place, type, listener, how);
    listening.add({ end, listener, stop, type });
    if (isRuntimeObject(how)) {
      const ended = () => forget(type, listener);
      how.signal?.addEventListener("abort", ended, { signal: end.signal });
      if (how.once) {
        addEventListener.call(place, type, ended);
        end.signal.addEventListener("abort", () => removeEventListener.call(place, type, ended));
      }
    }
  };
  place.removeEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    how?: EventListenerOptions | boolean
  ) => {
    forget(type, listener);
    removeEventListener.call(place, type, listener, how);
  };
}

/** Takes over the clock of this process. The walks' worker does it before it loads React or the app. */
export function installPageClock() {
  if (isInstalled) {
    return;
  }
  isInstalled = true;
  ownTimers(() => PAGE);
  for (const place of [globalThis, globalThis.window]) {
    Object.assign(place, clockGlobals, page);
  }
  Object.defineProperty(performance, "now", {
    configurable: true,
    value: flowElapsed,
    writable: true,
  });
  const { digest } = crypto.subtle;
  Object.assign(crypto.subtle, {
    digest: (...given: Parameters<typeof digest>) =>
      coming(digest.apply(crypto.subtle, given), "a sum"),
  });
  const { arrayBuffer } = Blob.prototype;
  Blob.prototype.arrayBuffer = function read(this: Blob) {
    return coming(arrayBuffer.call(this), "a file");
  };
  if ("Worker" in globalThis) {
    globalThis.Worker = countedWorker(globalThis.Worker);
  }
  countLateCode();
  countScheduledFunctions();
  noteListeners(globalThis.window);
  noteListeners(globalThis.document);
}

const isBusy = () => underWay.size > 0 || immediates > 0 || isCodeLoading();
/** After so many looks in vain the next ones come less often: looking is work too, and hides a standstill. */
const LOOKS_IN_VAIN = 500;
const SELDOM_MS = 25;
/** One turn of this process. While something outside it is under way, it may rest. */
const turn = (inVain: number) =>
  new Promise<void>((resolve) => {
    if (underWay.size > 0 || isCodeLoading()) {
      setTimeout(resolve, inVain > LOOKS_IN_VAIN ? SELDOM_MS : 1);
    } else {
      setImmediate(resolve);
    }
  });

/** So long without work of its own, this process waits for something that never comes. */
const HANG_MS = 15_000;
/** A process that uses less of a moment than this is waiting. One that is starved uses all it gets. */
export const STANDSTILL = 0.02;
/** Milliseconds this process has worked. */
export const worked = () => {
  const { system, user } = process.cpuUsage();
  return (system + user) / 1000;
};
/**
 * Ends a walk in which an answer never comes, and names it. It decides nothing else: time counts only
 * while nothing happens and this process hardly works, so a busy computer does not bring it about.
 */
function watchStandstill() {
  let since = 0;
  let before = 0;
  return (isMoving: boolean) => {
    if (isMoving || since === 0) {
      since = realNow();
      before = worked();
      return;
    }
    const passed = realNow() - since;
    if (passed > HANG_MS && worked() - before < passed * STANDSTILL) {
      const names = [...underWay.values(), ...(isCodeLoading() ? ["code of the app"] : [])];
      throw new Error(`The page waits for an answer that never comes: ${names.join(", ")}`);
    }
  };
}

/** Until nothing is left to do but wait for a timer. `look` is asked after each turn and can end it. */
async function rest(look?: () => boolean) {
  const standstill = watchStandstill();
  let inVain = 0;
  for (let quiet = 0; quiet < QUIET_TURNS; ) {
    if (look?.()) {
      return true;
    }
    const before = `${happened} ${countTimers()}`;
    // biome-ignore lint/performance/noAwaitInLoops: one turn after another
    await turn(inVain);
    const isMoving = `${happened} ${countTimers()}` !== before;
    inVain = isMoving ? 0 : inVain + 1;
    quiet = isBusy() || isMoving ? 0 : quiet + 1;
    standstill(isMoving);
  }
  return look?.() ?? false;
}
const restAll = async () => {
  await rest();
};

/** Goes to the next timer that is due by `end`, and says whether there was one. */
async function goOn(end: number) {
  const wait = timeToNextTimer();
  if (wait === null || flowElapsed() + wait > end) {
    return false;
  }
  await passTime(wait, restAll);
  return true;
}

/** Nothing more comes by itself: no answer, no code, and nothing that was set for so long or less. */
export async function settle(within = SOON_MS) {
  await rest();
  for (let frame = 0; frame < MOST_FRAMES && isSetWithin(within); frame += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one timer can set the next
    await goOn(Number.POSITIVE_INFINITY);
  }
}

/** So much time goes by on the page, with all that is due in it. */
export async function pass(ms: number) {
  await rest();
  await passTime(ms, restAll);
}

/**
 * Gives what `find` finds as soon as it is there. Null when it never comes: the page has done all there
 * was to do, also what it had set for the next `patience` milliseconds of its own time.
 */
export async function comes<Found>(find: () => Found | undefined, patience = PATIENCE_MS) {
  const end = flowElapsed() + patience;
  let found: Found | undefined;
  const look = () => {
    found = find();
    return Boolean(found);
  };
  let goesOn = true;
  while (goesOn) {
    // biome-ignore lint/performance/noAwaitInLoops: one timer after another
    goesOn = !(await rest(look)) && (await goOn(end));
  }
  return found ?? null;
}

/** As `comes`, for what has to be asked of the backend itself. Gives what it said last. */
export async function comesTo<Found>(
  read: () => Promise<Found>,
  isIt: (found: Found) => boolean,
  patience = PATIENCE_MS
) {
  const end = flowElapsed() + patience;
  await rest();
  let found = await read();
  // biome-ignore lint/performance/noAwaitInLoops: one timer after another
  while (!isIt(found) && (await goOn(end))) {
    found = await read();
  }
  return found;
}

/** The pages that are open, each with what closes it. */
const pages = new Set<() => void>();
/** Gives a page one way to close, for its walk and for the end of one that stopped halfway. */
export function openedPage(close: () => void) {
  const closeOnce = () => {
    if (pages.delete(closeOnce)) {
      close();
    }
  };
  pages.add(closeOnce);
  return closeOnce;
}

/** What the last pages still had in mind is for nobody, and would keep them in memory. */
function forgetLastPage() {
  forgetTimers();
  for (const one of listening) {
    const { listener, stop, type } = one;
    if (type !== ONCE_FOR_GOOD) {
      // Named, and then gone: the next walk is not to answer for it.
      stop();
      listening.delete(one);
      leftBehind.add(`${type}: ${String(listener).replaceAll(SPACES, " ").slice(0, SAID)}`);
    }
  }
}

/**
 * After the last page has closed, before the next one opens. The app remembers across pages that a record
 * is closing or that Back is being undone, until a timer ends that, so what was set soon still comes.
 */
export async function lastPageIsOver() {
  if (pages.size === 0) {
    await pass(PATIENCE_MS);
    forgetLastPage();
  }
}

const MOST_LATE_FAULTS = 10;
/**
 * A walk is over. Its pages have answered what was asked, and none of them stays. Gives what is this
 * walk's fault and came to light only now: what its page threw late, an answer that never came, and what
 * it left on the window, which all walks share.
 */
export async function endOfWalk() {
  const faults: string[] = [];
  /** Does this until it is done without a fault, so that one timer does not hide the next. */
  const finish = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (caught) {
      faults.push(`After its last step: ${caught instanceof Error ? caught.message : caught}`);
      // What never answers is given up, or the next walk waits for it as well.
      underWay.clear();
      if (faults.length < MOST_LATE_FAULTS) {
        await finish(work);
      }
    }
  };
  await finish(restAll);
  for (const close of pages) {
    close();
  }
  await finish(() => pass(PATIENCE_MS));
  forgetLastPage();
  if (leftBehind.size > 0) {
    faults.push(
      `Its page has gone and still listens on the window, for the next walk: ${[...leftBehind].join("; ")}`
    );
    leftBehind.clear();
  }
  return faults;
}
