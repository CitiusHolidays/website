import { ConvexError, type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

/**
 * A trip's checklist for its travellers. Operations publish one list per Job Card, and each
 * traveller has their own state for each item.
 *
 * Passport, visa and tickets are read from the traveller's record, so nobody ticks them. Other
 * "citius" items, such as insurance, are confirmed by staff. "traveller" items are the traveller's
 * own ticks, which staff can correct. Only a state other than "todo" is stored.
 */

type Ctx = QueryCtx | MutationCtx;

/** Keeps `progress` for a trip of 2,000 travellers inside what one Convex query may read. */
export const MAX_CHECKLIST_ITEMS = 12;
const MAX_TITLE = 80;
const MAX_NOTE = 300;
/** One traveller's stored states on one trip, those of removed items included. */
const MAX_STATES_PER_TRAVELLER = 200;
const ITEM_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const WHITESPACE = /\s+/g;

const kindValidator = v.union(v.literal("citius"), v.literal("traveller"));
const sourceValidator = v.union(v.literal("passport"), v.literal("visa"), v.literal("ticket"));
export const checklistStateValidator = v.union(
  v.literal("todo"),
  v.literal("done"),
  v.literal("not_needed")
);
export type ChecklistState = Infer<typeof checklistStateValidator>;

export const checklistItemValidator = v.object({
  dueDate: v.union(v.string(), v.null()),
  /** Stays the same while the item does: it is what a traveller's state is stored under. */
  id: v.string(),
  kind: kindValidator,
  note: v.union(v.string(), v.null()),
  /** The part of the traveller's record that answers this item. */
  source: v.optional(sourceValidator),
  title: v.string(),
});
export type ChecklistItem = Infer<typeof checklistItemValidator>;

export const checklistRowsValidator = v.array(
  v.object({
    dueDate: v.union(v.string(), v.null()),
    id: v.string(),
    kind: kindValidator,
    note: v.union(v.string(), v.null()),
    /** The document this row follows; missing for the others. */
    source: v.optional(sourceValidator),
    state: checklistStateValidator,
    title: v.string(),
    travellerId: v.id("travellers"),
    /** When staff or the traveller set this state; null for "todo" and for document items. */
    updatedAt: v.union(v.number(), v.null()),
  })
);

const defaultItem = (
  id: string,
  title: string,
  kind: ChecklistItem["kind"],
  source?: ChecklistItem["source"]
): ChecklistItem => ({ dueDate: null, id, kind, note: null, source, title });

/** What a Job Card's list starts from. */
export const DEFAULT_CHECKLIST_ITEMS: readonly ChecklistItem[] = [
  defaultItem("passport", "Passport", "citius", "passport"),
  defaultItem("visa", "Visa", "citius", "visa"),
  defaultItem("tickets", "Tickets", "citius", "ticket"),
  defaultItem("insurance", "Travel insurance", "citius"),
  defaultItem("briefing", "Trip briefing", "traveller"),
  defaultItem("packing", "Packing", "traveller"),
  defaultItem("airport-reporting", "Airport reporting", "traveller"),
];

function cleanText(raw: string, limit: number) {
  const text = raw.replace(WHITESPACE, " ").trim();
  if (text.length > limit) {
    throw new ConvexError(`Keep this under ${limit} characters: ${text.slice(0, 40)}…`);
  }
  return text;
}

function cleanDueDate(raw: string | null) {
  const date = raw?.trim();
  if (!date) {
    return null;
  }
  const time = ISO_DATE.test(date) ? Date.parse(`${date}T00:00:00Z`) : Number.NaN;
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new ConvexError("Choose a valid due date");
  }
  return date;
}

/** The items as they may be stored, in the order given. */
export function cleanChecklistItems(items: readonly ChecklistItem[]): ChecklistItem[] {
  if (items.length > MAX_CHECKLIST_ITEMS) {
    throw new ConvexError(`A checklist holds up to ${MAX_CHECKLIST_ITEMS} items`);
  }
  if (
    new Set(items.map(({ id }) => id)).size !== items.length ||
    !items.every(({ id }) => ITEM_ID.test(id))
  ) {
    throw new ConvexError(
      "This checklist has two items with the same id. Reload it and try again."
    );
  }
  const sources = items.flatMap(({ source }) => source ?? []);
  if (new Set(sources).size !== sources.length) {
    throw new ConvexError("Passport, visa and tickets can each be on the list once");
  }
  return items.map((item) => {
    const title = cleanText(item.title, MAX_TITLE);
    if (!title) {
      throw new ConvexError("Give every item a name");
    }
    if (item.source && item.kind !== "citius") {
      throw new ConvexError(
        `${title} follows the traveller's record, so travellers cannot tick it`
      );
    }
    return {
      dueDate: cleanDueDate(item.dueDate),
      id: item.id,
      kind: item.kind,
      note: cleanText(item.note ?? "", MAX_NOTE) || null,
      source: item.source,
      title,
    };
  });
}

/** A traveller's document status words, as the app shows them. */
export interface DocumentWords {
  passportStatus: string | null;
  ticketStatus: string | null;
  visaRequired: boolean;
  visaStatus: string | null;
}

function documentState(
  source: NonNullable<ChecklistItem["source"]>,
  words: DocumentWords
): ChecklistState {
  switch (source) {
    case "passport":
      return words.passportStatus === "Received" ? "done" : "todo";
    case "ticket":
      return words.ticketStatus === "Issued" ? "done" : "todo";
    case "visa":
      if (!words.visaRequired || words.visaStatus === "Not Required") {
        return "not_needed";
      }
      return words.visaStatus === "Approved" ? "done" : "todo";
    default:
      return source satisfies never;
  }
}

type StoredState = Pick<
  Doc<"travellerChecklistStates">,
  "itemId" | "setBy" | "state" | "updatedAt"
>;

interface ItemState {
  state: ChecklistState;
  updatedAt: number | null;
}

/** Where one traveller stands on one item. */
export function itemState(
  item: ChecklistItem,
  words: DocumentWords,
  stored: StoredState | undefined
): ItemState {
  if (item.source) {
    return { state: documentState(item.source, words), updatedAt: null };
  }
  // A traveller's own tick never confirms an item that staff have since made Citius's to confirm.
  if (!stored || (item.kind === "citius" && stored.setBy === "traveller")) {
    return { state: "todo", updatedAt: null };
  }
  return { state: stored.state, updatedAt: stored.updatedAt };
}

/**
 * Whether a traveller in `state` is behind on `item` on the day `today`: it is still to do, and its
 * day has passed or it has none. Due today is not late yet. Every count of who is behind uses this.
 */
export function isBehind(
  item: Pick<ChecklistItem, "dueDate">,
  state: ChecklistState,
  today: string
): boolean {
  return state === "todo" && (item.dueDate === null || item.dueDate < today);
}

export async function checklistOf(ctx: Ctx, jobCardId: Id<"jobCards">) {
  return await ctx.db
    .query("travellerChecklists")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .unique();
}

/** One traveller's stored states on one trip, by item. */
export async function storedStates(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  travellerId: Id<"travellers">
) {
  const rows = await ctx.db
    .query("travellerChecklistStates")
    .withIndex("by_travellerId_and_jobCardId_and_itemId", (q) =>
      q.eq("travellerId", travellerId).eq("jobCardId", jobCardId)
    )
    .take(MAX_STATES_PER_TRAVELLER);
  return new Map(rows.map((row) => [row.itemId, row]));
}

export async function storedState(
  ctx: Ctx,
  key: { itemId: string; jobCardId: Id<"jobCards">; travellerId: Id<"travellers"> }
) {
  return await ctx.db
    .query("travellerChecklistStates")
    .withIndex("by_travellerId_and_jobCardId_and_itemId", (q) =>
      q.eq("travellerId", key.travellerId).eq("jobCardId", key.jobCardId).eq("itemId", key.itemId)
    )
    .unique();
}

/**
 * The published list as the customer app reads it, a row per item for each of `people`: the caller,
 * then the minors in their care. Undefined while nothing is published.
 */
export async function publicChecklist(
  ctx: Ctx,
  jobCardId: Id<"jobCards">,
  people: readonly (DocumentWords & { travellerId: Id<"travellers"> })[]
): Promise<Infer<typeof checklistRowsValidator> | undefined> {
  const items = (await checklistOf(ctx, jobCardId))?.published;
  if (!items) {
    return;
  }
  const rows = await Promise.all(
    people.map(async (person) => {
      const stored = await storedStates(ctx, jobCardId, person.travellerId);
      return items.map((item) => ({
        dueDate: item.dueDate,
        id: item.id,
        kind: item.kind,
        note: item.note,
        source: item.source,
        ...itemState(item, person, stored.get(item.id)),
        title: item.title,
        travellerId: person.travellerId,
      }));
    })
  );
  return rows.flat();
}
