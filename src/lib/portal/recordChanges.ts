import { isJsonObject, type JsonValue } from "../jsonValue";
import { isRuntimeBoolean, isRuntimeObject, isRuntimeString } from "../runtimeValues";

/** The fields a save command takes, by the names the server gives them. */
export type CommandValues = Record<string, JsonValue>;
type SeenValue = boolean | null | number | string | string[];

/**
 * A field that is wrong without another one, and the fields that then go with it. An amount means
 * nothing without its currency, so a change to one sends and checks both.
 */
export type FieldsTogether = Readonly<Record<string, readonly string[]>>;

/** Fields that all go together, whichever of them changed. */
export function allTogether(...fields: string[]): FieldsTogether {
  return Object.fromEntries(fields.map((field) => [field, fields]));
}

const isSame = (one: JsonValue, other: JsonValue) =>
  JSON.stringify(one ?? "") === JSON.stringify(other ?? "");

/**
 * What a person changed on a saved record: the fields to send, and in `seen` what those held when
 * the person started, for the server to compare. Null when nothing changed.
 */
export function changedFields({
  current,
  opened,
  together = {},
}: {
  current: CommandValues;
  opened: CommandValues;
  together?: FieldsTogether;
}) {
  const changed = Object.keys(current).filter(
    (field) => current[field] !== undefined && !isSame(current[field], opened[field])
  );
  if (changed.length === 0) {
    return null;
  }
  const names = new Set(changed.flatMap((field) => [field, ...(together[field] ?? [])]));
  const pick = (values: CommandValues) =>
    Object.fromEntries([...names].flatMap((field) => withValue(field, values[field])));
  return {
    fields: pick(current),
    // SAFETY: a form's fields hold only the kinds of value the server's `seen` takes.
    seen: pick(opened) as Record<string, SeenValue>,
  };
}

const withValue = (field: string, value: JsonValue): [string, JsonValue][] =>
  value === undefined ? [] : [[field, value]];

/** The server refused a change because someone else had saved another value. Nothing was written. */
export class ChangedMeanwhileError extends Error {
  /** What each of those fields holds now. */
  readonly now: CommandValues;

  constructor(message: string, now: CommandValues) {
    super(message);
    this.name = "ChangedMeanwhileError";
    this.now = now;
  }
}

function changedMeanwhile(error: Error): ChangedMeanwhileError | null {
  const data = "data" in error && isRuntimeObject(error.data) ? error.data : null;
  if (!(data && "now" in data && "message" in data)) {
    return null;
  }
  const { message, now } = data;
  return isJsonObject(now) && isRuntimeString(message)
    ? new ChangedMeanwhileError(message, now)
    : null;
}

/** Sends a change. A refusal by the server's check arrives as a `ChangedMeanwhileError`. */
export async function sendChange<Result>(send: () => Promise<Result>): Promise<Result> {
  try {
    return await send();
  } catch (error) {
    throw (error instanceof Error && changedMeanwhile(error)) || error;
  }
}

/** A command value as a form field holds it: text, with Yes or No for a flag. */
export function formValue(value: JsonValue): JsonValue {
  if (Array.isArray(value)) {
    return value;
  }
  if (isRuntimeBoolean(value)) {
    return value ? "Yes" : "No";
  }
  return String(value ?? "");
}

interface OpenedForm {
  _opened?: CommandValues;
  _saved?: CommandValues;
  entityId?: string;
  queryId?: string;
  visaRecordId?: string;
}

/** Team fields that belong to the selected Query, never to the Query chosen before it. */
const TEAM_FIELDS = ["staffId", "ticketingScope", "ticketingStaffId"] as const;

/**
 * A form after a person changes some fields. It keeps in `_opened` what each held before they first
 * changed it, which is what `shown` holds: a form can show a live record under what was typed.
 */
export function changeForm<Form extends OpenedForm>(form: Form, shown: Form, patch: Partial<Form>) {
  if (patch.visaRecordId !== undefined && patch.visaRecordId !== form.visaRecordId) {
    // Another visa record in the same form. The patch holds its values: the person starts there.
    return { ...form, ...patch, _opened: {}, _saved: {} };
  }
  if (!form.entityId && patch.queryId !== undefined && patch.queryId !== form.queryId) {
    // Another Query in a new form: its team fields start from the chosen record (blank when the
    // patch has none), never from the previous Query. Earlier edits to them are forgotten.
    const patchValues = new Map(Object.entries(patch));
    const teamFields: Record<string, string> = {};
    for (const field of TEAM_FIELDS) {
      const chosen = patchValues.get(field);
      teamFields[field] = isRuntimeString(chosen) ? chosen : "";
    }
    return {
      ...form,
      ...teamFields,
      ...patch,
      _opened: { ...form._opened, ...teamFields },
      _saved: {},
    };
  }
  const held = Object.entries(shown).filter(([field]) => field in patch);
  return { ...form, ...patch, _opened: { ...Object.fromEntries(held), ...form._opened } };
}

/**
 * After a refusal: the form now starts from what is saved. A field this person left alone takes
 * the new value; a field they changed keeps what they typed.
 */
export function startFromSaved<Draft extends object>(
  draft: Draft,
  opened: Draft,
  now: Partial<Draft>
) {
  const typed = new Map<string, JsonValue>(Object.entries(draft));
  const started = new Map<string, JsonValue>(Object.entries(opened));
  const untouched = Object.entries(now).filter(([field]) =>
    isSame(typed.get(field), started.get(field))
  );
  return {
    draft: { ...draft, ...Object.fromEntries(untouched) },
    opened: { ...opened, ...now },
  };
}

/** A form's save that did not finish, with what the form keeps for the next press. */
export class UnfinishedSaveError extends Error {
  /** The files that are still to be uploaded. */
  readonly filesLeft: File[] | undefined;
  readonly formPatch: CommandValues;
  /** What the fields that someone else changed hold now, as a form holds them. */
  readonly now: CommandValues;

  constructor(
    message: string,
    {
      cause,
      filesLeft,
      formPatch,
      now = {},
    }: { cause: Error; filesLeft?: File[]; formPatch: CommandValues; now?: CommandValues }
  ) {
    super(message, { cause });
    this.name = "UnfinishedSaveError";
    this.filesLeft = filesLeft;
    this.formPatch = formPatch;
    this.now = now;
  }
}
