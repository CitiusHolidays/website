"use client";

import { useState } from "react";
import { usePortalColumnChoices } from "@/lib/portal/portalColumnChoices";

const DETAILS = "details";
const NONE_BY_HAND: ReadonlyMap<string, boolean> = new Map();

/**
 * Which cards show all their facts. Show details sets every card and is remembered in this browser, in
 * the same record as the folds. A card opened or closed by hand differs from it until that is
 * used again or the page is left. Kept by Query, so a card that moves keeps its state.
 */
export function usePipelineDetails() {
  const { choices, choose } = usePortalColumnChoices("pipeline");
  const [byHand, setByHand] = useState(NONE_BY_HAND);
  const allDetailed = choices[DETAILS] === true;
  const isDetailed = (id: string) => byHand.get(id) ?? allDetailed;
  return {
    allDetailed,
    isDetailed,
    setAllDetailed: (detailed: boolean) => {
      choose(DETAILS, detailed);
      setByHand(NONE_BY_HAND);
    },
    toggleDetails: (id: string) => setByHand(new Map(byHand).set(id, !isDetailed(id))),
  };
}
