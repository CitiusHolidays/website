"use client";

import { usePortalColumnChoices } from "@/lib/portal/portalColumnChoices";

const BOARD = "board";

/** Which columns, and whether the whole board, this person folded away in this browser. */
export function usePipelineFolds() {
  // Stage names of the two pipelines never meet, so one record holds both boards.
  const { choices, choose } = usePortalColumnChoices("pipeline");
  return {
    boardFolded: choices[BOARD] === false,
    isFolded: (stage: string) => choices[stage] === false,
    setBoardFolded: (folded: boolean) => choose(BOARD, !folded),
    setFolded: (stage: string, folded: boolean) => choose(stage, !folded),
  };
}
