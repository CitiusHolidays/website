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

/** Long enough for a file to start downloading. */
const DOWNLOAD_MS = 2000;
/** A traversal that never arrives must not leave the address held. */
const RETURN_TIMEOUT_MS = 500;

const guards = new Set<LeaveGuard>();

interface OpenLayer {
  /** What Back and Forward do while this is in front. Null: they step through history, which closes it. */
  back: (() => void) | null;
  /** Closes a side panel, asking first where that would lose something. Only panels have it. */
  leave?: () => void;
}

/** Everything open over the page (side panels, quick search, the file preview), the front one last. */
const layers: OpenLayer[] = [];
/** The page that each of them was opened on. */
const openedOn = new WeakMap<OpenLayer, string>();
/** What to do once a panel has closed, while it asks whether it may. */
let afterPanel: { layer: OpenLayer; move: () => void } | null = null;
/**
 * The address the person agreed to leave for, until they are there. It ends with the next step through
 * history, wherever that leads, when the address is reached, and when the person works on.
 */
let agreed: URL | null = null;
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

/** Null: the page itself goes away, which a browser does not say the address of. */
const isAgreed = (to: URL | null) => agreed !== null && (!to || to.href === agreed.href);
const endAgreement = () => {
  agreed = null;
};

/** What a person fills in or chooses. A list opens outside its form, so it is known by its role. */
const CHOICES = '[role="option"], [role="checkbox"], [role="radio"], [role="switch"]';

/** A list takes a choice by the keyboard without a click. Tab only passes by. */
export const isChoosing = ({ key, target }: { key?: string; target: EventTarget | null }) =>
  key !== "Tab" && target instanceof window.Element && target.closest(CHOICES) !== null;
const endOnChoice = (event: Event) => {
  if (isChoosing(event)) {
    endAgreement();
  }
};

const guardsAgainst = (to: URL | null) =>
  [...guards].reverse().filter((guard) => guard.check(to) !== "go");

/** The guard whose work this move would lose; the one opened last answers. */
const guardAgainst = (to: URL | null) => guardsAgainst(to).at(0);

/**
 * Back and Forward belong to what is in front. A panel closes, and may ask first; the page stays. A form
 * that a link opened goes with its page, so a step within that page would leave it standing: it closes too.
 */
function guardAgainstStep(to: URL): LeaveGuard | undefined {
  const front = layers.at(-1);
  const staysOnPage = front && openedOn.get(front) === to.pathname;
  const close = front?.back ?? (staysOnPage ? front.leave : undefined);
  return close
    ? { ask: () => close(), check: () => "ask", discard: () => undefined }
    : guardAgainst(to);
}

function askFirst(guard: LeaveGuard, to: URL | null, move: () => void) {
  if (guard.check(to) === "ask") {
    guard.ask(() => {
      agreed = to;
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
  downloadUntil = Date.now() + DOWNLOAD_MS;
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
  const guard = isAgreed(to) ? undefined : guardAgainstStep(to);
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
  const to = new URL(window.location.href);
  const guard = isAgreed(to) ? undefined : guardAgainstStep(to);
  endAgreement();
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
    const to = new URL(window.location.href);
    undoing = !isAgreed(to) && Boolean(guardAgainstStep(to));
  } else if (navigationType === "push" && isAgreed(new URL(window.location.href))) {
    endAgreement();
  }
}

function holdUnload(event: BeforeUnloadEvent) {
  if (!isAgreed(null) && Date.now() > downloadUntil && guardAgainst(null)) {
    event.preventDefault();
  }
}

const watching = () => guards.size > 0 || layers.length > 0;

function watchAddress() {
  if (!watching()) {
    window.addEventListener("click", holdLink, true);
    window.addEventListener("popstate", holdHistory, true);
    window.addEventListener("beforeunload", holdUnload);
    browserNavigation()?.addEventListener("navigate", holdTraversal);
    browserNavigation()?.addEventListener("currententrychange", noteEntry);
    window.document.addEventListener("input", endAgreement, true);
    window.document.addEventListener("click", endOnChoice, true);
    window.document.addEventListener("keydown", endOnChoice, true);
  }
}

function stopWatchingAddress() {
  if (!watching()) {
    window.removeEventListener("click", holdLink, true);
    window.removeEventListener("popstate", holdHistory, true);
    window.removeEventListener("beforeunload", holdUnload);
    browserNavigation()?.removeEventListener("navigate", holdTraversal);
    browserNavigation()?.removeEventListener("currententrychange", noteEntry);
    window.document.removeEventListener("input", endAgreement, true);
    window.document.removeEventListener("click", endOnChoice, true);
    window.document.removeEventListener("keydown", endOnChoice, true);
    endAgreement();
    undoing = false;
  }
}

/** Keeps the page until `guard` allows leaving it. Returns the function that stops it. */
export function guardPageLeave(guard: LeaveGuard) {
  watchAddress();
  guards.add(guard);
  return () => {
    guards.delete(guard);
    stopWatchingAddress();
  };
}

/** Puts something in front of all that is open. `isFront` says whether Escape is for it too. */
export function openLayer(layer: OpenLayer) {
  watchAddress();
  openedOn.set(layer, window.location.pathname);
  // A panel lies under quick search and the file preview, also when it comes after them.
  const topPanel = layers.filter(({ leave }) => leave).at(-1);
  const overPanels = topPanel ? layers.indexOf(topPanel) + 1 : 0;
  layers.splice(layer.leave ? overPanels : layers.length, 0, layer);
  return {
    isFront: () => layers.at(-1) === layer,
    remove: () => {
      layers.splice(layers.lastIndexOf(layer), 1);
      stopWatchingAddress();
      if (afterPanel?.layer === layer) {
        const { move } = afterPanel;
        afterPanel = null;
        setTimeout(() => leavePanelFor(move), 0);
      }
    },
  };
}

/** Whether what lies in front is the page or a side panel. A file preview or quick search is neither. */
export function isPanelInFront() {
  const front = layers.at(-1);
  return !front || front.leave !== undefined;
}

/**
 * Runs `move` once no side panel is open, for a command that opens a form of its own or changes the page.
 * Each open panel closes first, and asks where something typed would be lost.
 */
export function leavePanelFor(move: () => void) {
  const layer = layers.filter(({ leave }) => leave).at(-1);
  if (!layer) {
    move();
    return;
  }
  afterPanel = { layer, move };
  layer.leave?.();
}

/** The panel stays open: what waited for it to close is off. */
export function stayInPanel() {
  afterPanel = null;
}
