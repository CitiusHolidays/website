import type { ChecklistScreenGroup } from "./ChecklistScreen";
import type { Item } from "./itemEdits";

/** One traveller's own state on one item, as the server gives it. */
export interface OwnState {
  state: "done" | "not_needed" | "todo";
  updatedAt: number | null;
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const TODAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

function detailOf({ dueDate, note }: Item, own: OwnState | undefined) {
  if (own?.state === "done") {
    return own.updatedAt ? `Done ${TODAY.format(own.updatedAt)}` : "Done";
  }
  if (own?.state === "not_needed") {
    return "Not needed";
  }
  const by = dueDate ? `By ${DAY.format(Date.parse(`${dueDate}T00:00:00Z`))}` : "";
  return [by, note].filter(Boolean).join(". ");
}

/** The list as the app gets it: the traveller's own items, then the ones Citius does. */
export function phoneGroups(
  items: readonly Item[],
  states: ReadonlyMap<string, OwnState> = new Map()
): ChecklistScreenGroup[] {
  const rows = (kind: Item["kind"]) =>
    items
      .filter((item) => item.kind === kind && item.title.trim())
      .map((item) => {
        const own = states.get(item.id);
        return {
          detail: detailOf(item, own),
          done: own?.state === "done",
          id: item.id,
          title: item.title,
        };
      });
  return [
    { heading: "For you to do", items: rows("traveller") },
    { heading: "Citius does these", items: rows("citius") },
  ].filter((group) => group.items.length > 0);
}
