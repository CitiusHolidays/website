/**
 * The passport fields other than the name, as the CRM reads, stores and checks them. Dates are
 * YYYY-MM-DD. A field nobody could read is absent, never a placeholder.
 */
export const PASSPORT_DETAIL_FIELDS = [
  "number",
  "nationality",
  "dateOfBirth",
  "sex",
  "placeOfBirth",
  "placeOfIssue",
  "issueDate",
  "expiryDate",
] as const;

export type PassportDetailField = (typeof PASSPORT_DETAIL_FIELDS)[number];

/** Each field in the words staff read inside a sentence. */
export const PASSPORT_FIELD_WORDS = {
  dateOfBirth: "date of birth",
  expiryDate: "expiry date",
  issueDate: "issue date",
  nationality: "nationality",
  number: "passport number",
  placeOfBirth: "place of birth",
  placeOfIssue: "place of issue",
  sex: "sex",
} as const satisfies Record<PassportDetailField, string>;

/** Fields as one list in a sentence: "sex, issue date and expiry date". */
export function passportFieldWords(fields: readonly PassportDetailField[]) {
  const words = fields.map((field) => PASSPORT_FIELD_WORDS[field]);
  return words.length > 1
    ? `${words.slice(0, -1).join(", ")} and ${words.slice(-1)}`
    : (words[0] ?? "");
}

export interface PassportFields {
  dateOfBirth?: string;
  expiryDate?: string;
  issueDate?: string;
  nationality?: string;
  number?: string;
  placeOfBirth?: string;
  placeOfIssue?: string;
  sex?: string;
}

/**
 * What a scan could not settle, always naming the field. `mismatch`: the page contradicts itself.
 * `unconfirmed`: read from one place, with nothing on the page to prove it. `century`: a birth
 * year that fits two centuries.
 */
export const PASSPORT_DETAIL_WARNINGS = [
  "dateOfBirth_century",
  "dateOfBirth_mismatch",
  "dateOfBirth_unconfirmed",
  "expiryDate_mismatch",
  "expiryDate_unconfirmed",
  "issueDate_mismatch",
  "issueDate_unconfirmed",
  "nationality_mismatch",
  "nationality_unconfirmed",
  "number_mismatch",
  "number_unconfirmed",
  "several_passports",
  "sex_mismatch",
  "sex_unconfirmed",
] as const;

export type PassportDetailWarning = (typeof PASSPORT_DETAIL_WARNINGS)[number];

/** The fields that have a value, in the one fixed order. */
export function passportFieldNames(fields: PassportFields): PassportDetailField[] {
  return PASSPORT_DETAIL_FIELDS.filter((field) => fields[field]);
}

/** What the encrypted payload holds for a field it must have but nobody knows. */
export const UNKNOWN_PASSPORT_VALUE = "UNKNOWN";

/** The fields a decrypted payload really holds; blanks and "UNKNOWN" are absent. */
export function knownPassportFields(payload: Partial<Record<string, string>>): PassportFields {
  const fields: PassportFields = {};
  for (const field of PASSPORT_DETAIL_FIELDS) {
    const value = payload[field]?.trim();
    if (value && value.toUpperCase() !== UNKNOWN_PASSPORT_VALUE) {
      fields[field] = value;
    }
  }
  return fields;
}

const SPACES = /\s+/g;

/** A passport number as compared, hashed and shortened: in capitals, with no spaces at all. */
export const normalizePassportNumber = (number: string) => number.replace(SPACES, "").toUpperCase();

const SEPARATORS = /[\s\p{Pd}]/gu;
const POSSIBLE_NUMBER = /^(?=.*\d)[A-Z0-9]{5,15}$/i;
/**
 * Words for "not yet" in the place of a passport number, also with a date or digits beside them. The
 * short ones count only as a word of their own, because a number can begin with the same letters.
 */
const NOT_YET =
  /(?<![A-Z0-9])(?:N\W?A|NIL|NONE|SAME|TBA|TBC)(?![A-Z0-9])|APPLIED|AWAIT|FOLLOW|PENDING|SHARED/i;

/**
 * Whether a text can be the number of a passport, of any country: 5 to 15 letters and digits without
 * the spaces and dashes, at least one of them a digit, and no word for "not yet". "N/A" or "To be
 * shared" is kept as staff wrote it, and counts as no passport. It decides only what counts, and
 * refuses nothing.
 */
export const canBePassportNumber = (text: string) =>
  POSSIBLE_NUMBER.test(text.replace(SEPARATORS, "")) && !NOT_YET.test(text);

/** The last four characters of a number, stored in the clear beside its hash. */
export const passportLastFour = (number: string) => normalizePassportNumber(number).slice(-4);

/**
 * Every last four an older record may hold for this one: they were cut from the number as it was
 * typed, so a single space can stand between any two characters, in capitals or not.
 */
export function storedLastFours(lastFour: string) {
  const characters = [...lastFour];
  const spaced = Array.from({ length: 2 ** (characters.length - 1) }, (_, gaps) =>
    characters
      .map((character, index) =>
        // Bit `index - 1` of `gaps` says whether a space stands before this character.
        Math.floor(gaps / 2 ** (index - 1)) % 2 === 1 ? ` ${character}` : character
      )
      .join("")
      .slice(-4)
  );
  return [...new Set(spaced.flatMap((text) => [text, text.toLowerCase()]))];
}

const INDIAN = new Set(["INDIA", "INDIAN"]);

/** One value as compared, so the same value in another letter case or spacing is not a change. */
function comparable(field: PassportDetailField, value: string | undefined) {
  if (field === "number") {
    return normalizePassportNumber(value ?? "");
  }
  const text = (value ?? "").toUpperCase().replace(SPACES, " ");
  return field === "nationality" && INDIAN.has(text) ? "IND" : text;
}

/** The fields the incoming set knows and the stored one does not hold with the same value. */
export function differingPassportFields(stored: PassportFields, incoming: PassportFields) {
  return passportFieldNames(incoming).filter(
    (field) => comparable(field, stored[field]) !== comparable(field, incoming[field])
  );
}

/** The stored fields with the ones the incoming set really changes; the rest keep their spelling. */
export function mergedPassportFields(stored: PassportFields, incoming: PassportFields) {
  const merged = { ...stored };
  for (const field of differingPassportFields(stored, incoming)) {
    merged[field] = incoming[field];
  }
  return merged;
}

/**
 * What details that arrive from a sheet or beside an upload do to the ones already stored.
 * `replace`: another passport number, so another passport. `keep`: a person verified the stored
 * ones, or the saved ones stay unless the uploader chose the sheet's (`keepsSaved`) and one of them
 * would change. `merge`: the fields that arrive win and every other field stays.
 */
export type ArrivingPassportDetails =
  | { differs: PassportDetailField[]; kind: "keep" | "merge" }
  | { kind: "replace" | "same" };

export function arrivingPassportDetails(input: {
  incoming: PassportFields;
  keepsSaved?: boolean;
  stored: PassportFields;
  verified: boolean;
}): ArrivingPassportDetails {
  const { incoming, stored, verified } = input;
  const differs = differingPassportFields(stored, incoming);
  if (differs.length === 0) {
    return { kind: "same" };
  }
  if (input.keepsSaved && differs.some((field) => stored[field])) {
    return { differs, kind: "keep" };
  }
  if (stored.number && differs.includes("number")) {
    return { kind: "replace" };
  }
  return { differs, kind: verified ? "keep" : "merge" };
}
