"use client";

import { useSyncExternalStore } from "react";

const DESKTOP_QUERY = "(min-width: 64rem)";
/** A keyboard takes at least this much height. A sliding address bar takes less. */
const KEYBOARD_MIN_HEIGHT = 150;
const TEXT_FIELD =
  "textarea, select, [contenteditable='true'], input:not([type='button'], [type='checkbox'], [type='file'], [type='radio'], [type='range'], [type='submit'])";

const serverSnapshot = () => false;

function watchWidth(query: string) {
  return {
    matches: () => window.matchMedia(query).matches,
    subscribe: (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
  };
}

const desktop = watchWidth(DESKTOP_QUERY);
const tablet = watchWidth("(min-width: 48rem)");

/** True where the sidebar is on screen, false where the phone header and bottom bar are. */
export function useDesktopFrame() {
  return useSyncExternalStore(desktop.subscribe, desktop.matches, serverSnapshot);
}

/** True where a list and what it opens fit side by side, false where they take turns. */
export function useSideBySideFrame() {
  return useSyncExternalStore(tablet.subscribe, tablet.matches, serverSnapshot);
}

/** The tallest the visible area has been at the current width, so a rotation starts again. */
const tallest = { height: 0, width: 0 };

function keyboardIsOpen() {
  const viewport = window.visualViewport;
  if (!viewport) {
    return false;
  }
  // Pinch zoom also shrinks the visible area; undo it before comparing.
  const height = viewport.height * viewport.scale;
  const width = Math.round(viewport.width * viewport.scale);
  if (width !== tallest.width || height > tallest.height) {
    tallest.height = height;
    tallest.width = width;
  }
  return (
    tallest.height - height >= KEYBOARD_MIN_HEIGHT &&
    Boolean(document.activeElement?.matches(TEXT_FIELD))
  );
}

function subscribeToKeyboard(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", onChange);
  return () => viewport?.removeEventListener("resize", onChange);
}

export function useTouchKeyboardOpen() {
  return useSyncExternalStore(subscribeToKeyboard, keyboardIsOpen, serverSnapshot);
}
