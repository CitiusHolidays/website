import { createContext, type ReactNode } from "react";

/** The page's own shape below its head. A page that has none waits behind one plain block. */
export const PageBodyLoadingContext = createContext<ReactNode>(null);

const subscribers = new Set<() => void>();
const activeWaits = new Set<symbol>();
let activeMessage = "";

function emitChange() {
  for (const subscriber of subscribers) {
    subscriber();
  }
}

export function subscribeToPortalLoading(subscriber: () => void) {
  subscribers.add(subscriber);
  return () => subscribers.delete(subscriber);
}

export function getPortalLoadingMessage() {
  return activeMessage;
}

export function beginPortalLoading(message = "Loading Staff Workspace view") {
  const wait = Symbol(message);
  activeWaits.add(wait);
  if (!activeMessage) {
    activeMessage = message;
    emitChange();
  }
  return wait;
}

export function endPortalLoading(wait: symbol) {
  activeWaits.delete(wait);
  // One stand-in may hand the wait to the next in the same commit, and that is still one wait.
  queueMicrotask(() => {
    if (activeWaits.size === 0 && activeMessage) {
      activeMessage = "";
      emitChange();
    }
  });
}
