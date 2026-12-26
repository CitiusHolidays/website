import { normalizeNamePart } from "./passportNameExtraction";

/** A traveller's name as the CRM stores it; the parts are absent on older rows. */
export interface TravellerNames {
  fullName: string;
  givenName?: string;
  surname?: string;
}

const comparable = (value: string | undefined) => normalizeNamePart((value ?? "").normalize("NFC"));

/** The full names the two parts spell, in either order; none unless both parts are known. */
function spelledFromParts(names: Pick<TravellerNames, "givenName" | "surname">) {
  const given = comparable(names.givenName);
  const surname = comparable(names.surname);
  return given && surname ? [`${given} ${surname}`, `${surname} ${given}`] : [];
}

/**
 * Whether two versions of a traveller's name say the same. Letter case and extra spaces do not
 * count, and neither does a full name that puts the same surname and given names the other way
 * round, as a passport sheet does. Any other difference in the surname, the given names or the
 * full name is another name, a part filled in for the first time included.
 */
export function sameTravellerName(left: TravellerNames, right: TravellerNames) {
  return (
    comparable(left.surname) === comparable(right.surname) &&
    comparable(left.givenName) === comparable(right.givenName) &&
    (comparable(left.fullName) === comparable(right.fullName) ||
      [left, right].every((names) => spelledFromParts(names).includes(comparable(names.fullName))))
  );
}
