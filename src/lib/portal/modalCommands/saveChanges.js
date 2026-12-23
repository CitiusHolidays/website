import {
  ChangedMeanwhileError,
  changedFields,
  formValue,
  sendChange,
  UnfinishedSaveError,
} from "@/lib/portal/recordChanges";
import { mapMutationError } from "@/lib/portal/runMutation";

/** What a form says when a save had nothing to write. */
export const NOTHING_CHANGED = "No changes to save.";

/** Leaves out the choices nobody made: the server takes one of its options or nothing, never "". */
export function withoutBlankChoices(values, choices) {
  const optional = new Set(choices);
  return Object.fromEntries(
    Object.entries(values).filter(([field, value]) => value !== "" || !optional.has(field))
  );
}

const isBlank = (value) => value === "" || value === null || value === undefined;

/** What the server just told, for the form: a field left alone shows it, a changed one stays. */
function refusedChange(error, { current, form, opened }) {
  const now = Object.fromEntries(
    Object.entries(error.now).map(([field, value]) => [field, formValue(value)])
  );
  const untouched = Object.entries(now).filter(
    ([field]) => field in form && JSON.stringify(current[field]) === JSON.stringify(opened[field])
  );
  return new UnfinishedSaveError(error.message, {
    cause: error,
    formPatch: { ...Object.fromEntries(untouched), _saved: { ...form._saved, ...error.now } },
    now,
  });
}

/** Sends a command that names what it was made on, and tells the form when the server refuses it. */
export async function sendSeen(form, { current, opened }, send) {
  try {
    await sendChange(send);
  } catch (error) {
    throw error instanceof ChangedMeanwhileError
      ? refusedChange(error, { current, form, opened })
      : error;
  }
}

/**
 * Saves what a person changed on a saved record, and nothing else, so that a colleague's change to
 * another field stays. `form._opened` holds what each field held before this person first changed
 * it; a form without it is saved whole. Returns false when there was nothing to write.
 *
 * @param {Record<string, any>} form
 * @param {{
 *   choices?: string[],
 *   filledByServer?: string[],
 *   openedValues?: Record<string, any>,
 *   send: (values: Record<string, any>) => Promise<unknown>,
 *   together?: import("@/lib/portal/recordChanges").FieldsTogether,
 *   toValues: (form: Record<string, any>) => Record<string, any>,
 *   unchecked?: string[],
 * }} command `choices` may not be sent blank. `filledByServer` are the fields the server fills in
 * for a new record when the form leaves them blank. `openedValues` are starting values that
 * `toValues` cannot tell from the form. `unchecked` are fields the server cannot compare.
 */
export async function saveChanges(
  form,
  { choices = [], filledByServer = [], openedValues = {}, send, together, toValues, unchecked = [] }
) {
  const current = toValues(form);
  if (!form._opened) {
    await send(withoutBlankChoices(current, choices));
    return true;
  }
  const opened = {
    ...openedValues,
    ...toValues({ ...form, ...form._opened }),
    ...form._saved,
  };
  const change = changedFields({ current, opened, together });
  if (!change) {
    return false;
  }
  const notCompared = new Set(unchecked);
  const filledIn = new Set(form._created ? filledByServer : []);
  const seen = Object.fromEntries(
    Object.entries(change.seen).filter(
      ([field, value]) => !(notCompared.has(field) || (filledIn.has(field) && isBlank(value)))
    )
  );
  await sendSeen(form, { current, opened }, () =>
    send({ ...withoutBlankChoices(change.fields, choices), seen })
  );
  return true;
}

/**
 * Uploads the files of a record that is saved by now. When that fails, the form becomes the form of
 * that record: saving again changes the record or uploads the file, and never adds a second one.
 */
export async function uploadToSaved({ form, id, noun, shown = {}, upload }) {
  try {
    await upload();
  } catch (error) {
    const reason = mapMutationError(error, "Save again to send it.");
    throw new UnfinishedSaveError(`The ${noun} is saved, but the file is not. ${reason}`, {
      cause: error,
      filesLeft: error?.filesLeft,
      formPatch: {
        ...shown,
        _created: Boolean(form._created || !form.entityId),
        _opened: {},
        _saved: {},
        entityId: id,
      },
    });
  }
}
