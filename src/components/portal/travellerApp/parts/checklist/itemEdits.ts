import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import type { NamedProblems } from "@/lib/portal/fieldProblems";
import { counted } from "./checklistWords";

export type ServerList = FunctionReturnType<typeof api.crm.travellerChecklists.editor>;
export type Item = ServerList["draft"][number];
export type Source = NonNullable<Item["source"]>;

/** As the server has them (convex/lib/travellerChecklist.ts). */
export const MOST_ITEMS = 12;
export const TITLE_LIMIT = 80;
export const NOTE_LIMIT = 300;

const WHITESPACE = /\s+/g;
const tidy = (text: string) => text.replace(WHITESPACE, " ").trim();

/** The items as the server stores them. */
export const cleaned = (items: readonly Item[]): Item[] =>
  items.map((item) => ({
    ...item,
    dueDate: item.dueDate || null,
    note: tidy(item.note ?? "") || null,
    title: tidy(item.title),
  }));

const asText = (items: readonly Item[]) =>
  JSON.stringify(
    cleaned(items).map(({ dueDate, id, kind, note, source, title }) => [
      id,
      title,
      kind,
      source ?? "",
      dueDate,
      note,
    ])
  );

/** A traveller would read the same list from both. */
export const sameItems = (a: readonly Item[], b: readonly Item[]) => asText(a) === asText(b);

const documentItem = (id: string, source: Source, title: string): Item & { source: Source } => ({
  dueDate: null,
  id,
  kind: "citius",
  note: null,
  source,
  title,
});

/** The three rows that follow the traveller's record, as a Job Card's list starts with them. */
export const DOCUMENT_ITEMS = [
  documentItem("passport", "passport", "Passport"),
  documentItem("visa", "visa", "Visa"),
  documentItem("tickets", "ticket", "Tickets"),
] as const;

export const newItem = (id: string): Item => ({
  dueDate: null,
  id,
  kind: "traveller",
  note: null,
  title: "",
});

export function moveItem(items: readonly Item[], id: string, by: -1 | 1): Item[] {
  const from = items.findIndex((item) => item.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= items.length) {
    return [...items];
  }
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const fieldKey = (name: "dueDate" | "note" | "title", id: string) => `${name}-${id}`;

const tooLong = (text: string, limit: number) =>
  text.length > limit ? `This is ${counted(text.length - limit, "character")} too long.` : "";

/** What one item still needs before the list can be saved, by the field's name in the form. */
export function itemProblems({ id, note, title }: Item): NamedProblems {
  const name = tidy(title);
  return {
    [fieldKey("title", id)]: name ? tooLong(name, TITLE_LIMIT) : "Give the item a name.",
    [fieldKey("note", id)]: tooLong(tidy(note ?? ""), NOTE_LIMIT),
  };
}

export const isReady = (item: Item) => !Object.values(itemProblems(item)).some(Boolean);

export interface ItemChange {
  id: string;
  /** Short sentences about one item. */
  lines: string[];
  title: string;
}

const NEW_KIND = {
  citius: "Citius confirms it from now on. Ticks travellers made no longer count.",
  traveller: "Travellers tick it from now on.",
} as const;

function changesOf(before: Item, now: Item, show: (iso: string) => string) {
  const day = (iso: string | null) => (iso ? show(iso) : "no date");
  const lines: string[] = [];
  if (before.title !== now.title) {
    lines.push(`Was called “${before.title}”.`);
  }
  if (before.kind !== now.kind) {
    lines.push(NEW_KIND[now.kind]);
  }
  if (before.dueDate !== now.dueDate) {
    lines.push(`Due ${day(now.dueDate)}, was ${day(before.dueDate)}.`);
  }
  if (before.note !== now.note) {
    lines.push(now.note ? "The note changed." : "The note is gone.");
  }
  return lines;
}

/** What publishing changes for travellers, one entry an item. `null` published: the first list. */
export function itemChanges(
  published: readonly Item[],
  draft: readonly Item[],
  show: (iso: string) => string
): ItemChange[] {
  const old = new Map(cleaned(published).map((item) => [item.id, item]));
  const now = cleaned(draft);
  const ids = new Set(now.map(({ id }) => id));
  const changed = now.flatMap((item) => {
    const before = old.get(item.id);
    const lines = before ? changesOf(before, item, show) : ["New."];
    return lines.length > 0 ? [{ id: item.id, lines, title: item.title }] : [];
  });
  const removed = [...old.values()]
    .filter(({ id }) => !ids.has(id))
    .map(({ id, source, title }) => ({
      id,
      lines: [
        source
          ? "Taken off the list."
          : "Taken off the list. What was ticked is kept, in case it comes back.",
      ],
      title,
    }));
  return [...changed, ...removed];
}

/** The items that stay on the list stand in another order. */
export function orderChanged(published: readonly Item[], draft: readonly Item[]) {
  const kept = new Set(published.map(({ id }) => id));
  const now = draft.filter(({ id }) => kept.has(id)).map(({ id }) => id);
  const there = new Set(now);
  return published.filter(({ id }) => there.has(id)).some(({ id }, index) => id !== now[index]);
}
