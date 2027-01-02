import {
  ConvexError,
  type Infer,
  type ObjectType,
  type PropertyValidators,
  type Validator,
  v,
} from "convex/values";
import { type MutationCtx, mutation } from "../_generated/server";
import { formatMoney } from "../lib/money";
import { isRuntimeBoolean, isRuntimeNumber, isRuntimeString } from "../lib/runtimeValues";
import { assertDateExists } from "./lib/validators";

/**
 * Two people can edit one record at the same time. A page therefore sends only what its person
 * changed, and names in `seen` what those fields held when the form was opened. The change is
 * refused, before anything is written, when someone else saved another value meanwhile. A call
 * without `seen` writes over it, as before.
 *
 * Convex keeps every thrown error with its data in the function log, where a name, a phone number
 * or a reason for leave must never stand. So the error names the fields alone, and what they hold
 * goes to the page as the answer of the call (`answersClash`): answers are not logged.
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

const seenArgs = {
  /** The page reads a clash from the answer. One opened before it could gets the error alone. */
  answersClash: v.optional(v.boolean()),
  seen: v.optional(v.record(v.string(), seenValueValidator)),
};

const clashValidator = v.object({
  changedMeanwhile: v.object({
    /** What is saved now, in the words of the form. */
    message: v.string(),
    now: v.record(v.string(), seenValueValidator),
  }),
});

/** What the record holds, by the error that refused the change. Never on the error: it is logged. */
const clashes = new WeakMap<Error, Infer<typeof clashValidator>>();

/**
 * `mutation` for a command that takes `seen` and calls `assertStillAsSeen`. A page that asks for it
 * gets a clash as the answer. An answer does not roll back as an error does, so the check has to
 * come before the first write.
 */
export function seenMutation<
  Args extends PropertyValidators,
  Result,
  Returns extends Validator<Result, "required", string>,
>({
  args,
  handler,
  returns,
}: {
  args: Args;
  handler: (
    ctx: MutationCtx,
    args: ObjectType<Args> & { seen?: SeenValues }
  ) => Promise<Infer<Returns>>;
  returns: Returns;
}) {
  return mutation({
    args: { ...args, ...seenArgs },
    // The flag stays here: some handlers pass on, or digest, all they get.
    handler: async (ctx, { answersClash, ...sent }) => {
      try {
        // SAFETY: Convex has checked the call against `args` and `seenArgs` by now.
        return await handler(ctx, sent as ObjectType<Args> & { seen?: SeenValues });
      } catch (error) {
        const clash = answersClash && error instanceof Error ? clashes.get(error) : undefined;
        if (clash) {
          return clash;
        }
        throw error;
      }
    },
    returns: v.union(returns, clashValidator),
  });
}

/** One field as its form shows it: the label there, the stored value, and that value in words. */
export interface SeenField {
  /** An amount nobody entered shows as blank in some forms and as 0 in others. */
  blankIsZero?: boolean;
  /** A new value has to be a day that exists. */
  isDate?: boolean;
  /** Nobody has recorded it (ADR 0023): the value only stands in, and a form can show it as empty. */
  isGuess?: boolean;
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

function inOneList(items: string[]) {
  const last = items.slice(-1).join();
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${last}` : last;
}

function changedMeanwhile(moved: [string, SeenField][]) {
  // A person is stored as an id and a name, which read the same here.
  const facts = [...new Set(moved.map(([, field]) => nowInWords(field)))];
  const labels = [...new Set(moved.map(([, { label }]) => `“${label}”`))];
  const error = new ConvexError({
    message: `Someone else changed ${inOneList(labels)} while this form was open, so your change is not saved. What you typed is still here. Copy it, reload the page and enter it again.`,
    // A page from before `answersClash` shows the message of an error that has this.
    now: {},
  });
  clashes.set(error, {
    changedMeanwhile: {
      message: `${inOneList(facts)}. Someone else saved that while this form was open, so your change is not saved yet. What you typed is still here. Check it, then save again to keep it.`,
      now: Object.fromEntries(moved.map(([name, { value }]) => [name, value ?? null])),
    },
  });
  return error;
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
      (field.isGuess && before === "") ||
      (next !== undefined && isSameSeenValue(field.value, next));
    return kept ? [] : [[name, field]];
  });
  if (moved.length > 0) {
    throw changedMeanwhile(moved);
  }
}

/**
 * Which state of a row a screen shows, for a press that takes the whole row away. Only what somebody
 * changed moves it on: automatic rooms, counts and figures leave `updatedAt` as it is. A screen whose
 * rows have no version yet belongs to an older server and sends none.
 */
export const versionOf = ({ updatedAt }: { updatedAt: number }) => String(updatedAt);

/** A delete says with this which state its person saw. Without it nothing is compared, as before. */
export const seenVersionArgs = { seenVersion: v.optional(v.string()) };

/**
 * Refuses to delete what somebody changed since this person saw it. Call it after the access checks.
 * The words name nobody: an error is logged.
 */
export function assertNotChangedSince(
  row: { updatedAt: number },
  seenVersion: string | undefined,
  refusal: string
) {
  if (seenVersion !== undefined && seenVersion !== versionOf(row)) {
    throw new ConvexError(refusal);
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
