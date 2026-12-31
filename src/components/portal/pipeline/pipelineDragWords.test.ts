import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Active, Over } from "@/components/ui/foundation/dnd";
import { PIPELINE_DRAG_WORDS as words } from "./pipelineDragWords";

const ID = "k57f0c2m9x1q8r4t6v3w5y7z";
const active = fromPartial<Active>({
  data: { current: { label: "Acme Group", sourceStage: "Inquiry" } },
  id: ID,
});
const over = (stage: string) =>
  fromPartial<Over>({ data: { current: { stage } }, id: `column:${stage}:${ID}` });

test("A dragged card is called by its client and stage, never by an id", () => {
  const at = (place: Over | null) =>
    fromPartial<Parameters<typeof words.onDragOver>[0]>({ active, over: place });
  const said = [
    words.onDragStart(at(null)),
    words.onDragOver(at(over("Proposal"))),
    words.onDragOver(at(null)),
    words.onDragEnd(at(over("Inquiry"))),
    words.onDragEnd(at(null)),
    words.onDragCancel(at(null)),
  ];
  expect(said).toEqual([
    "Picked up Acme Group.",
    "Acme Group, over Proposal.",
    "Acme Group, over no stage.",
    "Acme Group is back where it was.",
    "Acme Group is back where it was.",
    "Acme Group is back where it was.",
  ]);
  // The board itself says how a move to another stage ended.
  expect(words.onDragEnd(at(over("Proposal")))).toBeUndefined();
});
