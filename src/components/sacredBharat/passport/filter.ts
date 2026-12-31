import { useSyncExternalStore } from "react";
import { COLLECTIONS } from "@/data/sacredBharat/collections";
import { NO_FILTER, type PlaceFilter, STATES } from "./places";

/*
 * What the Places list is narrowed to. The address holds it too, so that a link, a reload and the
 * back button bring the same list.
 */

/** Browsers allow only so many address changes in a row, so typing is written down in one go. */
const WRITE_AFTER_MS = 300;

const listeners = new Set<() => void>();
let filter = NO_FILTER;
let writing: ReturnType<typeof setTimeout> | null = null;

function publish(next: PlaceFilter) {
  filter = next;
  for (const listener of listeners) {
    listener();
  }
}

export function filterFromAddress(params: URLSearchParams): PlaceFilter {
  const state = params.get("state") ?? "";
  return {
    collection: COLLECTIONS.find(({ id }) => id === params.get("collection"))?.id ?? "",
    search: params.get("search") ?? "",
    state: STATES.includes(state) ? state : "",
  };
}

export function addressOf(next: PlaceFilter) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(next)) {
    if (value.trim()) {
      params.set(name, value);
    }
  }
  const query = params.toString();
  return `/sacred-bharat/places${query ? `?${query}` : ""}`;
}

export function changeFilter(change: Partial<PlaceFilter>) {
  publish({ ...filter, ...change });
  if (writing) {
    clearTimeout(writing);
  }
  writing = setTimeout(() => {
    writing = null;
    if (window.location.pathname === "/sacred-bharat/places") {
      window.history.replaceState(null, "", addressOf(filter));
    }
  }, WRITE_AFTER_MS);
}

/** The address changed by itself: a link, back or forward. Typing that is still to be written wins. */
export function readFilter(params: URLSearchParams) {
  if (!writing) {
    publish(filterFromAddress(params));
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function useFilter() {
  return useSyncExternalStore(
    subscribe,
    () => filter,
    () => NO_FILTER
  );
}
