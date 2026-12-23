import { ConvexError } from "convex/values";
import { formatDisplayDate } from "@/lib/formatDate";
import { mapMutationError } from "@/lib/portal/runMutation";
import type { Item } from "./itemEdits";

/** 1200 as "1,200". */
export const figure = (count: number) => count.toLocaleString("en-GB");

export const counted = (count: number, one: string, many = `${one}s`) =>
  `${figure(count)} ${count === 1 ? one : many}`;

/** How many are done of those who need it. */
export const doneOf = (done: number, needed: number) =>
  needed > 0 ? `${figure(done)} of ${figure(needed)}` : "Not needed";

export const notNeededWords = (count: number) =>
  count > 0 ? `, not needed for ${counted(count, "traveller")}` : "";

/** Who sets an item: the CRM by itself, the office, or the traveller. */
export function whoDoes({ kind, source }: Pick<Item, "kind" | "source">) {
  if (source) {
    return "From the CRM";
  }
  return kind === "citius" ? "Citius confirms" : "Traveller ticks";
}

export const itemLine = (item: Item) =>
  item.dueDate ? `${whoDoes(item)}, due ${formatDisplayDate(item.dueDate)}` : whoDoes(item);

/** For a narrow column, where the full date stands elsewhere: "Due 18/12", or who does it. */
export function shortLine(item: Item) {
  const [, month, day] = item.dueDate?.split("-") ?? [];
  return day ? `Due ${day}/${month}` : whoDoes(item);
}

const SOURCE_RULE = {
  passport: "It is done when the traveller's passport is marked Received in the CRM.",
  ticket: "It is done when the traveller's ticket is marked Issued in the CRM.",
  visa: "It is done when the traveller's visa is marked Approved in the CRM, and not needed where no visa is.",
} as const;

export const sourceRule = (source: NonNullable<Item["source"]>) =>
  `Nobody ticks this. ${SOURCE_RULE[source]}`;

/** The server's own sentence where it gave one. */
export function refusedWords(cause: unknown) {
  if (!(cause instanceof ConvexError)) {
    return "Something went wrong on the way. Try again.";
  }
  return cause.data === "FORBIDDEN"
    ? "You can no longer change this trip's checklist."
    : mapMutationError(cause, "Try again.");
}
