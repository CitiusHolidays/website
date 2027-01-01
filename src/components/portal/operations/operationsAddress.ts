import { useSyncExternalStore } from "react";
import type { Departure } from "@/lib/portal/tripNeeds";
import { isRuntimeNumber } from "@/lib/runtimeValues";

/** Every address of the Operations area. The thing open in the side panel is `?thing=kind.trip.id`. */
const OPERATIONS_HOME = "/portal/operations";
export const TRIP_VIEWS = [
  { id: "todo", label: "To do" },
  { id: "trips", label: "Trips" },
  { id: "calendar", label: "Calendar" },
] as const;
export type TripView = (typeof TRIP_VIEWS)[number]["id"];
export type OperationsPage = TripView | "hotels" | "managers" | "people" | "trip";

const LAST_VIEW_KEY = "citius:operations:view";
const THING = "thing";
const OWN_MOVE_MS = 300;

export const viewHref = (view: string) => `${OPERATIONS_HOME}/${view}`;
export const tripHref = ({ jobCardId }: Pick<Departure, "jobCardId">) =>
  `${OPERATIONS_HOME}/trip/${jobCardId}`;

export interface Thing {
  id: string;
  key: string;
  kind: string;
  /** `jobCardId`, or `jobCardId~travelBatchId` for one group of a trip in series. */
  trip: string;
}

export function parseThing(key: string | null): Thing | null {
  const [kind = "", trip = "", ...rest] = (key ?? "").split(".");
  return kind ? { id: rest.join("."), key: key ?? "", kind, trip } : null;
}

const viewListeners = new Set<() => void>();
/** Undefined until it was read from this browser. */
let lastView: string | null | undefined;

function readLastView() {
  if (lastView === undefined) {
    lastView = null;
    try {
      lastView = window.localStorage.getItem(LAST_VIEW_KEY);
    } catch {
      // A browser that refuses storage opens the first view.
    }
  }
  return lastView;
}

function watchLastView(listener: () => void) {
  viewListeners.add(listener);
  return () => {
    viewListeners.delete(listener);
  };
}

/** The view this person looked at last on this computer. Every part that names it follows a change. */
export function useLastView(allowed: readonly TripView[]): TripView {
  const last = useSyncExternalStore(watchLastView, readLastView, () => null);
  return allowed.find((view) => view === last) ?? allowed[0] ?? "trips";
}

export function rememberView(view: TripView) {
  lastView = view;
  try {
    window.localStorage.setItem(LAST_VIEW_KEY, view);
  } catch {
    // Kept for this visit only: the next one opens the first view.
  }
  for (const listener of viewListeners) {
    listener();
  }
}

/** The next change of address is this area's own, after the person agreed or saved: nothing to ask. */
let isOwnMove = false;
export function takeOwnMove() {
  return isOwnMove;
}
function moveOnPurpose(move: () => void) {
  isOwnMove = true;
  move();
  // `history.go` answers later, with a popstate.
  setTimeout(() => {
    isOwnMove = false;
  }, OWN_MOVE_MS);
}

/** How many panels were opened on top of the page, so that X can close them all. */
function depth() {
  const saved = window.history.state?.operationsDepth;
  return isRuntimeNumber(saved) ? saved : 0;
}

function addressWith(key: string | null) {
  const address = new URL(window.location.href);
  if (key) {
    address.searchParams.set(THING, key);
  } else {
    address.searchParams.delete(THING);
  }
  return `${address.pathname}${address.search}`;
}

export const thingIn = (to: URL) => to.searchParams.get(THING) ?? "";

/** What was pressed to open the first panel, so that focus goes back there when the last one closes. */
let opener: Element | null = null;
export const openerOfPanel = () =>
  opener instanceof HTMLElement && opener.isConnected ? opener : null;

/** Opens a thing. Back closes it again. */
export function pushThing(key: string) {
  if (depth() === 0) {
    opener = document.activeElement;
  }
  moveOnPurpose(() =>
    window.history.pushState({ operationsDepth: depth() + 1 }, "", addressWith(key))
  );
}
/** Puts the next thing in place of this one, or takes it away, without another step for Back. */
export function replaceThing(key: string | null) {
  moveOnPurpose(() =>
    window.history.replaceState({ operationsDepth: key ? depth() : 0 }, "", addressWith(key))
  );
}
export const canGoBack = () => depth() > 1;
export function closeThing() {
  const steps = depth();
  if (steps > 0) {
    moveOnPurpose(() => window.history.go(-steps));
  } else {
    replaceThing(null);
  }
}
export function backOne() {
  moveOnPurpose(() => window.history.back());
}
