"use client";

import { type Key, useCallback, useEffect, useEffectEvent, useRef } from "react";

const CHECK_EVERY_MS = 60;
/** Long enough for a dialog to finish closing after the row behind it has gone. */
const DIALOG_CHECKS = 40;
/** Long enough for a menu to close and a pressed button to lock. */
const PRESS_CHECKS = 3;

interface QueueRow {
  id: Key;
}

const oneStage = () => "";

function focusIsLost() {
  return !document.activeElement || document.activeElement === document.body;
}

/**
 * A decided request leaves the list, or moves to a stage with other buttons, and the browser drops the
 * focus on the page. This puts it on the heading of the queue, or on `fallbackRef` when the queue has
 * gone with its last request. Only this person's own decision does so, never somebody else's change.
 * `stageOf` names the stage of a row that can stay in the list. `savingRowId` is the row whose decision
 * is being saved in a dialog.
 */
export function useFocusAfterDecision<Row extends QueueRow>(
  rows: readonly Row[],
  {
    savingRowId,
    stageOf = oneStage,
  }: { savingRowId?: Key | null; stageOf?: (row: Row) => string } = {}
) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fallbackRef = useRef<HTMLElement>(null);
  const decided = useRef<{ id: Key; stage: string } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  const recover = useCallback((checks: number) => {
    clearInterval(timer.current);
    let checksLeft = checks;
    const check = () => {
      checksLeft -= 1;
      const lost = focusIsLost();
      if (lost) {
        (headingRef.current ?? fallbackRef.current)?.focus({ preventScroll: true });
      }
      if (lost || checksLeft <= 0) {
        clearInterval(timer.current);
      }
    };
    timer.current = setInterval(check, CHECK_EVERY_MS);
    check();
  }, []);

  useEffect(() => () => clearInterval(timer.current), []);

  useEffect(() => {
    const last = decided.current;
    if (last && !rows.some((row) => row.id === last.id && stageOf(row) === last.stage)) {
      decided.current = null;
      recover(DIALOG_CHECKS);
    }
  }, [recover, rows, stageOf]);

  const remember = (rowId: Key) => {
    const row = rows.find(({ id }) => id === rowId);
    decided.current = row ? { id: rowId, stage: stageOf(row) } : null;
  };
  const forget = (rowId: Key) => {
    if (decided.current?.id === rowId) {
      decided.current = null;
    }
  };

  const onDialogSaves = useEffectEvent(remember);
  // The rows change before the dialog's save ends. A row still here then was not decided.
  const onDialogSaved = useEffectEvent(forget);
  useEffect(() => {
    if (savingRowId) {
      onDialogSaves(savingRowId);
      return () => onDialogSaved(savingRowId);
    }
  }, [savingRowId]);

  /** The save to hand to `decide`: its row is remembered until it changes, or until the save fails. */
  const following =
    <Result>(rowId: Key, save: () => Promise<Result> | Result) =>
    async (): Promise<Result> => {
      remember(rowId);
      try {
        const result = await save();
        recover(PRESS_CHECKS);
        return result;
      } catch (error) {
        forget(rowId);
        recover(PRESS_CHECKS);
        throw error;
      }
    };

  return { fallbackRef, following, headingRef };
}
