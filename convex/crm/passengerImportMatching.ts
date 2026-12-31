import { type Infer, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { propertiesWhen } from "../lib/runtimeValues";
import { earlierRowValuesValidator, importKeysOf, passportHashesOf } from "./earlierImportValues";
import type { GuestIndex, ImportGuest } from "./importGuests";
import { fitsByNameParts, isNameOnlyKey } from "./importProcessor";
import type { internalPassengerImportRow } from "./importRowValidators";
import {
  GUEST_ON_ANOTHER_ROW_MESSAGE,
  IMPORT_CONFLICT_MESSAGE,
  IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
  LONGER_NAME_MESSAGE,
  OTHER_NUMBER_MESSAGE,
  SAME_NAME_GUESTS_MESSAGE,
} from "./importWorkerPolicy";
import { comparedPassportNumber, storedLastFours } from "./lib/passportFields";
import { fullNameKey, nameWordsKey, sameTravellerName, sharedNameKeys } from "./lib/travellerNames";
import type { IntroducedPassport } from "./passengerImportOperations";
import { readPassportPayload } from "./passportDetailsWrite";
import { normalizeContact, normalizeIsoDate } from "./travellerGuardianPolicy";

type PassengerImportRow = Infer<typeof internalPassengerImportRow>;
type Guest = ImportGuest;
type TravellerIdentity = Pick<Guest, "givenName" | "fullName" | "surname">;

/** A passport number on the sheet: the hashes it may be stored under, and its last four. */
const sheetPassportNumberFields = {
  earlier: v.optional(earlierRowValuesValidator),
  passportLastFour: v.optional(v.string()),
  passportNumberHash: v.optional(v.string()),
  passportNumberSpacedHash: v.optional(v.string()),
};
export const sheetPassportNumberValidator = v.object(sheetPassportNumberFields);
export type SheetPassportNumber = Infer<typeof sheetPassportNumberValidator>;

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
  importKeyIsName: v.optional(v.boolean()),
  isEarlier: v.boolean(),
});

type SheetMate = Infer<typeof sheetMateValidator>;
type SheetPerson = Omit<SheetMate, "isEarlier">;

/** The status of one row of the sheet against the guests of the Job Card. */
export interface SheetRowMatch {
  basis: "importKey" | "name" | "passport";
  match: Guest | null;
  /** What the preview says of a row it saves. */
  note?: string;
  refusal?: string;
  sameNameTravellerIds: Id<"travellers">[];
}

export interface SheetMatchingResult {
  guestsWithNumberOnSheet: Id<"travellers">[];
  matches: SheetRowMatch[];
}

export function wasIntroducedForName(
  introducedPassports: readonly IntroducedPassport[],
  holder: Guest,
  number: Pick<SheetPassportNumber, "passportNumberHash" | "passportNumberSpacedHash">,
  names: TravellerIdentity
) {
  // An import of before kept the hash of the number as it was typed.
  const hashes = [number.passportNumberHash, number.passportNumberSpacedHash];
  return (
    number.passportNumberHash !== undefined &&
    introducedPassports.some(
      (introduced) =>
        introduced.travellerId === holder._id && hashes.includes(introduced.passportNumberHash)
    ) &&
    !sameTravellerName(holder, names)
  );
}

/**
 * Finds every guest holding a passport number. A record from before numbers were hashed without
 * their spaces tells its number only when it is opened, so those that could have it are, once
 * each. A number this import operation gave a guest of another name does not make them this row's
 * guest, so staff still have to correct the Job Card for the row to go through. A known holder
 * with the row's name already settles the row, so legacy records stay unopened.
 */
interface PassportNumberReader {
  holdsAnyOf: (guest: Guest, numbers: readonly SheetPassportNumber[]) => Promise<boolean>;
}

function sheetPassportFacts(numbers: readonly SheetPassportNumber[]) {
  const hashes = new Set<string>();
  const lastFours = new Set<string>();
  for (const number of numbers) {
    if (!number.passportNumberHash) {
      continue;
    }
    for (const hash of passportHashesOf(number)) {
      hashes.add(hash);
    }
    for (const lastFour of storedLastFours(number.passportLastFour ?? "")) {
      lastFours.add(lastFour);
    }
  }
  return { hashes, lastFours };
}

/** Whether a saved number can be one with these last fours, though its hash is not theirs. */
function mayHoldLastFour({ passport }: Guest, lastFours: ReadonlySet<string>) {
  return (
    passport !== undefined &&
    (!(passport.passportNumberHash && passport.lastFour) || lastFours.has(passport.lastFour))
  );
}

function passportNumberReader(index: GuestIndex): PassportNumberReader {
  const holdsAnyOf = async (guest: Guest, numbers: readonly SheetPassportNumber[]) => {
    const { hashes, lastFours } = sheetPassportFacts(numbers);
    if (hashes.size === 0) {
      return false;
    }
    if (guest.passport?.passportNumberHash && hashes.has(guest.passport.passportNumberHash)) {
      return true;
    }
    return mayHoldLastFour(guest, lastFours) && hashes.has((await index.openedHash(guest)) ?? "");
  };
  return { holdsAnyOf };
}

/** Finds the guests who can hold a number by its last four, without going over all for each number. */
function guestsByLastFour(index: GuestIndex) {
  const byLastFour = new Map<string, Guest[]>();
  const unknown: Guest[] = [];
  for (const guest of index.byId.values()) {
    const { lastFour, passportNumberHash } = guest.passport ?? {};
    if (lastFour && passportNumberHash) {
      byLastFour.set(lastFour, [...(byLastFour.get(lastFour) ?? []), guest]);
    } else if (guest.passport) {
      unknown.push(guest);
    }
  }
  return (lastFours: Iterable<string>) => [
    ...unknown,
    ...[...lastFours].flatMap((lastFour) => byLastFour.get(lastFour) ?? []),
  ];
}

export function guestsByNumber(
  index: GuestIndex,
  introducedPassports: readonly IntroducedPassport[]
) {
  const mayHold = guestsByLastFour(index);
  const knownHolders = (number: SheetPassportNumber) => {
    const holders: Guest[] = [];
    for (const passportHash of passportHashesOf(number)) {
      holders.push(...(index.byPassportHash.get(passportHash) ?? []));
    }
    return holders;
  };
  const legacyHolders = async (number: SheetPassportNumber) => {
    const { passportLastFour, passportNumberHash } = number;
    if (!passportNumberHash) {
      return [];
    }
    const possible = mayHold(new Set(storedLastFours(passportLastFour ?? "")));
    const hashes = await Promise.all(possible.map(index.openedHash));
    return possible.filter((_guest, position) => hashes[position] === passportNumberHash);
  };
  return async (number: SheetPassportNumber, names?: TravellerIdentity) => {
    const known = knownHolders(number);
    const eligible = (holder: Guest) =>
      names === undefined || !wasIntroducedForName(introducedPassports, holder, number, names);
    const eligibleKnown = [...new Map(known.map((holder) => [holder._id, holder])).values()].filter(
      eligible
    );
    if (names !== undefined && eligibleKnown.some((holder) => sameTravellerName(holder, names))) {
      return eligibleKnown;
    }
    const legacy = await legacyHolders(number);
    const holders = new Map<Id<"travellers">, Guest>();
    for (const holder of [...known, ...legacy]) {
      holders.set(holder._id, holder);
    }
    return [...holders.values()].filter(eligible);
  };
}

/** The guest a row's number means when several guests hold it, preferring the one with its name. */
export function numberMatchOf<Holder extends TravellerIdentity>(
  holders: readonly Holder[],
  names: TravellerIdentity
) {
  return holders.find((holder) => sameTravellerName(holder, names)) ?? holders[0] ?? null;
}

/** The guests saved with a row's import key, now or before keys were hashed. */
function guestsByImportKey(index: GuestIndex, person: Pick<SheetPerson, "earlier" | "importKey">) {
  return [...new Set(importKeysOf(person).flatMap((key) => index.byImportKey.get(key) ?? []))];
}

/** The same for a key that says more than the name. Several guests mean nobody: staff must say. */
const guestsByOwnKey = (index: GuestIndex, person: SheetPerson) =>
  isNameOnlyKey(person) ? [] : guestsByImportKey(index, person);

const onlyOne = (guests: Guest[]) => (guests.length === 1 ? guests[0] : undefined);

/**
 * The guests a row can mean by its name, and the one it does mean. A name-only import key is no
 * better than the name: it counts only while nobody has the row's full name now.
 */
function guestsOfName(index: GuestIndex, person: SheetPerson) {
  const named = new Map<Id<"travellers">, Guest>();
  for (const key of sharedNameKeys(person)) {
    for (const guest of index.byName.get(key) ?? []) {
      named.set(guest._id, guest);
    }
  }
  const hasFullName = (guest: Guest) => fullNameKey(guest) === fullNameKey(person);
  const byKey = guestsByImportKey(index, person);
  if (![...named.values()].some(hasFullName)) {
    for (const guest of byKey) {
      named.set(guest._id, guest);
    }
  }
  const guests = [...named.values()];
  const [only] = guests;
  const isMeant =
    guests.length === 1 &&
    (hasFullName(only) ||
      byKey.includes(only) ||
      // The same words in any order are the name. Birth date and phone then say whether it is them.
      nameWordsKey(only) === nameWordsKey(person) ||
      fitsByNameParts({ ...person, passportNumberHash: undefined }, only));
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

async function likenessOf(index: GuestIndex, person: SheetPerson, guest: Guest): Promise<Likeness> {
  const saved = await index.passportOf(guest._id);
  const details = saved && (await readPassportPayload(saved.encryptedPayload));
  return {
    birthDate: agree(
      normalizeIsoDate(details?.dateOfBirth),
      normalizeIsoDate(person.birthDate),
      isSameBirthDate
    ),
    // Only rows whose number nobody has are compared.
    hasOtherNumber: Boolean(
      person.passportNumberHash &&
        (saved?.passportNumberHash || comparedPassportNumber(details?.number))
    ),
    phone: agree(normalizeContact(guest.contactNo).phone, normalizeContact(person.contactNo).phone),
    sameKey: importKeysOf(person).includes(guest.importKey ?? ""),
  };
}

/** Another birth date is another person, and so is another phone when no birth date decides. */
const isAnotherPerson = ({ birthDate, phone }: Likeness) =>
  birthDate === false || (birthDate === null && phone === false);

/**
 * How well a row fits the guest it has the name of: null when they are two people. Another passport
 * number says so, but the same name and birth date with a new passport are one traveller, and so are the
 * same name and phone when no birth date tells: the saved number stays until somebody takes the sheet's.
 * The only row for the only guest of a name can correct a birth date or a phone, but not both.
 */
function fitOf(likeness: Likeness, isOnlyRow: boolean) {
  const { birthDate, hasOtherNumber, phone, sameKey } = likeness;
  const isOther = isOnlyRow ? birthDate === false && phone === false : isAnotherPerson(likeness);
  return isOther || (hasOtherNumber && !(birthDate || (birthDate === null && phone)))
    ? null
    : [birthDate, phone, sameKey].filter(Boolean).length;
}

function personPassportNumberFields({
  earlier,
  passportLastFour,
  passportNumberHash,
  passportNumberSpacedHash,
}: PassengerImportRow | SheetMate): SheetPassportNumber {
  return { earlier, passportLastFour, passportNumberHash, passportNumberSpacedHash };
}

interface NamedCandidate {
  meant: Guest | null;
  named: Guest[];
}

async function addWeakCandidates(
  index: GuestIndex,
  sheet: {
    mates: SheetMate[];
    otherPassportNumbers: SheetPassportNumber[];
    rows: PassengerImportRow[];
  },
  {
    byName,
    numberHolders,
    reader,
    rowOffset,
    withNumberOnSheet,
  }: {
    byName: NamedCandidate[];
    numberHolders: Guest[][];
    reader: PassportNumberReader;
    rowOffset: number;
    withNumberOnSheet: Set<Id<"travellers">>;
  }
) {
  const weakCandidates = new Set<Id<"travellers">>();
  for (const [offset, row] of sheet.rows.entries()) {
    const position = rowOffset + offset;
    if (!row.passportNumberHash || numberMatchOf(numberHolders[position] ?? [], row)) {
      continue;
    }
    const candidates = new Set<Id<"travellers">>();
    for (const guest of guestsByOwnKey(index, row)) {
      candidates.add(guest._id);
    }
    for (const guest of byName[position]?.named ?? []) {
      candidates.add(guest._id);
    }
    for (const candidate of candidates) {
      if (!withNumberOnSheet.has(candidate)) {
        weakCandidates.add(candidate);
      }
    }
  }
  if (weakCandidates.size === 0) {
    return;
  }
  const sheetNumbers: SheetPassportNumber[] = [
    ...sheet.rows.map(personPassportNumberFields),
    ...sheet.otherPassportNumbers,
    ...sheet.mates.map(personPassportNumberFields),
  ];
  await Promise.all(
    [...weakCandidates].map(async (candidate) => {
      const guest = index.byId.get(candidate);
      if (guest && (await reader.holdsAnyOf(guest, sheetNumbers))) {
        withNumberOnSheet.add(candidate);
      }
    })
  );
}

async function assignRivals(
  index: GuestIndex,
  {
    byName,
    contenders,
    found,
    people,
    taken,
  }: {
    byName: NamedCandidate[];
    contenders: Map<Id<"travellers">, number>;
    found: Array<Guest | undefined>;
    people: SheetPerson[];
    taken: Set<Id<"travellers">>;
  }
) {
  const rivals = new Map<Id<"travellers">, { fit: number; position: number }>();
  await Promise.all(
    byName.map(async ({ meant }, position) => {
      const person = people[position];
      if (!(meant && person) || found[position] || taken.has(meant._id)) {
        return;
      }
      const fit = fitOf(await likenessOf(index, person, meant), contenders.get(meant._id) === 1);
      if (fit === null) {
        return;
      }
      const current = rivals.get(meant._id);
      if (!current || fit > current.fit || (fit === current.fit && position < current.position)) {
        rivals.set(meant._id, { fit, position });
      }
    })
  );
  return rivals;
}

function basisOf(numberMatch: Guest | null, keyed: Guest | undefined): SheetRowMatch["basis"] {
  if (numberMatch) {
    return "passport";
  }
  return keyed ? "importKey" : "name";
}

function provenanceRefusal(
  row: PassengerImportRow,
  numberMatch: Guest,
  provenanceIncomplete: boolean
) {
  return provenanceIncomplete && row.passportNumberHash && !sameTravellerName(numberMatch, row)
    ? IMPORT_PROVENANCE_INCOMPLETE_MESSAGE
    : undefined;
}

async function mayMeanGuestOnAnotherRow(
  index: GuestIndex,
  row: PassengerImportRow,
  named: Guest[],
  withNumberOnSheet: Set<Id<"travellers">>
) {
  if (row.passportNumberHash === undefined) {
    return false;
  }
  const checks = await Promise.all(
    named.map(async (guest) => {
      if (!withNumberOnSheet.has(guest._id)) {
        return false;
      }
      return !isAnotherPerson(await likenessOf(index, row, guest));
    })
  );
  return checks.some(Boolean);
}

const NOT_NAME_TEXT = /[^\p{L}\p{N}]+/u;
const nameWords = ({ fullName }: Pick<TravellerIdentity, "fullName">) =>
  new Set(fullName.toLowerCase().split(NOT_NAME_TEXT).filter(Boolean));

/** Whether one name is the other with more to it, such as a surname that was missing before. */
function isLongerOrShorterName(left: Set<string>, right: Set<string>) {
  const [short, long] = left.size < right.size ? [left, right] : [right, left];
  return short.size > 0 && short.size < long.size && [...short].every((word) => long.has(word));
}

/** What a row means whose name nobody has, but which can be a guest under a part of it. */
interface NameEdit {
  match: Guest | null;
  refusal?: string;
}

const lacksSurname = ({ surname }: TravellerIdentity) => !surname?.trim();

/** Whether the row says the guest's whole name again and adds the surname that was missing. */
const addsOnlySurname = (row: PassengerImportRow, guest: Guest) =>
  lacksSurname(guest) &&
  !lacksSurname(row) &&
  fullNameKey({ fullName: row.givenName ?? "" }) === fullNameKey(guest);

/**
 * A guest saved without a surname can get it in the next sheet. The same birth date and phone say that
 * it is the same person. Any less, or another longer name, is not enough to change somebody, so staff
 * are asked. Two names that both have a surname are two people: twins share a birth date and a phone.
 */
async function editedNameOf(
  index: GuestIndex,
  row: PassengerImportRow,
  free: readonly { guest: Guest; words: Set<string> }[]
): Promise<NameEdit> {
  const words = nameWords(row);
  const alike = await Promise.all(
    free
      .filter(
        ({ guest, words: guestWords }) =>
          (lacksSurname(guest) || lacksSurname(row)) && isLongerOrShorterName(guestWords, words)
      )
      .map(async ({ guest }) => ({ guest, ...(await likenessOf(index, row, guest)) }))
  );
  const possible = alike.filter(
    ({ birthDate, hasOtherNumber, phone }) =>
      !hasOtherNumber && birthDate !== false && phone !== false && (birthDate || phone)
  );
  const [only] = possible;
  if (!only) {
    return { match: null };
  }
  return possible.length === 1 && only.birthDate && only.phone && addsOnlySurname(row, only.guest)
    ? { match: only.guest }
    : { match: null, refusal: LONGER_NAME_MESSAGE };
}

/** Whether the row can be this guest with another number: neither birth date nor phone tells. */
async function mayHaveNewNumber(index: GuestIndex, row: PassengerImportRow, guest: Guest) {
  const { birthDate, hasOtherNumber, phone } = await likenessOf(index, row, guest);
  return hasOtherNumber && birthDate === null && phone === null;
}

async function matchSheetRow(
  index: GuestIndex,
  row: PassengerImportRow,
  {
    candidate,
    conflictRowIds,
    free,
    numberHolders,
    position,
    provenanceIncomplete,
    rivals,
    taken,
    withNumberOnSheet,
  }: {
    candidate: NamedCandidate;
    conflictRowIds?: ReadonlySet<string>;
    /** Guests that no row of the sheet has by number, key or name. */
    free: readonly { guest: Guest; words: Set<string> }[];
    numberHolders: Guest[];
    position: number;
    provenanceIncomplete: boolean;
    rivals: Map<Id<"travellers">, { fit: number; position: number }>;
    taken: Set<Id<"travellers">>;
    withNumberOnSheet: Set<Id<"travellers">>;
  }
): Promise<SheetRowMatch> {
  const { meant, named } = candidate;
  const namedIds = named.map((guest) => guest._id);
  const numberMatch = numberMatchOf(numberHolders, row);
  const byKey = guestsByOwnKey(index, row);
  const keyed = onlyOne(byKey);
  const result = (match: Guest | null, refusal?: string): SheetRowMatch => ({
    basis: basisOf(numberMatch, keyed),
    match: refusal ? null : match,
    refusal,
    sameNameTravellerIds: namedIds,
  });
  const wouldBeMatch = numberMatch ?? keyed ?? meant ?? undefined;
  // Another person's sheet can have added the very same guest in between: that is no conflict.
  const isSamePerson = wouldBeMatch && sameTravellerName(wouldBeMatch, row);
  if (conflictRowIds?.has(row.id) && wouldBeMatch && !isSamePerson) {
    return result(wouldBeMatch, IMPORT_CONFLICT_MESSAGE);
  }
  if (numberMatch) {
    return result(numberMatch, provenanceRefusal(row, numberMatch, provenanceIncomplete));
  }
  if (byKey.length > 1) {
    return result(null, SAME_NAME_GUESTS_MESSAGE);
  }
  if (keyed) {
    const onAnotherRow = Boolean(row.passportNumberHash) && withNumberOnSheet.has(keyed._id);
    return result(keyed, onAnotherRow ? GUEST_ON_ANOTHER_ROW_MESSAGE : undefined);
  }
  if (named.length > 1) {
    return result(null, SAME_NAME_GUESTS_MESSAGE);
  }
  if (named.length === 0) {
    const edited = await editedNameOf(index, row, free);
    return {
      ...result(edited.match, edited.refusal),
      ...propertiesWhen(edited.match, () => ({
        note: `This guest is saved as “${edited.match?.fullName}”. The row adds the surname.`,
      })),
    };
  }
  if (named.every(({ _id }) => taken.has(_id))) {
    const mayMean = await mayMeanGuestOnAnotherRow(index, row, named, withNumberOnSheet);
    return result(null, mayMean ? GUEST_ON_ANOTHER_ROW_MESSAGE : undefined);
  }
  if (meant && rivals.get(meant._id)?.position !== position) {
    return result(
      null,
      (await mayHaveNewNumber(index, row, meant)) ? OTHER_NUMBER_MESSAGE : undefined
    );
  }
  return result(meant);
}

/** Two rows that can both be one guest under a longer name are a question, not two updates. */
function onceEach(matches: SheetRowMatch[]): SheetRowMatch[] {
  const isEdit = ({ match, sameNameTravellerIds }: SheetRowMatch) =>
    match !== null && !sameNameTravellerIds.includes(match._id);
  const count = (id: Id<"travellers">) => matches.filter(({ match }) => match?._id === id).length;
  return matches.map((row) =>
    row.basis === "name" && row.match && isEdit(row) && count(row.match._id) > 1
      ? { ...row, match: null, refusal: LONGER_NAME_MESSAGE }
      : row
  );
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
    /** Rows refused as create conflicts, so a retry refuses them again until resolved. */
    conflictRowIds?: ReadonlySet<string>;
    introducedPassports: readonly IntroducedPassport[];
    /** The rows of the sheet's other requests that share a name with one here. */
    mates: SheetMate[];
    otherPassportNumbers: SheetPassportNumber[];
    provenanceIncomplete: boolean;
    rows: PassengerImportRow[];
  }
): Promise<SheetMatchingResult> {
  const earlier = sheet.mates.filter(({ isEarlier }) => isEarlier);
  const later = sheet.mates.filter(({ isEarlier }) => !isEarlier);
  const people: SheetPerson[] = [...earlier, ...sheet.rows, ...later];
  const reader = passportNumberReader(index);
  const guestByNumber = guestsByNumber(index, sheet.introducedPassports);
  const [numberHolders, otherHolders] = await Promise.all([
    Promise.all(people.map((person) => guestByNumber(person, person))),
    Promise.all(sheet.otherPassportNumbers.map((number) => guestByNumber(number))),
  ]);
  const withNumberOnSheet = new Set<Id<"travellers">>(
    [...numberHolders.flat(), ...otherHolders.flat()].map((guest) => guest._id)
  );
  const byName = people.map((person) => guestsOfName(index, person));
  const rowOffset = earlier.length;
  await addWeakCandidates(index, sheet, {
    byName,
    numberHolders,
    reader,
    rowOffset,
    withNumberOnSheet,
  });
  const found = people.map(
    (person, position) =>
      numberMatchOf(numberHolders[position] ?? [], person) ?? onlyOne(guestsByOwnKey(index, person))
  );
  const taken = new Set<Id<"travellers">>([
    ...withNumberOnSheet,
    ...found.flatMap((guest) => (guest ? [guest._id] : [])),
    ...people.flatMap((person) => guestsByOwnKey(index, person).map(({ _id }) => _id)),
  ]);
  const contenders = new Map<Id<"travellers">, number>();
  for (const { meant } of byName) {
    if (meant) {
      contenders.set(meant._id, (contenders.get(meant._id) ?? 0) + 1);
    }
  }
  const rivals = await assignRivals(index, { byName, contenders, found, people, taken });
  const free = [...index.byId.values()].flatMap((guest) =>
    taken.has(guest._id) || contenders.has(guest._id) ? [] : [{ guest, words: nameWords(guest) }]
  );
  const matches = await Promise.all(
    sheet.rows.map((row, offset) => {
      const position = rowOffset + offset;
      return matchSheetRow(index, row, {
        candidate: byName[position] ?? { meant: null, named: [] },
        conflictRowIds: sheet.conflictRowIds,
        free,
        numberHolders: numberHolders[position] ?? [],
        position,
        provenanceIncomplete: sheet.provenanceIncomplete,
        rivals,
        taken,
        withNumberOnSheet,
      });
    })
  );
  return { guestsWithNumberOnSheet: [...withNumberOnSheet], matches: onceEach(matches) };
}
