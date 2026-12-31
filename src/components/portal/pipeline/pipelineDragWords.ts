import type { Active, Announcements, Over } from "@/components/ui/foundation/dnd";
import { isRuntimeString } from "@/lib/runtimeValues";

/** Said for a card in place of the drag library's own words, which name the record's id. */
export const PIPELINE_DRAG_INSTRUCTIONS =
  "Press Space to pick up the card, the arrow keys to move it between stages, Space to put it down and Escape to leave it where it was.";

function client({ data }: Active) {
  const label = data.current?.label;
  return isRuntimeString(label) ? label : "The card";
}

function stageOf(over: Over | null) {
  const stage = over?.data.current?.stage;
  return isRuntimeString(stage) ? stage : null;
}

const isBack = (active: Active, over: Over | null) =>
  [null, active.data.current?.sourceStage].includes(stageOf(over));

export const PIPELINE_DRAG_WORDS: Announcements = {
  onDragCancel: ({ active }) => `${client(active)} is back where it was.`,
  // Whether a move to another stage was accepted is said by the board, once the server has answered.
  onDragEnd: ({ active, over }) =>
    isBack(active, over) ? `${client(active)} is back where it was.` : undefined,
  onDragOver: ({ active, over }) => {
    const stage = stageOf(over);
    return stage ? `${client(active)}, over ${stage}.` : `${client(active)}, over no stage.`;
  },
  onDragStart: ({ active }) => `Picked up ${client(active)}.`,
};
