import { ConvexError, type Infer, v } from "convex/values";
import { formatMoney } from "../lib/money";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "../lib/runtimeValues";
import { assertDateExists } from "./lib/validators";

/**
 * Two people can edit one record at the same time. A page therefore sends only what its person
 * changed, and names in `seen` what those fields held when the form was opened. The change is
 * refused, before anything is written, when someone else saved another value meanwhile. A call
 * without `seen` writes over it, as before.
 */

const seenValueValidator = v.union(
  v.string(),
  v.number(),
  v.boolean(),
  v.null(),
  v.array(v.string())
);
export type SeenValue = Infer<typeof seenValueValidator>;
export type SeenValues = Record<string, SeenValue>;

export const seenArgs = { seen: v.optional(v.record(v.string(), seenValueValidator)) };

/** One field as its form shows it: the label there, the stored value, and that value in words. */
export interface SeenField {
  /** An amount nobody entered shows as blank in some forms and as 0 in others. */
  blankIsZero?: boolean;
  /** A new value has to be a day that exists. */
  isDate?: boolean;
  label: string;
  value: SeenValue | undefined;
  /** Left out for a link, whose stored value is an id: the message then says only that it changed. */
  words?: string;
}

const MAX_WORDS = 80;
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export const seenText = (label: string, value: string | undefined): SeenField => ({
  label,
  value: value ?? "",
  words: value ?? "",
});

export const seenDate = (label: string, value: string | undefined): SeenField => ({
  isDate: true,
  label,
  value: value ?? "",
  words: (value ?? "").replace(ISO_DAY, "$3/$2/$1"),
});

export const seenNumber = (label: string, value: number | null | undefined): SeenField => ({
  label,
  value: value ?? null,
  words: String(value ?? ""),
});

export const seenMoney = (
  label: string,
  value: number | undefined,
  currency?: string
): SeenField => ({
  blankIsZero: true,
  label,
  value: value ?? 0,
  words: formatMoney(value, currency),
});

export const seenFlag = (label: string, value: boolean | undefined): SeenField => ({
  label,
  value: value ?? false,
  words: value ? "Yes" : "No",
});

/** A link to another record or person. `name` is what the form calls it, when that is at hand. */
export const seenLink = (
  label: string,
  id: string | null | undefined,
  name?: string
): SeenField => ({
  label,
  value: id ? String(id) : "",
  words: id ? name : "",
});

/** A missing text, number or flag reads as "", 0 or No in every form, so it equals those. */
function comparable(value: SeenValue | undefined, other: SeenValue | undefined) {
  if (Array.isArray(value)) {
    return JSON.stringify([...value].sort());
  }
  if (isRuntimeString(value)) {
    return value.trim();
  }
  if (value !== null && value !== undefined) {
    return value;
  }
  if (value === undefined && isRuntimeNumber(other)) {
    return 0;
  }
  if (value === undefined && isRuntimeBoolean(other)) {
    return false;
  }
  return "";
}

export function isSameSeenValue(one: SeenValue | undefined, other: SeenValue | undefined) {
  return comparable(one, other) === comparable(other, one);
}

function nowInWords({ label, words }: SeenField) {
  if (words === undefined) {
    return `“${label}” was changed`;
  }
  const text = words.trim();
  if (!text) {
    return `“${label}” is now empty`;
  }
  return `“${label}” is now ${text.length > MAX_WORDS ? `${text.slice(0, MAX_WORDS)}…` : text}`;
}

function changedMeanwhile(moved: [string, SeenField][]) {
  // A person is stored as an id and a name, which read the same here.
  const facts = [...new Set(moved.map(([, field]) => nowInWords(field)))];
  const last = facts.pop();
  const list = facts.length > 0 ? `${facts.join(", ")} and ${last}` : last;
  return new ConvexError({
    message: `${list}. Someone else saved that while this form was open, so your change is not saved yet. What you typed is still here. Check it, then save again to keep it.`,
    now: Object.fromEntries(moved.map(([name, { value }]) => [name, value ?? null])),
  });
}

/**
 * Refuses a change to a field that no longer holds what the person saw. A field that already holds
 * what they are saving is no conflict. Call it after the access checks and before the first write.
 * The refusal tells what the record holds, so first be sure this person's own lists show it all: a
 * tour manager may reach a Job Card but only one of its groups (`assertInGroup`).
 * It also refuses a new date that does not exist, with or without `seen`.
 */
export function assertStillAsSeen(
  args: { seen?: SeenValues },
  fields: Readonly<Record<string, SeenField>>
) {
  const sent = new Map<string, SeenValue | SeenValues | undefined>(Object.entries(args));
  for (const [name, { isDate, label, value }] of Object.entries(fields)) {
    const next = sent.get(name);
    if (isDate && isRuntimeString(next)) {
      assertDateExists(label, next, isRuntimeString(value) ? value : undefined);
    }
  }
  if (!args.seen) {
    return;
  }
  const moved = Object.entries(args.seen).flatMap(([name, seen]): [string, SeenField][] => {
    const field = fields[name];
    if (!field) {
      throw new ConvexError(`This form cannot check ${name}. Reload the page and try again.`);
    }
    // SAFETY: only `seen` itself holds an object, and no form field has that name.
    const next = sent.get(name) as SeenValue | undefined;
    const before = seen === null && field.blankIsZero ? 0 : seen;
    const kept =
      isSameSeenValue(field.value, before) ||
      (next !== undefined && isSameSeenValue(field.value, next));
    return kept ? [] : [[name, field]];
  });
  if (moved.length > 0) {
    throw changedMeanwhile(moved);
  }
}

/**
 * For a command whose fields are all required: with `seen`, only the fields it names were changed,
 * and every other one keeps the stored value whatever the page sent for it.
 */
export function withStoredValues<Args extends { seen?: SeenValues }>(
  args: Args,
  stored: Partial<Args>
): Args {
  const { seen } = args;
  if (!seen) {
    return args;
  }
  const untouched = Object.entries(stored).filter(([name]) => !(name in seen));
  return { ...args, ...Object.fromEntries(untouched) };
}
