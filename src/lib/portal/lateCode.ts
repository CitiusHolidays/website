type LateState<T> =
  | { code: T; outdated?: undefined; status: "ready" }
  /** `outdated`: a new version came out while this page was open, and the file is gone. */
  | { code?: undefined; outdated: boolean; status: "failed" }
  | { code?: undefined; outdated?: undefined; status: "waiting" };

/** Code that is not needed to open a page. It downloads once, before it is used whenever that is possible. */
export interface LateCode<T> {
  /** Starts the download without needing it yet. If that fails, the first use tries again. */
  ahead: () => Promise<void>;
  /** The code itself, for work that waits anyway. Fails with what the person can do about it. */
  load: () => Promise<T>;
  /** Starts the download, or joins the one under way, and says whether it came. After a failure this is "Try again". */
  need: () => Promise<boolean>;
  read: () => LateState<T>;
  subscribe: (onChange: () => void) => () => void;
}

const WAITING: LateState<never> = { status: "waiting" };
const FAILED: LateState<never> = { outdated: false, status: "failed" };
const OUTDATED: LateState<never> = { outdated: true, status: "failed" };

/**
 * A second try failed while the server does answer: the file itself is gone, because a new version
 * came out while this page was open. Only the page loaded anew can go on.
 */
async function newVersionIsOut() {
  try {
    const { ok } = await fetch("/robots.txt", { cache: "no-store", method: "HEAD" });
    return ok;
  } catch {
    return false;
  }
}

export function lateCode<T>(load: () => Promise<T>): LateCode<T> {
  const listeners = new Set<() => void>();
  let state: LateState<T> = WAITING;
  let running: Promise<void> | null = null;
  let needed = false;

  const become = (next: LateState<T>) => {
    if (state !== next) {
      state = next;
      for (const listener of listeners) {
        listener();
      }
    }
  };
  let failedBefore = false;
  const fail = async () => {
    const outdated = failedBefore && (await newVersionIsOut());
    // Someone may still be reading the last failure: a silent try does not take it away.
    if (needed || state.status === "failed") {
      failedBefore = true;
      become(outdated ? OUTDATED : FAILED);
    }
  };
  const start = () => {
    if (state.status !== "ready") {
      running ??= load()
        .then((code) => become({ code, status: "ready" }), fail)
        .finally(() => {
          running = null;
          needed = false;
        });
    }
    return running ?? Promise.resolve();
  };

  const need = () => {
    needed = true;
    if (state.status === "failed") {
      become(WAITING);
    }
    return start().then(() => state.status === "ready");
  };

  return {
    ahead: start,
    load: async () => {
      await need();
      if (state.status !== "ready") {
        throw new Error(
          state.outdated
            ? "Citius Connect was updated. Copy what you typed, then reload the page to save it."
            : "This could not be loaded. Check your connection and try again."
        );
      }
      return state.code;
    },
    need,
    read: () => state,
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
  };
}

type NavigatorConnection = Navigator & { connection?: { saveData?: boolean } };

/** The person asked their browser to save data: nothing is downloaded before it is used. */
export function browserSavesData() {
  // SAFETY: the Network Information API is optional, so every field is read as possibly absent.
  return (navigator as NavigatorConnection).connection?.saveData === true;
}

/** For a control that uses late code: pointing at it, focusing it or touching it is intent to use it. */
export function fetchOnIntent({ ahead }: Pick<LateCode<never>, "ahead">) {
  const fetch = () => {
    if (!browserSavesData()) {
      ahead();
    }
  };
  return { onFocus: fetch, onPointerEnter: fetch, onTouchStart: fetch };
}

/** How long a page has been open before it fetches ahead: its own rows and pictures go first. */
const QUIET_AFTER_MS = 2000;
const quietQueue: (() => Promise<void>)[] = [];
let quietRunning = false;

function whenIdle(run: () => void) {
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(run);
  } else {
    setTimeout(run, 1);
  }
}

/** One at a time, each in an idle moment, so a click is never behind this. */
function runQuietQueue() {
  const next = quietQueue.shift();
  quietRunning = next !== undefined;
  if (next) {
    whenIdle(() => next().then(runQuietQueue));
  }
}

/** What a page's own controls open comes this long after its list. */
const AFTER_LIST_MS = 500;
interface WaitingPart {
  leaving: () => void;
  listShown: () => void;
}
const waitingParts = new Set<WaitingPart>();

/** The first rows are on screen: from here a person can press things. */
export function listShows() {
  for (const part of waitingParts) {
    part.listShown();
  }
}

/** Another page was asked for: it goes first. What is still needed then waits for the quiet page again. */
export function pageIsLeaving() {
  for (const part of waitingParts) {
    part.leaving();
  }
}

/**
 * Fetches ahead once the page is quiet, or `withList` shortly after its list shows. Those parts are
 * small and most of their wait is the way to the server, so they come together. Gives back what stops it.
 */
export function fetchWhenQuiet(late: Pick<LateCode<never>, "ahead">, { withList = false } = {}) {
  if (browserSavesData()) {
    return () => undefined;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startAfter = (wait: number, start: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      waitingParts.delete(part);
      start();
    }, wait);
  };
  const whenQuiet = () =>
    startAfter(QUIET_AFTER_MS, () => {
      quietQueue.push(late.ahead);
      if (!quietRunning) {
        runQuietQueue();
      }
    });
  const part: WaitingPart = {
    leaving: whenQuiet,
    listShown: () => {
      part.listShown = () => undefined;
      startAfter(AFTER_LIST_MS, () => whenIdle(late.ahead));
    },
  };
  whenQuiet();
  if (withList) {
    waitingParts.add(part);
  }
  return () => {
    clearTimeout(timer);
    waitingParts.delete(part);
  };
}
