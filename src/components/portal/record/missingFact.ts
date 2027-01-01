import type { RecordMenuAction } from "./RecordDocument";

export interface MissingFact {
  actionLabel: string;
  id: string;
  message: string;
  missing: boolean;
}

/** The first missing fact, for someone who is offered the record's own Edit. Nothing for anyone else. */
export function askedFact(
  actions: readonly (RecordMenuAction | null)[],
  facts: readonly MissingFact[]
) {
  const edit = actions.find((action) => action?.id === "edit");
  const fact = facts.find(({ missing }) => missing);
  return edit && "onSelect" in edit && fact ? { ...fact, onSelect: edit.onSelect } : null;
}

export type AskedFact = ReturnType<typeof askedFact>;
