import type { Doc } from "../_generated/dataModel";
import { SET_BY_STAFF } from "../lib/keyedHashFormat";
import { keyedHashOf } from "../lib/passportPayloadCrypto";
import { fingerprint, printsOf } from "./importSavedValues";

/**
 * Which values of a traveller are staff's own. An import takes a value for its own as long as it still
 * has the fingerprint the last upload left in `importedValues`, so a value staff set to the same word,
 * or set back to it, would follow the next sheet. Staff's actions put this mark in the place of the
 * fingerprint. No value has it for a fingerprint, so the import keeps such a value and shows the
 * difference, and the person uploading can still choose the sheet's.
 */

type Traveller = Doc<"travellers">;
/** A field as `importedValues` names it. */
export type SheetField =
  | "biometricAppointmentDate"
  | "foodPreference"
  | "guestType"
  | "hotelAllocation"
  | "paymentType"
  | "roomType"
  | "travelBatch"
  | "travelHub"
  | "visaNotes"
  | "visaRequired"
  | "visaStatus";

const valuesOf = (traveller: Traveller) => new Map(Object.entries(printsOf(traveller)));

/**
 * The `importedValues` after staff's change `patch`: theirs is every value it changes, every one it
 * makes a recorded value (ADR 0023), and those they `chose` though they stay the same.
 */
export function staffValuesAfter(
  before: Traveller,
  patch: Partial<Traveller>,
  chose: readonly SheetField[] = []
) {
  const after = { ...before, ...patch };
  const [old, now] = [valuesOf(before), valuesOf(after)];
  const unrecorded = new Set<string>(after.notRecordedFields);
  const theirs = [
    ...[...new Set([...old.keys(), ...now.keys()])].filter(
      (field) => old.get(field) !== now.get(field)
    ),
    ...(before.notRecordedFields ?? []).filter((field) => !unrecorded.has(field)),
    ...chose,
  ];
  return theirs.length > 0
    ? {
        ...before.importedValues,
        ...Object.fromEntries(theirs.map((field) => [field, SET_BY_STAFF])),
      }
    : before.importedValues;
}

/**
 * The `importedValues` of a guest staff typed in: every value is theirs, and an empty one is free for a
 * sheet. `notTyped` names values the form never asked for and only sent along.
 */
export function typedValues(guest: Traveller, notTyped: Iterable<string>) {
  const skipped = new Set(notTyped);
  return Object.fromEntries(
    Object.keys(printsOf(guest))
      .filter((field) => !skipped.has(field))
      .map((field) => [field, SET_BY_STAFF])
  );
}

/** Whether staff's own visa notes have to be looked up for `keepStaffValues`. */
export const hasStaffNotes = ({ importedValues }: Traveller) =>
  importedValues?.visaNotes === SET_BY_STAFF;

/**
 * An import writes a fingerprint for every value that equals the sheet's. A value that is staff's and
 * that this write does not change stays theirs; one the person uploading took from the sheet does not.
 */
export async function keepStaffValues(
  before: Traveller,
  patch: Partial<Traveller>,
  savedVisaNotes: string
) {
  const { importedValues } = patch;
  const theirs = Object.entries(before.importedValues ?? {}).filter(
    ([, mark]) => mark === SET_BY_STAFF
  );
  if (!importedValues || theirs.length === 0) {
    return patch;
  }
  const [old, now] = [valuesOf(before), valuesOf({ ...before, ...patch })];
  // The notes are on the visa record, which an import writes after the guest.
  const notes = importedValues.visaNotes;
  if (notes && notes !== SET_BY_STAFF) {
    old.set("visaNotes", await keyedHashOf(fingerprint(savedVisaNotes)));
    now.set("visaNotes", notes);
  }
  return {
    ...patch,
    importedValues: {
      ...importedValues,
      ...Object.fromEntries(theirs.filter(([field]) => old.get(field) === now.get(field))),
    },
  };
}
