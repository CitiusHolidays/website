import { useSyncExternalStore } from "react";
import { isRuntimeString } from "../runtimeValues";

const ACCOUNT_TABS = new Set(["journeys", "profile", "settings"]);
const TRIP_KEY = /^[A-Za-z0-9_-]{22}$/;
const CHANGED = "citius:account-address";
/** Marks a trip opened from the list, so its Back button can return to that exact place. */
const OPENED_FROM_LIST = "accountTripFromList";

/**
 * What an Account address asks for. A trip belongs to the Journeys tab, and `hasTrip` stays true
 * for a trip value that cannot be real, so the page can say the link does not work.
 */
export function readAccountAddress(query) {
  const params = new URLSearchParams(query);
  const tab = params.get("tab");
  const trip = params.get("trip");
  const isElsewhere = ACCOUNT_TABS.has(tab) && tab !== "journeys";
  if (isElsewhere) {
    return { hasTrip: false, tab, tripKey: null };
  }
  return {
    hasTrip: trip !== null,
    tab: "journeys",
    tripKey: isRuntimeString(trip) && TRIP_KEY.test(trip) ? trip : null,
  };
}

export function accountHref({ tab = "journeys", tripKey = null } = {}) {
  if (tripKey) {
    return `/account?trip=${tripKey}`;
  }
  return tab === "journeys" ? "/account" : `/account?tab=${tab}`;
}

function subscribe(onChange) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

/** True from the press on "Back to journeys" until the browser has stepped back. */
let isLeavingTrip = false;

const currentQuery = () => (isLeavingTrip ? "" : window.location.search);

/** The Account address on screen. The server passes the query it rendered with as `initialQuery`. */
export function useAccountAddress(initialQuery = "") {
  return readAccountAddress(useSyncExternalStore(subscribe, currentQuery, () => initialQuery));
}

function announce() {
  window.dispatchEvent(new window.Event(CHANGED));
}

export function openAccountTab(tab) {
  const address = readAccountAddress(currentQuery());
  if (address.tab === tab && !address.hasTrip) {
    return;
  }
  window.history.pushState(null, "", accountHref({ tab }));
  announce();
}

export function openAccountTrip(tripKey) {
  window.history.pushState({ [OPENED_FROM_LIST]: true }, "", accountHref({ tripKey }));
  announce();
}

/** Goes back to the list: one step back when it came from there, else in place of a shared link. */
export function closeAccountTrip() {
  if (window.history.state?.[OPENED_FROM_LIST]) {
    isLeavingTrip = true;
    const settle = () => {
      isLeavingTrip = false;
    };
    window.addEventListener("popstate", settle, { capture: true, once: true });
    window.history.back();
    announce();
    return;
  }
  window.history.replaceState(null, "", accountHref());
  announce();
}
