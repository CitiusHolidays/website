import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { Item } from "./itemEdits";
import type { Order } from "./useChecklist";

export type TravellerRow = FunctionReturnType<typeof api.crm.travellerChecklists.rows>[number];
export type TravellerId = TravellerRow["travellerId"];
export type State = TravellerRow["states"][number]["state"];
export type Who = "behind" | "everyone";
type Placed = Order["travellers"][number];

export const ALL_GROUPS = "all";
/** The choice for travellers who are in no group. No group code is empty. */
export const NO_GROUP = "";
/** As many as the server takes at once (convex/crm/travellerChecklists.ts). */
export const MOST_AT_ONCE = 500;
export const ROWS_AT_A_TIME = 50;

const inGroup = (group: string) => (traveller: Placed) =>
  group === ALL_GROUPS || (traveller.groupCode ?? NO_GROUP) === group;

/** The groups travellers are in, by name; those without one come last. */
export function groupsOf(travellers: readonly Placed[]) {
  const codes = [...new Set(travellers.map(({ groupCode }) => groupCode ?? NO_GROUP))];
  return codes.sort(
    (a, b) => Number(a === NO_GROUP) - Number(b === NO_GROUP) || a.localeCompare(b)
  );
}

/** True totals of the group chosen, counted from everyone and not from the rows on screen. */
export function countsOf(travellers: readonly Placed[], group: string) {
  const own = travellers.filter(inGroup(group));
  return { behind: own.filter(({ behind }) => behind > 0).length, everyone: own.length };
}

/** The ids asked for, in the server's order: most behind first. */
export const listed = (travellers: readonly Placed[], who: Who, group: string): TravellerId[] =>
  travellers
    .filter(inGroup(group))
    .filter(({ behind }) => who === "everyone" || behind > 0)
    .map(({ travellerId }) => travellerId);

/**
 * The list on screen: the order it had, without anyone who has left the trip since. `moved` says the
 * server's order is another one by now. In one step and not in the hook, so that the ids stay the
 * same between draws: what is read is asked for by them.
 */
export function heldList(
  { held, most, now }: { held: readonly TravellerId[]; most: number; now: readonly TravellerId[] },
  travellers: readonly Placed[]
) {
  const here = new Set(travellers.map(({ travellerId }) => travellerId));
  const ids = held.filter((id) => here.has(id));
  const moved = ids.length !== now.length || ids.some((id, index) => id !== now[index]);
  return { ids, moved, now, shown: ids.slice(0, most) };
}

export const inParts = <Entry>(entries: readonly Entry[], size: number): Entry[][] =>
  Array.from({ length: Math.ceil(entries.length / size) }, (_, index) =>
    entries.slice(index * size, (index + 1) * size)
  );

export const isPast = ({ dueDate }: Pick<Item, "dueDate">, today: string) =>
  dueDate !== null && dueDate < today;

const LETTER = /^\p{Lu}\p{Ll}/u;

/** An item's name inside a sentence: "Trip briefing" as "trip briefing", "ID card" as it is. */
export const inSentence = (title: string) =>
  LETTER.test(title) ? title.charAt(0).toLocaleLowerCase("en-GB") + title.slice(1) : title;

export function joined(words: readonly string[]) {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

const MISSING = { passport: "No passport", ticket: "No ticket", visa: "No visa" } as const;

/** What a cell says. "Late" is said in words, never by colour alone. */
export function stateWords(item: Item, state: State, today: string) {
  if (state === "done") {
    return "Done";
  }
  if (state === "not_needed") {
    return "Not needed";
  }
  if (isPast(item, today)) {
    return "Late";
  }
  return item.source ? MISSING[item.source] : "To do";
}

/** Items nobody at Citius can set: they follow the traveller's record. */
export const canSet = (item: Item) => item.source === undefined;
/** Items set for many at once. A traveller's own tick is corrected one person at a time. */
export const forMany = (item: Item) => item.kind === "citius" && canSet(item);
