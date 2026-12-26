"use client";

import type { Key } from "react";
import { useRef, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import { formatConvexError } from "./portalWorkspaceListHelpers";

interface RowSave<Result> {
  /** Names the pressed button, so only that one reads "Saving…". */
  action: string;
  rowId: Key;
  save: () => Promise<Result>;
}

interface RowDecision<Result> extends RowSave<Result> {
  successMessage: string;
}

/** Marks the row while `save` runs, once at a time, and hands a failure back to the caller. */
export type RowHold = <Result>(held: RowSave<Result>) => Promise<void>;

/** The same, and says how it ended. */
export type RowDecide = <Result>(decision: RowDecision<Result>) => Promise<void>;

type SavingActions = Readonly<Record<string, string>>;

function withoutRow(actions: SavingActions, rowKey: string): SavingActions {
  return Object.fromEntries(Object.entries(actions).filter(([key]) => key !== rowKey));
}

/**
 * Saves one decision per row at a time. Call it once per view, not per row: a record is
 * rendered both as a table row and as a phone card, and both must show the same state.
 */
export function useRowDecisions() {
  const toast = usePortalToast();
  // State alone is too late to stop a second press that lands before the next render.
  const inFlight = useRef(new Set<string>());
  const [savingActions, setSavingActions] = useState<SavingActions>({});

  const release = (key: string) => {
    inFlight.current.delete(key);
    setSavingActions((current) => withoutRow(current, key));
  };

  const hold: RowHold = async ({ action, rowId, save }) => {
    const key = String(rowId);
    if (inFlight.current.has(key)) {
      return;
    }
    inFlight.current.add(key);
    setSavingActions((current) => ({ ...current, [key]: action }));
    await save().finally(() => release(key));
  };

  const decide: RowDecide = ({ action, rowId, save, successMessage }) =>
    hold({
      action,
      rowId,
      save: async () => {
        try {
          await save();
          toast.success(successMessage);
        } catch (err) {
          console.error(err);
          toast.error(formatConvexError(err, "Couldn't save the decision. Try again."));
        }
      },
    });

  return { decide, hold, savingAction: (rowId: Key) => savingActions[String(rowId)] };
}
