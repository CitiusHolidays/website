import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { fitsByNameParts, type GuestIndex, isNameOnlyKey } from "./importProcessor";
import type { internalPassengerImportRow } from "./importRowValidators";
import {
  GUEST_ON_ANOTHER_ROW_MESSAGE,
  passportHashesOf,
  SAME_NAME_GUESTS_MESSAGE,
} from "./importWorkerPolicy";
import { storedLastFours } from "./lib/passportFields";
import { fullNameKey, sharedNameKeys } from "./lib/travellerNames";
import { payloadNumberHash, readPassportPayload } from "./passportDetailsWrite";
import { normalizeContact, normalizeIsoDate } from "./travellerGuardianPolicy";

/** A passport number on the sheet: the hashes it may be stored under, and its last four. */
const sheetPassportNumberFields = {
  passportLastFour: v.optional(v.string()),
  passportNumberHash: v.optional(v.string()),
  passportNumberSpacedHash: v.optional(v.string()),
};
export const sheetPassportNumberValidator = v.object(sheetPassportNumberFields);
type SheetPassportNumber = Infer<typeof sheetPassportNumberValidator>;

/** What the whole sheet's rows of one name are told apart by. */
const sheetPersonFields = {
  contactNo: v.optional(v.string()),
  fullName: v.string(),
  givenName: v.optional(v.string()),
  importKey: v.string(),
  surname: v.optional(v.string()),
};
/** A row that comes in another request of the sheet, as the browser sends it. */
export const publicSheetMateValidator = v.object({
  ...sheetPersonFields,
  dateOfBirth: v.optional(v.string()),
  isEarlier: v.boolean(),
  passportNumber: v.optional(v.string()),
});
export const sheetMateValidator = v.object({
  ...sheetPersonFields,
  ...sheetPassportNumberFields,
  birthDate: v.optional(v.string()),
  isEarlier: v.boolean(),
});

type PassengerImportRow = Infer<typeof internalPassengerImportRow>;
type SheetPerson = Omit<Infer<typeof sheetMateValidator>, "isEarlier">;
type Guest = Doc<"travellers">;

/**
 * Finds guests by passport number. A record from before numbers were hashed without their spaces
 * tells its number only when it is opened, so those that could have it are, once each.
 */
export function guestsByNumber(index: GuestIndex) {
  const opened = new Map<Id<"travellers">, Promise<string | undefined>>();
  const openedHash = ({ encryptedPayload, travellerId }: Doc<"passportDetails">) => {
    const hash = opened.get(travellerId) ?? payloadNumberHash(encryptedPayload);
    opened.set(travellerId, hash);
    return hash;
  };
  return async (number: SheetPassportNumber) => {
    const { passportLastFour, passportNumberHash } = number;
    const known = passportHashesOf(number)
      .map((passportHash) => index.byPassportHash.get(passportHash))
      .find(Boolean);
    if (known || !passportNumberHash) {
      return known ?? null;
    }
    const lastFours = new Set(storedLastFours(passportLastFour ?? ""));
    const possible = [...index.passports.values()].filter(
      (saved) => !(saved.passportNumberHash && saved.lastFour) || lastFours.has(saved.lastFour)
    );
    const hashes = await Promise.all(possible.map(openedHash));
    const holder = possible[hashes.indexOf(passportNumberHash)];
    return (holder && index.byId.get(holder.travellerId)) ?? null;
  };
}

/**
 * The guests a row can mean by its name, and the one it does mean. A name-only import key is no
 * better than the name: it counts only while nobody has the row's full name now.
 */
function guestsOfName(index: GuestIndex, row: SheetPerson) {
  const named = new Map(
    [...sharedNameKeys(row)]
      .flatMap((key) => index.byName.get(key) ?? [])
      .map((guest) => [guest._id, guest])
  );
  const hasFullName = (guest: Guest) => fullNameKey(guest) === fullNameKey(row);
  const keyed = index.byImportKey.get(row.importKey);
  if (keyed && ![...named.values()].some(hasFullName)) {
    named.set(keyed._id, keyed);
  }
  const guests = [...named.values()];
  const [only] = guests;
  const isMeant =
    guests.length === 1 && (hasFullName(only) || only === keyed || fitsByNameParts(row, only));
  return { meant: isMeant ? only : null, named: guests };
}

const DAY_MS = 86_400_000;

/**
 * Whether two birth dates are one. Older imports could save a date a day early, or a two-digit year
 * as 20xx, so a guest saved that way is still known by the date the sheet shows.
 */
function isSameBirthDate(saved: string, onSheet: string) {
  const dayBefore = new Date(Date.parse(onSheet) - DAY_MS).toISOString().slice(0, 10);
  const centuryLater = `${Number(onSheet.slice(0, 4)) + 100}${onSheet.slice(4)}`;
  return [onSheet, dayBefore, centuryLater].includes(saved);
}

/** Null when one side does not say. */
const agree = (
  saved: string | null | undefined,
  onSheet: string | null | undefined,
  same = (left: string, right: string) => left === right
) => (saved && onSheet ? same(saved, onSheet) : null);

/** What a row and a guest with its name say of each other. */
interface Likeness {
  /** Null when one side has no birth date, or no phone below. */
  birthDate: boolean | null;
  hasOtherNumber: boolean;
  phone: boolean | null;
  sameKey: boolean;
}

async function likenessOf(index: GuestIndex, row: SheetPerson, guest: Guest): Promise<Likeness> {
  const saved = index.passports.get(guest._id);
  const details = saved && (await readPassportPayload(saved.encryptedPayload));
  return {
    birthDate: agree(
      normalizeIsoDate(details?.dateOfBirth),
      normalizeIsoDate(row.birthDate),
      isSameBirthDate
    ),
    // Only rows whose number nobody has are compared.
    hasOtherNumber: Boolean(
      row.passportNumberHash && (saved?.passportNumberHash || details?.number)
    ),
    phone: agree(normalizeContact(guest.contactNo).phone, normalizeContact(row.contactNo).phone),
    sameKey: guest.importKey === row.importKey,
  };
}

/** Another birth date is another person, and so is another phone when no birth date decides. */
const isAnotherPerson = ({ birthDate, phone }: Likeness) =>
  birthDate === false || (birthDate === null && phone === false);

/**
 * How well a row fits the guest it has the name of: null when they are two people. Another passport
 * number says so, but the same name and birth date with a new passport are one traveller.
 * The only row for the only guest of a name can correct a birth date or a phone, but not both.
 */
function fitOf(likeness: Likeness, isOnlyRow: boolean) {
  const { birthDate, hasOtherNumber, phone, sameKey } = likeness;
  const isOther = isOnlyRow ? birthDate === false && phone === false : isAnotherPerson(likeness);
  return isOther || (hasOtherNumber && !birthDate)
    ? null
    : [birthDate, phone, sameKey].filter(Boolean).length;
}

export interface RowMatch {
  /** Null for a row that adds a guest, and for a refused one. */
  match: Guest | null;
  /** Why nobody can tell which guest the row means. */
  refusal?: string;
}

/**
 * The guest each row of the sheet means. A passport number finds its guest, then an import key that
 * says more than the name. The rows left over are told apart by name, and two rows are two people:
 * a guest whom another row has is not theirs. One guest left by name is the row's unless their
 * details say otherwise (`fitOf`); when several rows could mean them, the one that fits best has
 * them, then the one that comes first. Everybody else is added.
 */
export async function matchSheetRows(
  index: GuestIndex,
  sheet: {
    /** The rows of the sheet's other requests that share a name with one here. */
    mates: Infer<typeof sheetMateValidator>[];
    otherPassportNumbers: SheetPassportNumber[];
    rows: PassengerImportRow[];
  }
): Promise<RowMatch[]> {
  const earlier = sheet.mates.filter(({ isEarlier }) => isEarlier);
  const later = sheet.mates.filter(({ isEarlier }) => !isEarlier);
  const people: SheetPerson[] = [...earlier, ...sheet.rows, ...later];
  const guestByNumber = guestsByNumber(index);
  const [byNumber, elsewhere] = await Promise.all([
    Promise.all(people.map(guestByNumber)),
    Promise.all(sheet.otherPassportNumbers.map(guestByNumber)),
  ]);
  const withNumberOnSheet = new Set(
    [...byNumber, ...elsewhere].flatMap((guest) => (guest ? [guest._id] : []))
  );
  const found = people.map(
    (person, position) =>
      byNumber[position] ??
      (isNameOnlyKey(person) ? undefined : index.byImportKey.get(person.importKey))
  );
  const taken = new Set([
    ...withNumberOnSheet,
    ...found.flatMap((guest) => (guest ? [guest._id] : [])),
  ]);

  const byName = people.map((person) => guestsOfName(index, person));
  const contenders = new Map<Id<"travellers">, number>();
  for (const { meant } of byName) {
    if (meant) {
      contenders.set(meant._id, (contenders.get(meant._id) ?? 0) + 1);
    }
  }
  const rivals = new Map<Id<"travellers">, { fit: number; position: number }>();
  const likenesses = await Promise.all(
    people.map((person, position) =>
      Promise.all(byName[position].named.map((guest) => likenessOf(index, person, guest)))
    )
  );
  for (const [position, { meant }] of byName.entries()) {
    const isOpen = meant && !found[position] && !taken.has(meant._id);
    const fit = isOpen ? fitOf(likenesses[position][0], contenders.get(meant._id) === 1) : null;
    if (meant && fit !== null && fit > (rivals.get(meant._id)?.fit ?? -1)) {
      rivals.set(meant._id, { fit, position });
    }
  }

  return sheet.rows.map((row, offset) => {
    const position = earlier.length + offset;
    const { meant, named } = byName[position];
    const guest = found[position];
    const result = (match: Guest | null, refusal?: string) => ({
      match: refusal ? null : match,
      refusal,
    });
    if (byNumber[position]) {
      return result(byNumber[position]);
    }
    // The row's number is nobody's, and a guest it may mean has their own on another row.
    const mayMeanOneOnAnotherRow = named.some(
      ({ _id }, place) =>
        row.passportNumberHash &&
        withNumberOnSheet.has(_id) &&
        !isAnotherPerson(likenesses[position][place])
    );
    if (guest) {
      const isOnAnotherRow = row.passportNumberHash && withNumberOnSheet.has(guest._id);
      return result(guest, isOnAnotherRow ? GUEST_ON_ANOTHER_ROW_MESSAGE : undefined);
    }
    if (named.every(({ _id }) => taken.has(_id))) {
      return result(null, mayMeanOneOnAnotherRow ? GUEST_ON_ANOTHER_ROW_MESSAGE : undefined);
    }
    if (named.length > 1) {
      return result(null, SAME_NAME_GUESTS_MESSAGE);
    }
    const isRows = meant && rivals.get(meant._id)?.position === position;
    return result(isRows ? meant : null);
  });
}
