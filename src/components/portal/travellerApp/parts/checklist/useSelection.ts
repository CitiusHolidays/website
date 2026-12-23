"use client";

import { useState } from "react";
import type { TravellerId } from "./gridData";

/**
 * The travellers chosen among those listed. Someone who left the trip, or the list, is no longer
 * chosen: nobody is ever marked who cannot be seen in the list.
 */
export function useSelection(ids: readonly TravellerId[], shown: readonly TravellerId[]) {
  const [chosen, setChosen] = useState<ReadonlySet<TravellerId>>(new Set());
  const own = ids.filter((id) => chosen.has(id));
  const allShown = shown.length > 0 && shown.every((id) => chosen.has(id));
  return {
    /** Everyone on screen is chosen. */
    allShown,
    clear: () => setChosen(new Set()),
    has: (id: TravellerId) => chosen.has(id),
    ids: own,
    /** Everyone listed, also those not on screen yet. */
    selectAll: () => setChosen(new Set(ids)),
    toggle: (id: TravellerId) =>
      setChosen(
        (now) => new Set(now.has(id) ? [...now].filter((one) => one !== id) : [...now, id])
      ),
    toggleShown: () => setChosen(new Set(allShown ? [] : shown)),
  };
}

export type Selection = ReturnType<typeof useSelection>;
