"use client";

import { type Key, useCallback, useEffect, useRef } from "react";

const CHECK_EVERY_MS = 60;
/** Long enough for a saved row to redraw and for a dialog to finish closing. */
const GIVE_UP_AFTER_MS = 2500;

interface DecidedRow {
  id: Key;
  status?: string;
}

function isShown(element: HTMLElement) {
  return element.checkVisibility?.() ?? true;
}

/** The first button the row still has. A row is drawn twice, as a table row and as a phone card. */
function rowButton(list: HTMLElement, rowKey: string) {
  for (const actions of list.querySelectorAll<HTMLElement>("[data-row-actions]")) {
    if (actions.dataset.rowActions === rowKey) {
      for (const button of actions.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")) {
        if (isShown(button)) {
          return button;
        }
      }
    }
  }
}

/**
 * A decision takes away the button that was pressed, and the browser then drops keyboard focus on the
 * page itself. This puts it on what the row can still do, or on the list when the row has left it.
 * Wrap the list in `listRef` with `tabIndex={-1}`, and each row's buttons in `data-row-actions`.
 */
export function useFocusAfterRowDecision(rows: readonly DecidedRow[] | undefined) {
  const listRef = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const watched = useRef<DecidedRow | null>(null);

  const recoverFocus = useCallback((rowId: Key) => {
    clearInterval(timer.current);
    let checksLeft = GIVE_UP_AFTER_MS / CHECK_EVERY_MS;
    timer.current = setInterval(() => {
      checksLeft -= 1;
      const focused = document.activeElement;
      const lost = !focused || focused === document.body;
      const list = listRef.current;
      if (lost && list) {
        (rowButton(list, String(rowId)) ?? list).focus({ preventScroll: true });
      }
      if (lost || checksLeft <= 0) {
        clearInterval(timer.current);
      }
    }, CHECK_EVERY_MS);
  }, []);

  useEffect(() => () => clearInterval(timer.current), []);

  useEffect(() => {
    const before = watched.current;
    if (!(before && rows)) {
      return;
    }
    if (!rows.some((row) => row.id === before.id && row.status === before.status)) {
      watched.current = null;
      recoverFocus(before.id);
    }
  }, [recoverFocus, rows]);

  /** For a decision that is finished in a dialog: focus is checked once the row has changed. */
  const watchRow = useCallback((row: DecidedRow) => {
    watched.current = { id: row.id, status: row.status };
  }, []);

  return { listRef, recoverFocus, watchRow };
}
