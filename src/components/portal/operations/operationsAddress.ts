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
/** The trip whose steps To do shows. */
const CHOSEN = "trip";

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
 * the panel, not to a clock. It ends when the screen shows another panel or none, when a step has landed
 * on this same panel, and when the person goes on working in it. `closes` is false for the Back arrow,
 * which may lead to this same panel again. `saved` is false when the person agreed to lose the words.
 */
let goingAway: { closes: boolean; key: string; saved: boolean } | null = null;

/** Nothing on this panel would be lost by leaving it now. */
export const isOnItsWay = (key: string) => goingAway?.key === key;
/**
 * For a save that is pressed again while its panel leaves: what it holds is saved, so nothing is saved
 * twice. A panel that still waits for the browser goes at once, and none stays that would not save.
 * Words that were to be lost are saved after all.
 */
export function leavesInsteadOfSaving() {
  if (!goingAway?.saved) {
    return false;
  }
  if (isOnItsWay(thingShown())) {
    replaceThing(null, true);
  }
  return true;
}
/** Says which panel is on screen now, or none when the page itself goes. */
export function panelIsShown(key: string | null) {
  if (goingAway?.key !== key) {
    goingAway = null;
  }
}

/** What a person fills in or chooses. A list opens outside its panel, so it is known by its role. */
const CHOICES = '[role="option"], [role="checkbox"], [role="radio"], [role="switch"]';
export const isChoice = (target: EventTarget | null) =>
  target instanceof Element && target.closest(CHOICES) !== null;
/** The person goes on working in the panel, so it stays after all. */
export function goOnWorking() {
  goingAway = null;
}
/** Follows the steps that lead to the panel which is on its way out. */
export function watchPanel() {
  const land = () => {
    if (goingAway?.key !== thingShown()) {
      return;
    }
    // A step led to the panel that was to close, so it closes here.
    if (goingAway.closes) {
      replaceThing(null, goingAway.saved);
    } else {
      goOnWorking();
    }
  };
  window.addEventListener("popstate", land);
  return () => {
    window.removeEventListener("popstate", land);
    goOnWorking();
  };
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

/** Opens a thing. Back closes it again. A second press on what opened it opens nothing more. */
export function pushThing(key: string) {
  if (thingShown() === key) {
    return;
  }
  if (depth() === 0) {
    opener = document.activeElement;
  }
  window.history.pushState({ operationsDepth: depth() + 1 }, "", addressWith(key));
}
/** Shows a trip on To do, with no panel over it. Back returns to what was there before. */
export function pushTrip(key: string) {
  const address = new URL(window.location.href);
  if (address.searchParams.get(CHOSEN) === key && !thingIn(address)) {
    return;
  }
  const isFromList = !address.searchParams.has(CHOSEN);
  address.searchParams.delete(THING);
  address.searchParams.set(CHOSEN, key);
  window.history.pushState(
    { operationsDepth: 0, operationsFromList: isFromList },
    "",
    `${address.pathname}${address.search}`
  );
}
/** From a trip to the list of them: one step back where the list was, or the list in its place. */
export function closeTrip() {
  const address = new URL(window.location.href);
  if (window.history.state?.operationsFromList === true) {
    window.history.back();
    return;
  }
  address.searchParams.delete(CHOSEN);
  address.searchParams.delete(THING);
  window.history.replaceState({ operationsDepth: 0 }, "", `${address.pathname}${address.search}`);
}
export const chosenTripIn = (parameters: Pick<URLSearchParams, "get">) =>
  parameters.get(CHOSEN) ?? "";

/** Puts the next thing in place of this one, or takes it away, without another step for Back. */
export function replaceThing(key: string | null, saved = false) {
  const shown = thingShown();
  if (shown && shown !== key) {
    goingAway = { closes: true, key: shown, saved };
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
function goBack(steps: number, way: { closes: boolean; saved: boolean }) {
  if (steps < 1 || steps > stepsBehind()) {
    return false;
  }
  goingAway = { ...way, key: thingShown() };
  window.history.go(-steps);
  return true;
}
export function closeThing(saved = false) {
  // Asked again while it still waits for the browser, it goes at once: twice back would leave the page.
  if (goingAway || !goBack(depth(), { closes: true, saved })) {
    replaceThing(null, saved);
  }
}
export function backOne() {
  if (!goingAway) {
    goBack(1, { closes: false, saved: false });
  }
}
