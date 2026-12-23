"use client";

import { useSyncExternalStore } from "react";

/** Below Tailwind's `md`, where a record table is replaced by its cards. */
const CARD_LAYOUT = "(max-width: 767.98px)";

function cardLayout(): MediaQueryList | undefined {
  return window.matchMedia?.(CARD_LAYOUT);
}

function subscribe(listener: () => void) {
  const query = cardLayout();
  query?.addEventListener("change", listener);
  return () => query?.removeEventListener("change", listener);
}

/** Whether record lists show as phone cards now. The server draws the table. */
export function usePortalCardLayout(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => cardLayout()?.matches ?? false,
    () => false
  );
}

/** Which drawings of a list are in the page. */
type PortalRowLayout = "both" | "cards" | "table";

const rowLayoutListeners = new Set<() => void>();
let printing = false;
let unfollowWidth: () => void = () => undefined;

function announceRowLayout() {
  for (const listener of rowLayoutListeners) {
    listener();
  }
}

function followPrinting({ type }: Event) {
  printing = type === "beforeprint";
  announceRowLayout();
}

/** Every row asks, so the window is listened to once for all of them. */
function subscribeToRowLayout(listener: () => void) {
  if (rowLayoutListeners.size === 0) {
    unfollowWidth = subscribe(announceRowLayout);
    window.addEventListener("beforeprint", followPrinting);
    window.addEventListener("afterprint", followPrinting);
  }
  rowLayoutListeners.add(listener);
  return () => {
    rowLayoutListeners.delete(listener);
    if (rowLayoutListeners.size === 0) {
      printing = false;
      unfollowWidth();
      window.removeEventListener("beforeprint", followPrinting);
      window.removeEventListener("afterprint", followPrinting);
    }
  };
}

function rowLayout(): PortalRowLayout {
  if (printing) {
    return "both";
  }
  return cardLayout()?.matches ? "cards" : "table";
}

/**
 * Which drawing of a list's rows to make: the table or the phone cards, never the one that is hidden.
 * Paper has a width of its own, so for printing both are made and the stylesheet picks, as it always
 * does. The answer changes in the same frame as the width, so no frame is empty.
 */
export function usePortalRowLayout(): PortalRowLayout {
  return useSyncExternalStore(subscribeToRowLayout, rowLayout, () => "table");
}
