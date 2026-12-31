"use client";

import { useSyncExternalStore } from "react";
import { accountHref, readAccountAddress } from "./accountAddress";

const CHANGED = "citius:account-address";
/** Marks a trip opened from the list, so its Back button can return to that exact place. */
const OPENED_FROM_LIST = "accountTripFromList";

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
