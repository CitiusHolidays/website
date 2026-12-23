import type { HTMLAttributes, Ref } from "react";

/** What a stop needs to be dragged: for its row, and for the handle that lifts it. */
export interface StopDrag {
  dragging: boolean;
  handle: HTMLAttributes<HTMLButtonElement> & { ref: Ref<HTMLButtonElement> };
  row: Pick<HTMLAttributes<HTMLElement>, "style"> & { ref: Ref<HTMLLIElement> };
}

export type DragParts = typeof import("./boardDrag") & typeof import("./planDrag");

/**
 * The one way to the drag code, so it is loaded only when a plan is opened for writing. Without it
 * every move is still in the stop's menu.
 */
export async function loadDragParts(): Promise<DragParts> {
  const [list, board] = await Promise.all([import("./planDrag"), import("./boardDrag")]);
  return { ...list, ...board };
}
