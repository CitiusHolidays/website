import { isReturningToPage } from "./pageLeave";

/**
 * The address of the record open in the drawer: `?open=<kind>&id=<id>` on any list page.
 * Opening adds a history entry, so Back closes the drawer; stepping to the next record replaces it.
 */

/** Kinds whose `?open=` link shows the record drawer. Every other kind still opens its form. */
export const RECORD_KINDS = [
  "approval",
  "expense",
  "inboundIntent",
  "invoice",
  "leave",
  "pnr",
  "proposal",
  "query",
  "seat",
  "ticket",
  "tourFeedback",
  "trip",
] as const;

export type RecordKind = (typeof RECORD_KINDS)[number];

/** Kinds that only one page shows, from a list it loads itself. */
export type PageRecordKind = "inboundIntent" | "tourFeedback" | "trip";

/** The id in the address while a page's own form adds a record: `?open=trip&id=new`. */
export const NEW_RECORD_ID = "new";

export interface RecordLink {
  id: string;
  kind: RecordKind;
}

const LINK_PARAMS = ["open", "id", "queryId"] as const;
const CLOSE_TIMEOUT_MS = 500;

export function isRecordKind(value: string | null | undefined): value is RecordKind {
  return RECORD_KINDS.some((kind) => kind === value);
}

/** The `?open=` value when it asks for a form or another page's own panel, not for the drawer. */
export function formDeepLink(open: string | null): string | null {
  return isRecordKind(open) ? null : open;
}

export function recordLinkKey(link: RecordLink | null): string {
  return link ? `${link.kind}:${link.id}` : "";
}

export function parseRecordLinkKey(key: string): RecordLink | null {
  const separator = key.indexOf(":");
  const kind = key.slice(0, separator);
  const id = key.slice(separator + 1);
  return isRecordKind(kind) && id ? { id, kind } : null;
}

function readAddress(search = window.location.search): string {
  const params = new URLSearchParams(search);
  const kind = params.get("open");
  const id = params.get("id");
  return isRecordKind(kind) && id ? recordLinkKey({ id, kind }) : "";
}

function addressFor(link: RecordLink | null): string {
  const params = new URLSearchParams(window.location.search);
  for (const name of LINK_PARAMS) {
    params.delete(name);
  }
  if (link) {
    params.set("open", link.kind);
    params.set("id", link.id);
  }
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`;
}

interface ShownRecord {
  key: string;
  pathname: string;
}

const listeners = new Set<() => void>();
/** What the drawer shows while the address bar is about to change to it. Null: read the address. */
let pendingKey: string | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
/** The address that was in the bar when `pendingKey` was set. */
let pendingSince = "";
let shown: ShownRecord = { key: "", pathname: "" };
let lastSnapshot = "";

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function settle() {
  pendingKey = null;
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

function openedHere(): boolean {
  return window.history.state?.portalRecordOpened === true;
}

function write(method: "pushState" | "replaceState", link: RecordLink | null, opened: boolean) {
  settle();
  window.history[method](opened ? { portalRecordOpened: true } : null, "", addressFor(link));
  emit();
}

/** Opens a record, or swaps the open one without adding a second Back step. */
export function openRecordLink(link: RecordLink) {
  const alreadyOpen = Boolean(readAddress()) && pendingKey !== "";
  write(alreadyOpen ? "replaceState" : "pushState", link, !alreadyOpen || openedHere());
}

/** Opens a record in place of the address that led to it, so Back goes to where the link was pressed. */
export function replaceWithRecordLink(link: RecordLink) {
  write("replaceState", link, false);
}

/**
 * Goes back when the drawer added the current history entry and nothing changed it since. A filter
 * change rewrites that entry, so then only the link is removed and the filters stay.
 */
export function closeRecordLink() {
  if (!readAddress()) {
    return;
  }
  if (!openedHere()) {
    write("replaceState", null, false);
    return;
  }
  settle();
  pendingKey = "";
  pendingSince = window.location.href;
  pendingTimer = setTimeout(() => {
    settle();
    emit();
  }, CLOSE_TIMEOUT_MS);
  window.history.back();
  emit();
}

/** Whether going to `to` takes the open record away. Never while it is closing anyway. */
export function leavesOpenRecord(to: URL): boolean {
  return (
    pendingKey !== "" &&
    shown.key !== "" &&
    (to.pathname !== shown.pathname || readAddress(to.search) !== shown.key)
  );
}

/**
 * For a link or `router.push` to the page one is already on: the router changes the address without
 * `popstate`, and only after the page has drawn. A close that is on its way keeps the record away until
 * the address has moved.
 */
export function followRouterAddress() {
  if (pendingKey !== null && window.location.href !== pendingSince) {
    settle();
  }
  emit();
}

function handlePopState() {
  settle();
  emit();
}

export function subscribeRecordLink(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("popstate", handlePopState);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("popstate", handlePopState);
      settle();
    }
  };
}

export function recordLinkSnapshot(): string {
  if (!isReturningToPage()) {
    lastSnapshot = pendingKey ?? readAddress();
  }
  return lastSnapshot;
}

/** Remembers the record on screen, so a move away from it can be recognised. */
export function noteShownRecord(key: string) {
  shown = { key, pathname: window.location.pathname };
}
