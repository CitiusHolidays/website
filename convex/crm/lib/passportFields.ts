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
/** Spaces and every kind of dash, the minus sign and the soft hyphen among them. */
const SEPARATORS = /[\s\p{Pd}\u2212\u00AD]/gu;

/**
 * A passport number as compared, hashed and shortened: in capitals, with no space or dash at all.
 * What staff wrote stays saved and shown as they wrote it.
 */
export const normalizePassportNumber = (number: string) =>
  number.replace(SEPARATORS, "").toUpperCase();

/** As before 2027, with its dashes. Only to find or replace what was saved then. */
export const passportNumberWithDashes = (number: string) =>
  number.replace(SPACES, "").toUpperCase();

const POSSIBLE_NUMBER = /^(?=.*\d)[A-Z0-9]{5,15}$/i;
/** Words for "not yet" in the place of a passport number, also with a date or digits beside them. */
const NOT_YET =
  /^(?:NIL|TB[AC])|(?:NIL|TB[AC])$|APPLIED|AWAIT|FOLLOW|NONE|PENDING|PROCESS|RENEW|SAME|SHARED/i;
/**
 * "NA" is such a word too, and also how numbers of some countries begin. With 6 to 9 digits after it, it
 * is a number, unless the digits are a date: day, month and year, or the year first.
 */
const NA_WITHOUT_NUMBER =
  /^NA(?!\d{6,9}$)|^NA(?:(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:20)?\d{2}|20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$/i;

const PARTS = /[\s/,]+/;
/** "in process 2" or "will send 123": a part of letters only that can be spoken is a word. */
const WORD = /^(?=.*[AEIOU])[A-Z]{4,}$/i;

/**
 * Whether a text can be the number of a passport, of any country: 5 to 15 letters and digits, at least
 * one of them a digit, and no word for "not yet". A text in parts is no number when one of them is a
 * word. Without a gap only the words above count, because a number may hold vowels and many letters.
 * "N/A" or "To be shared" is kept as staff wrote it, and counts as no passport. It decides only what
 * counts, and refuses nothing.
 */
export function canBePassportNumber(text: string) {
  const plain = normalizePassportNumber(text);
  if (text.split(PARTS).some((part) => WORD.test(part))) {
    return false;
  }
  return POSSIBLE_NUMBER.test(plain) && !NOT_YET.test(plain) && !NA_WITHOUT_NUMBER.test(plain);
}

/** A number as it is compared, or nothing for a text that is none: "TBA" is nobody's number. */
export const comparedPassportNumber = (text: string | undefined) =>
  text && canBePassportNumber(text) ? normalizePassportNumber(text) : "";

/** The last four characters of a number, stored in the clear beside its hash. */
export const passportLastFour = (number: string) => normalizePassportNumber(number).slice(-4);

/**
 * Every last four an older record may hold for this one: they were cut from the number as it was
 * typed, so a space or a dash can stand between any two characters, in capitals or not.
 */
export function storedLastFours(lastFour: string) {
  const typed = [...lastFour].reduce<string[]>(
    (before, character) =>
      before.length === 0
        ? [character]
        : before.flatMap((text) => ["", " ", "-"].map((gap) => `${text}${gap}${character}`)),
    []
  );
  const cut = typed.map((text) => text.slice(-4));
  return [...new Set(cut.flatMap((text) => [text, text.toLowerCase()]))];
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

const isKnownNumber = ({ number }: PassportFields) => comparedPassportNumber(number) !== "";

/** The fields the incoming set knows and the stored one does not hold with the same value. */
export function differingPassportFields(stored: PassportFields, incoming: PassportFields) {
  return passportFieldNames(incoming).filter(
    (field) =>
      comparable(field, stored[field]) !== comparable(field, incoming[field]) &&
      // "TBA" says nothing against a number that is known.
      !(field === "number" && isKnownNumber(stored) && !isKnownNumber(incoming))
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
  // The number that takes the place of "TBA" fills it in.
  const isFilled = (field: PassportDetailField) =>
    field === "number" ? isKnownNumber(stored) || !isKnownNumber(incoming) : true;
  if (input.keepsSaved && differs.some((field) => stored[field] && isFilled(field))) {
    return { differs, kind: "keep" };
  }
  if (isKnownNumber(stored) && differs.includes("number")) {
    return { kind: "replace" };
  }
  return { differs, kind: verified ? "keep" : "merge" };
}
