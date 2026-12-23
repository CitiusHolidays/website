import type { DueSoonAnswer } from "./portalNavDueSoon";

/** What the last read brought, and for whom. */
export interface DueSoonHeld {
  answer?: DueSoonAnswer;
  /** The last read did not arrive. `answer` is then the one before it. */
  failed: boolean;
  viewer: null | string;
}

interface DueSoonReader {
  day: string;
  read: (day: string) => Promise<DueSoonAnswer>;
  /** Who is signed in and what they may see. Another viewer never gets this one's rows. */
  viewer: string;
}

const DUE_SOON_KEPT_MS = 5 * 60_000;
/** For a page that never says its content is there, or takes long to. */
const PAGE_WAIT_MS = 2000;
/** For a list that never shows, such as one this person may not open. */
const LIST_WAIT_MS = 10_000;

const listeners = new Set<() => void>();
let held: DueSoonHeld = { failed: false, viewer: null };
/** The section, while it is on screen. The rows outlive it: a closed menu or panel removes it. */
let reader: DueSoonReader | null = null;
let day = "";
let due = true;
let running: null | symbol = null;
let readAt = 0;
let pageReady = false;
let shownPage: null | string = null;
let openPage: null | string = null;
let pageTimer: ReturnType<typeof setTimeout> | undefined;

function publish(next: DueSoonHeld) {
  held = next;
  for (const listener of listeners) {
    listener();
  }
}

function readWhenDue() {
  if (!(reader && due && pageReady) || running || document.visibilityState === "hidden") {
    return;
  }
  const run = Symbol("due soon");
  const { viewer } = reader;
  due = false;
  running = run;
  readAt = Date.now();
  reader.read(reader.day).then(
    (answer) => {
      if (running === run) {
        running = null;
        publish({ answer, failed: false, viewer });
        // A save may have landed while this was on its way.
        readWhenDue();
      }
    },
    () => {
      if (running === run) {
        running = null;
        due = true;
        publish({ ...held, failed: true });
      }
    }
  );
}

export function subscribeDueSoon(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const dueSoonHeld = () => held;

/** The section is on screen for `next.viewer`. Returns what to call when it leaves. */
export function showDueSoon(next: DueSoonReader) {
  if (held.viewer !== next.viewer) {
    running = null;
    due = true;
    publish({ failed: false, viewer: next.viewer });
  } else if (day !== next.day) {
    due = true;
  }
  ({ day } = next);
  reader = next;
  readWhenDue();
  return () => {
    if (reader === next) {
      reader = null;
    }
  };
}

/** A record the list can show was saved. */
export function dueSoonChanged() {
  due = true;
  readWhenDue();
}

/** The person is back in the tab or window. */
export function returnToDueSoon() {
  if (Date.now() - readAt >= DUE_SOON_KEPT_MS) {
    due = true;
  }
  readWhenDue();
}

function finishPageWait() {
  clearTimeout(pageTimer);
  pageReady = true;
  readWhenDue();
}

/** The content of `page` is on screen: its measured list by name, any other page by its address. */
export function dueSoonPageShown(page: string) {
  shownPage = page;
  if (openPage === page) {
    finishPageWait();
  }
}

/** Another page opened: `list` when it has a measured one, otherwise its address. */
export function openDueSoonPage(address: string, list: null | string) {
  clearTimeout(pageTimer);
  openPage = list ?? address;
  pageReady = false;
  // A page can show its content before the shell hears that it opened.
  if (shownPage === openPage) {
    finishPageWait();
    return;
  }
  shownPage = null;
  pageTimer = setTimeout(finishPageWait, list === null ? PAGE_WAIT_MS : LIST_WAIT_MS);
}

export function closeDueSoonPage() {
  clearTimeout(pageTimer);
  openPage = null;
  pageReady = false;
}
