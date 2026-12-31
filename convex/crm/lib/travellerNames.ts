import { normalizeNamePart } from "./passportNameExtraction";

/** A traveller's name as the CRM stores it; the parts are absent on older rows. */
export interface TravellerNames {
  fullName: string;
  givenName?: string;
  surname?: string;
}

const SPACES = /\s+/g;
const EMPTY_PARTS = { given: "", surname: "" };

const comparable = (value: string | undefined) => normalizeNamePart((value ?? "").normalize("NFC"));

/** The full names the two parts spell, in either order; none unless both parts are known. */
function spelledFromParts(names: Pick<TravellerNames, "givenName" | "surname">) {
  const given = comparable(names.givenName);
  const surname = comparable(names.surname);
  return given && surname ? [`${given} ${surname}`, `${surname} ${given}`] : [];
}

/**
 * The parts that say more than the full name does. A sheet prints a full name nobody has split under
 * the given names, whole and without a surname, so given names that only repeat it are no part.
 */
function partsBeyondFullName(names: TravellerNames) {
  const given = comparable(names.givenName);
  const surname = comparable(names.surname);
  return surname || given !== comparable(names.fullName) ? { given, surname } : EMPTY_PARTS;
}

/**
 * Whether two versions of a traveller's name say the same. Letter case and extra spaces do not
 * count, and neither does a full name that puts the same surname and given names the other way
 * round, as a passport sheet does. Any other difference in the surname, the given names or the
 * full name is another name, a part filled in for the first time included.
 */
export function sameTravellerName(left: TravellerNames, right: TravellerNames) {
  const leftParts = partsBeyondFullName(left);
  const rightParts = partsBeyondFullName(right);
  return (
    leftParts.surname === rightParts.surname &&
    leftParts.given === rightParts.given &&
    (comparable(left.fullName) === comparable(right.fullName) ||
      [left, right].every((names) => spelledFromParts(names).includes(comparable(names.fullName))))
  );
}

/**
 * The names a sheet row leaves its guest with. The passenger sheet and the other sheets put the
 * surname and the given names in a different order. That is one name, so the saved order stays, and
 * so does a saved part that the row leaves blank.
 */
export function namesAfterRow(row: TravellerNames, guest: TravellerNames | null): TravellerNames {
  const { fullName, givenName, surname } = row;
  const isSameName = guest && comparable(fullName) === comparable(guest.fullName);
  const isOtherOrder =
    guest &&
    !isSameName &&
    [row, guest].some((names) => {
      const spelled = spelledFromParts(names);
      return [row, guest].every((other) => spelled.includes(comparable(other.fullName)));
    });
  if (!(isSameName || isOtherOrder)) {
    return { fullName, givenName, surname };
  }
  const parts = partsBeyondFullName(row);
  return {
    fullName: isOtherOrder ? guest.fullName : fullName,
    givenName: parts.given ? givenName : guest.givenName,
    surname: parts.surname ? surname : guest.surname,
  };
}

/** The key under which a full name is exactly the same but for letter case and outer spaces. */
export const fullNameKey = ({ fullName }: Pick<TravellerNames, "fullName">) =>
  fullName.trim().toLowerCase();

const withoutSpaces = (name: string) => name.replace(SPACES, "");

/** The keys a guest is found under: both orders of the parts, or the full name without them. */
export function storedNameKeys(names: TravellerNames) {
  const spelled = spelledFromParts(names);
  return new Set((spelled.length > 0 ? spelled : [comparable(names.fullName)]).map(withoutSpaces));
}

/**
 * The keys under which a name on a sheet can be another one: the full name, and both orders of the
 * parts, because a sheet may print either, or the same words in any order.
 */
export function sharedNameKeys(names: TravellerNames) {
  return storedNameKeys(names)
    .add(withoutSpaces(comparable(names.fullName)))
    .add(nameWordsKey(names));
}

/** The words of a full name in one order, so that "Paul Brook" and "BROOK PAUL" are one key. */
export const nameWordsKey = ({ fullName }: Pick<TravellerNames, "fullName">) =>
  comparable(fullName).split(" ").sort().join(" ");

/** The keys a sheet row looks a guest up by; none unless it has a surname and given names. */
export function sheetNameKeys(names: TravellerNames) {
  return spelledFromParts(names).map(withoutSpaces);
}
