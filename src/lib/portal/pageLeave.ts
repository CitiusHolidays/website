/**
 * Asks before a move to another address loses work that is not saved: a link, Back or Forward, the
 * command window, a notification, and reloading or closing the tab.
 */

export interface LeaveGuard {
  /** Asks the person, and runs `move` when they choose to lose the work. */
  ask: (move: () => void) => void;
  /** Whether going to `to` loses work here. Null: the page itself goes away. "wait": say nothing, stay. */
  check: (to: URL | null) => "ask" | "go" | "wait";
  /** Drops the work here, as the person agreed. The page may be kept and shown again later. */
  discard: () => void;
}

interface NavigationEntryChange extends Event {
  from?: { index?: number };
  navigationType?: string | null;
}

interface NavigateRequest extends Event {
  destination?: { key?: string; url?: string };
  navigationType?: string;
}

type WindowWithNavigation = Window & {
  navigation?: EventTarget & {
    currentEntry?: { index?: number } | null;
    traverseTo?: (key: string) => void;
  };
};

/** Long enough for the move the person agreed to: a full page load, or a step through history. */
const AGREED_MS = 2000;
/** A traversal that never arrives must not leave the address held. */
const RETURN_TIMEOUT_MS = 500;

const guards = new Set<LeaveGuard>();
let agreedUntil = 0;
let downloadUntil = 0;
let clickingAgain = false;
/** Set while the browser goes back to the entry that Back or Forward left. */
let returning: { finish: () => void; home: number | null } | null = null;
/** Where the last Back or Forward started, and whether it is about to be undone. */
let leftIndex: number | null = null;
let undoing = false;

function browserNavigation() {
  // SAFETY: the Navigation API is optional, so every field is read as possibly absent.
  return (window as WindowWithNavigation).navigation;
}

const entryIndex = () => browserNavigation()?.currentEntry?.index ?? null;

const guardsAgainst = (to: URL | null) =>
  [...guards].reverse().filter((guard) => guard.check(to) !== "go");

/** The guard whose work this move would lose; the one opened last answers. */
const guardAgainst = (to: URL | null) => guardsAgainst(to).at(0);

function askFirst(guard: LeaveGuard, to: URL | null, move: () => void) {
  if (guard.check(to) === "ask") {
    guard.ask(() => {
      agreedUntil = Date.now() + AGREED_MS;
      for (const { discard } of guardsAgainst(to)) {
        discard();
      }
      move();
    });
  }
}

/** Runs a move to `href`, asking first when it would lose work that is not saved. */
export function leavePageFor(href: string, move: () => void) {
  const to = new URL(href, window.location.href);
  const guard = guardAgainst(to);
  if (guard) {
    askFirst(guard, to, move);
  } else {
    move();
  }
}

/** A file is about to download through the address bar: the page stays, so nothing is asked. */
export function expectDownload() {
  downloadUntil = Date.now() + AGREED_MS;
}

/** True while the address bar briefly shows where Back would have gone. */
export function isReturningToPage() {
  return undoing || returning !== null;
}

/** The page this click on a link would open here, or null when the page stays. */
function pageOpenedBy(event: MouseEvent, anchor: HTMLAnchorElement) {
  const elsewhere =
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    anchor.hasAttribute("download") ||
    (anchor.target !== "" && anchor.target !== "_self");
  if (elsewhere || !anchor.href) {
    return null;
  }
  const to = new URL(anchor.href);
  // Files open in the viewer. Another site is a full load, which the browser asks about.
  return to.origin === window.location.origin && !to.pathname.startsWith("/api/") ? to : null;
}

function holdLink(event: MouseEvent) {
  const anchor = event.target instanceof Element ? event.target.closest("a") : null;
  if (clickingAgain || !(anchor instanceof window.HTMLAnchorElement)) {
    return;
  }
  const to = pageOpenedBy(event, anchor);
  const guard = to && guardAgainst(to);
  if (!guard) {
    return;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  askFirst(guard, to, () => {
    if (!anchor.isConnected) {
      window.location.assign(to);
      return;
    }
    clickingAgain = true;
    anchor.click();
    clickingAgain = false;
  });
}

function goHome(home: number | null) {
  const here = entryIndex();
  window.history.go(home === null || here === null ? 1 : home - here);
}

/** Refuses Back and Forward before they happen, where the browser lets a page do that. */
function holdTraversal(event: Event) {
  // SAFETY: the browser sends this event with these fields; both are read as possibly absent.
  const { destination, navigationType } = event as NavigateRequest;
  const { key, url } = destination ?? {};
  if (navigationType !== "traverse" || !(event.cancelable && key && url) || returning) {
    return;
  }
  const to = new URL(url);
  const guard = Date.now() < agreedUntil ? undefined : guardAgainst(to);
  if (guard) {
    event.preventDefault();
    askFirst(guard, to, () => browserNavigation()?.traverseTo?.(key));
  }
}

/** Back or Forward has already happened: go to the entry it left, then ask. */
function holdHistory(event: PopStateEvent) {
  if (returning) {
    event.stopImmediatePropagation();
    const { finish, home } = returning;
    if (home === null || home === entryIndex()) {
      finish();
    } else {
      goHome(home);
    }
    return;
  }
  undoing = false;
  if (Date.now() < agreedUntil) {
    agreedUntil = 0;
    return;
  }
  const to = new URL(window.location.href);
  const guard = guardAgainst(to);
  if (!guard) {
    return;
  }
  event.stopImmediatePropagation();
  const home = leftIndex;
  const here = entryIndex();
  const steps = home === null || here === null ? -1 : here - home;
  const finish = () => {
    clearTimeout(timer);
    returning = null;
    askFirst(guard, to, () => window.history.go(steps));
  };
  const timer = setTimeout(finish, RETURN_TIMEOUT_MS);
  returning = { finish, home };
  goHome(home);
}

function noteEntry(event: Event) {
  // SAFETY: the browser sends this event with these fields; both are read as possibly absent.
  const { from, navigationType } = event as NavigationEntryChange;
  if (navigationType === "traverse" && !returning) {
    leftIndex = from?.index ?? null;
    // The router may render before `popstate` gets here; the record must stay open meanwhile.
    undoing = Date.now() >= agreedUntil && Boolean(guardAgainst(new URL(window.location.href)));
  }
}

function holdUnload(event: BeforeUnloadEvent) {
  if (Date.now() > Math.max(agreedUntil, downloadUntil) && guardAgainst(null)) {
    event.preventDefault();
  }
}

/** Keeps the page until `guard` allows leaving it. Returns the function that stops it. */
export function guardPageLeave(guard: LeaveGuard) {
  if (guards.size === 0) {
    window.addEventListener("click", holdLink, true);
    window.addEventListener("popstate", holdHistory, true);
    window.addEventListener("beforeunload", holdUnload);
    browserNavigation()?.addEventListener("navigate", holdTraversal);
    browserNavigation()?.addEventListener("currententrychange", noteEntry);
  }
  guards.add(guard);
  return () => {
    guards.delete(guard);
    if (guards.size === 0) {
      window.removeEventListener("click", holdLink, true);
      window.removeEventListener("popstate", holdHistory, true);
      window.removeEventListener("beforeunload", holdUnload);
      browserNavigation()?.removeEventListener("navigate", holdTraversal);
      browserNavigation()?.removeEventListener("currententrychange", noteEntry);
      undoing = false;
    }
  };
}
