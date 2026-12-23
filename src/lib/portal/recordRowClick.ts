import type { MouseEvent } from "react";

const CONTROLS =
  'a,button,input,select,textarea,label,summary,[role="button"],[role="checkbox"],[role="menuitem"]';

/** Marks the button that opens a record, so a click elsewhere on the row can hand focus to it. */
export const RECORD_OPENER_SLOT = "record-opener";

/**
 * Whether a click on a record's row or card means "open it". Controls inside the row keep their own
 * click, and so do menus and dialogs they render elsewhere, clicks with a modifier key and text selection.
 */
export function opensRecordFromClick(event: MouseEvent<HTMLElement>): boolean {
  const { currentTarget, target } = event;
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return false;
  }
  if (
    !(target instanceof Element && currentTarget.contains(target)) ||
    target.closest(CONTROLS) !== null
  ) {
    return false;
  }
  return window.getSelection()?.isCollapsed ?? true;
}

function recordOpenerIn(container: HTMLElement) {
  return container.querySelector<HTMLElement>(`[data-slot="${RECORD_OPENER_SLOT}"]`);
}

/** The row or card around `target` opens a record in the drawer, not on a page of its own. */
export function pointsAtRecord(target: Element): boolean {
  const container = target.closest<HTMLElement>("tr, article");
  return container !== null && recordOpenerIn(container)?.tagName === "BUTTON";
}

/** The link that a click on `target` follows: its own, or the one its whole row follows. */
export function linkFollowedFrom(target: Element): HTMLAnchorElement | null {
  const container = target.closest<HTMLElement>("tr, article");
  const opener = container && recordOpenerIn(container);
  return target.closest("a") ?? opener?.closest("a") ?? null;
}

/** Focus returns to the opener when the record closes, so it must hold focus before the record opens. */
export function focusRecordOpener(container: HTMLElement) {
  recordOpenerIn(container)?.focus({ preventScroll: true });
}

/** For a record with its own page: the row follows its opener's link. */
export function followRecordOpener(container: HTMLElement) {
  recordOpenerIn(container)?.click();
}

/**
 * For a small mark inside a row or card that opens a record: a click on it opens that record. Returns
 * false when nothing there opens one.
 */
export function openRecordAround(mark: HTMLElement): boolean {
  const container = mark.closest<HTMLElement>("tr, article");
  const opener = container && recordOpenerIn(container);
  opener?.focus({ preventScroll: true });
  opener?.click();
  return Boolean(opener);
}
