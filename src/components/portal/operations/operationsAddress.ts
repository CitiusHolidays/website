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

/**
 * The panel that is on its way out: it was saved, or the person agreed to lose what it held. It stays on
 * screen until the browser has gone back, which `history.go` answers in its own time, so this belongs to
 * the panel and to where it goes, not to a clock. It ends when another panel, or none, is on screen.
 */
let goingAway: { key: string; leadsTo: (to: URL) => boolean } | null = null;
const anywhere = () => true;

/** Nothing on this panel would be lost by going to `to`. */
export const isOnItsWay = (key: string, to: URL) => goingAway?.key === key && goingAway.leadsTo(to);
/** What the panel on screen saves is saved already: a second press would save it again. */
export const isPanelGoingAway = () => goingAway !== null;
/** Says which panel is on screen now, or none when the page itself goes. */
export function panelIsShown(key: string | null) {
  if (goingAway?.key !== key) {
    goingAway = null;
  }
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
/** The thing in the address bar. The screen follows it a moment later. */
export const thingShown = () => thingIn(new URL(window.location.href));

/** What was pressed to open the first panel, so that focus goes back there when the last one closes. */
let opener: Element | null = null;
export const openerOfPanel = () =>
  opener instanceof HTMLElement && opener.isConnected ? opener : null;

/** Opens a thing. Back closes it again. */
export function pushThing(key: string) {
  if (depth() === 0) {
    opener = document.activeElement;
  }
  window.history.pushState({ operationsDepth: depth() + 1 }, "", addressWith(key));
}
/** Puts the next thing in place of this one, or takes it away, without another step for Back. */
export function replaceThing(key: string | null) {
  const shown = thingShown();
  if (shown && shown !== key) {
    goingAway = { key: shown, leadsTo: anywhere };
  }
  window.history.replaceState({ operationsDepth: key ? depth() : 0 }, "", addressWith(key));
}
export const canGoBack = () => depth() > 1;

/** How many steps the browser can go back. One without the Navigation API knows only the whole number. */
function stepsBehind() {
  // SAFETY: the Navigation API is optional, so every field is read as possibly absent.
  const { navigation } = window as Window & {
    navigation?: { currentEntry?: { index?: number } | null };
  };
  return navigation?.currentEntry?.index ?? window.history.length - 1;
}

/** Goes back, unless there is no such step: then no answer would ever come. */
function goBack(steps: number, leadsTo: (to: URL) => boolean) {
  if (steps < 1 || steps > stepsBehind()) {
    return false;
  }
  goingAway = { key: thingShown(), leadsTo };
  window.history.go(-steps);
  return true;
}
export function closeThing() {
  const { pathname } = window.location;
  // Asked again while it still waits for the browser, it goes at once: twice back would leave the page.
  if (isPanelGoingAway() || !goBack(depth(), (to) => to.pathname === pathname && !thingIn(to))) {
    replaceThing(null);
  }
}
export function backOne() {
  const { pathname } = window.location;
  if (!isPanelGoingAway()) {
    goBack(1, (to) => to.pathname === pathname);
  }
}
