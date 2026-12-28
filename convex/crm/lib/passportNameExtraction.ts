/**
 * Reads a traveller's name from the OCR text of a passport scan.
 *
 * The machine-readable zone (ICAO 9303 TD3, two 44-character lines) is the primary source; the
 * printed "Surname" / "Given Name(s)" labels are a cross-check and a fallback. This module returns
 * the name alone; `passportDetailsExtraction.ts` reads the passport's other fields.
 */

export type PassportNameSource = "mrz" | "mrz+visual" | "visual";

export type PassportNameWarning =
  | "checksum_failed"
  | "completed_from_visual_zone"
  | "mrz_second_line_unreadable"
  | "mrz_visual_mismatch"
  | "no_machine_readable_zone"
  | "possibly_truncated";

export type PassportNameExtraction =
  | {
      givenNames: string;
      mrzChecksumValid: boolean;
      ok: true;
      possiblyTruncated: boolean;
      source: PassportNameSource;
      surname: string;
      warnings: PassportNameWarning[];
    }
  | { failure: "no_name_found"; ok: false };

export const TD3_LINE_LENGTH = 44;
const TD3_NAME_FIELD_LENGTH = 39;
const WHITESPACE = /\s+/g;
const LINE_BREAK = /\r?\n/;
// Characters OCR commonly returns for the MRZ filler "<".
const FILLER_LOOKALIKES = /[«‹〈{[(]/g;
// A line is read as MRZ only when it could be one: at most both TD3 lines joined, plus a little
// OCR noise, and holding the "<<" every name field has. Longer lines are never parsed, which keeps
// the pattern below linear however long the OCR text is.
export const MAX_MRZ_CANDIDATE_LENGTH = TD3_LINE_LENGTH * 2 + 8;
// "P", the document subtype, the issuing state, then the 39-character name field holding the "<<"
// between surname and given names. Every quantifier is bounded to TD3 dimensions.
const MRZ_LINE_ONE = /P[A-Z0-9<][A-Z0-9<]{3}[A-Z0-9<]{0,37}<<[A-Z0-9<]{0,83}/;
const DIGIT = /[0-9]/g;
// Line two is mostly digits; a line-one candidate with more than this many is not line one.
const MAX_DIGITS_IN_LINE_ONE = 2;
const MRZ_LINE_TWO_CHARS = /^[A-Z0-9<]+$/;
const TRAILING_FILLER = /[<K]*$/;
const NAME_SEPARATOR = /<+/g;
const LETTERS_IN_NAME_FIELD = new Map([
  ["0", "O"],
  ["1", "I"],
  ["5", "S"],
  ["8", "B"],
]);
const DIGITS_IN_NUMERIC_FIELD = new Map([
  ["B", "8"],
  ["D", "0"],
  ["I", "1"],
  ["L", "1"],
  ["O", "0"],
  ["Q", "0"],
  ["S", "5"],
  ["Z", "2"],
]);
const NON_LATIN = /[^A-Za-z' -]/g;
// Letters of any script, combining marks, spaces, hyphens, apostrophes and the "/" between a
// bilingual label's halves are name text; anything else (a digit, "#", "@") is not.
const NOT_NAME_TEXT = /[^\p{L}\p{M}\s'/-]/u;
const PLAUSIBLE_NAME = /^[A-Z][A-Z' -]*[A-Z]$|^[A-Z]$/;
const SURNAME_LABEL = /\bsurname\b/i;
const GIVEN_NAME_LABEL = /\bgiven\s*names?\b(\s*\(s\))?/i;
const LABEL_WORDS =
  /\b(surname|given|names?|nationality|sex|date|birth|place|issue|expiry|passport|type|code|republic|india|authority|holder|signature|country|file|old|spouse|father|mother|address)\b/i;
const VALUE_AFTER_LABEL_SEPARATORS = /^[\s:/|.-]+/;
const MAX_NAME_LENGTH = 60;

/** One OCR line as MRZ text: upper case, no spaces, filler lookalikes as "<". */
export function compactMrzLine(line: string) {
  return line.toUpperCase().replace(WHITESPACE, "").replace(FILLER_LOOKALIKES, "<");
}

export function normalizeNamePart(value: string) {
  return value.replace(WHITESPACE, " ").trim().toUpperCase();
}

function checkDigitValue(char: string) {
  if (char === "<") {
    return 0;
  }
  const code = char.charCodeAt(0);
  if (code >= 48 && code <= 57) {
    return code - 48;
  }
  if (code >= 65 && code <= 90) {
    return code - 55;
  }
  return -1;
}

/** ICAO 9303 check digit: weights 7, 3, 1 repeating, modulo 10; -1 for a character with no value. */
export function mrzCheckDigit(field: string) {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let index = 0; index < field.length; index += 1) {
    const value = checkDigitValue(field[index]);
    if (value < 0) {
      return -1;
    }
    sum += value * weights[index % 3];
  }
  return sum % 10;
}

function asDigits(field: string) {
  return [...field].map((char) => DIGITS_IN_NUMERIC_FIELD.get(char) ?? char).join("");
}

const ONE_DIGIT = /^[0-9]$/;
const SIX_DIGITS = /^[0-9]{6}$/;
const HAS_NON_ZERO_DOC_CHAR = /[A-Z1-9]/;

function isPlausibleMrzDate(yymmdd: string) {
  if (!SIX_DIGITS.test(yymmdd)) {
    return false;
  }
  const month = Number.parseInt(yymmdd.slice(2, 4), 10);
  const day = Number.parseInt(yymmdd.slice(4, 6), 10);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function checkMatches(field: string, digit: string) {
  const normalizedDigit = asDigits(digit);
  if (!ONE_DIGIT.test(normalizedDigit)) {
    return false;
  }
  const expected = mrzCheckDigit(field);
  return expected >= 0 && expected === Number.parseInt(normalizedDigit, 10);
}

/**
 * Validates the four TD3 line-two check digits (document number, date of birth, expiry and the
 * composite). Numeric fields are read with common OCR letter/digit confusions corrected. The
 * values are compared and discarded here.
 */
function lineTwoChecksumsValid(lineTwo: string) {
  if (lineTwo.length !== TD3_LINE_LENGTH || !MRZ_LINE_TWO_CHARS.test(lineTwo)) {
    return false;
  }
  const documentNumber = lineTwo.slice(0, 9);
  const birth = asDigits(lineTwo.slice(13, 19));
  const expiry = asDigits(lineTwo.slice(21, 27));
  if (
    !(
      HAS_NON_ZERO_DOC_CHAR.test(documentNumber) &&
      isPlausibleMrzDate(birth) &&
      isPlausibleMrzDate(expiry)
    )
  ) {
    return false;
  }
  const composite =
    `${documentNumber}${asDigits(lineTwo[9])}` +
    `${birth}${asDigits(lineTwo[19])}` +
    `${expiry}${asDigits(lineTwo[27])}` +
    lineTwo.slice(28, 43);
  return (
    checkMatches(documentNumber, lineTwo[9]) &&
    checkMatches(birth, lineTwo[19]) &&
    checkMatches(expiry, lineTwo[27]) &&
    checkMatches(composite, lineTwo[43])
  );
}

interface MrzLines {
  lineOne: string;
  lineTwo: string | null;
}

function couldBeMrzLineOne(line: string) {
  return line.length <= MAX_MRZ_CANDIDATE_LENGTH && line.includes("<<");
}

/** Where TD3 line one starts in a compacted line, or -1 when the line does not hold one. */
export function mrzLineOneStart(line: string) {
  const match = couldBeMrzLineOne(line) ? MRZ_LINE_ONE.exec(line) : null;
  if (
    !match ||
    (match[0].slice(0, TD3_LINE_LENGTH).match(DIGIT)?.length ?? 0) > MAX_DIGITS_IN_LINE_ONE
  ) {
    return -1;
  }
  return match.index;
}

function findMrzLines(text: string): MrzLines | null {
  const lines = text
    .split(LINE_BREAK)
    .map(compactMrzLine)
    .filter((line) => line.length > 0);
  for (let index = 0; index < lines.length; index += 1) {
    const start = mrzLineOneStart(lines[index]);
    if (start < 0) {
      continue;
    }
    const rest = lines[index].slice(start);
    // OCR sometimes joins both MRZ lines into one.
    if (rest.length >= TD3_LINE_LENGTH * 2 - 4) {
      return { lineOne: rest.slice(0, TD3_LINE_LENGTH), lineTwo: rest.slice(TD3_LINE_LENGTH) };
    }
    const next = lines
      .slice(index + 1)
      .find((line) => line.length <= MAX_MRZ_CANDIDATE_LENGTH && MRZ_LINE_TWO_CHARS.test(line));
    return { lineOne: rest, lineTwo: next ?? null };
  }
  return null;
}

/**
 * Turns trailing "K" characters that OCR produced for filler back into "<". A "K" before the first
 * "<" of the trailing run stays: it is the last letter of a name.
 */
function restoreTrailingFiller(nameField: string) {
  const suffix = TRAILING_FILLER.exec(nameField)?.[0] ?? "";
  if (suffix.length === 0) {
    return nameField;
  }
  const head = nameField.slice(0, nameField.length - suffix.length);
  const firstFiller = suffix.indexOf("<");
  if (firstFiller < 0) {
    return suffix.length >= 4 ? head + "<".repeat(suffix.length) : nameField;
  }
  return head + suffix.slice(0, firstFiller) + "<".repeat(suffix.length - firstFiller);
}

interface MrzName {
  givenNames: string;
  possiblyTruncated: boolean;
  surname: string;
}

function parseMrzName(lineOne: string): MrzName | null {
  const rawField = lineOne.slice(5, 5 + TD3_NAME_FIELD_LENGTH);
  const lettersOnly = [...rawField].map((char) => LETTERS_IN_NAME_FIELD.get(char) ?? char).join("");
  const field = restoreTrailingFiller(lettersOnly);
  const separator = field.indexOf("<<");
  const surnamePart = separator < 0 ? field : field.slice(0, separator);
  const givenPart = separator < 0 ? "" : field.slice(separator + 2);
  const surname = normalizeNamePart(surnamePart.replace(NAME_SEPARATOR, " "));
  const givenNames = normalizeNamePart(givenPart.replace(NAME_SEPARATOR, " "));
  if (!(surname || givenNames)) {
    return null;
  }
  // A full-length name field whose last character is a letter was cut to fit the MRZ.
  const possiblyTruncated =
    lineOne.length >= TD3_LINE_LENGTH &&
    field.length === TD3_NAME_FIELD_LENGTH &&
    field[TD3_NAME_FIELD_LENGTH - 1] !== "<";
  return { givenNames, possiblyTruncated, surname };
}

function cleanVisualValue(value: string) {
  // A digit or symbol means OCR misread the value (or it is not a name): refuse, never strip.
  if (NOT_NAME_TEXT.test(value)) {
    return null;
  }
  const latin = normalizeNamePart(value.replace(NON_LATIN, " "));
  if (!latin || latin.length > MAX_NAME_LENGTH || LABEL_WORDS.test(latin)) {
    return null;
  }
  return PLAUSIBLE_NAME.test(latin) ? latin : null;
}

const MISREAD = Symbol("misread");

function valueAfterLabel(lines: string[], index: number, label: RegExp) {
  const line = lines[index];
  const match = label.exec(line);
  if (match) {
    const sameLine = line
      .slice(match.index + match[0].length)
      .replace(VALUE_AFTER_LABEL_SEPARATORS, "");
    const value = cleanVisualValue(sameLine);
    if (value) {
      return value;
    }
  }
  for (const candidate of lines.slice(index + 1, index + 3)) {
    // Another field's label means this field is blank: do not borrow the next field's value.
    if (
      SURNAME_LABEL.test(candidate) ||
      GIVEN_NAME_LABEL.test(candidate) ||
      LABEL_WORDS.test(candidate)
    ) {
      return null;
    }
    // The value line itself was misread: do not borrow the next field's value instead.
    if (NOT_NAME_TEXT.test(candidate)) {
      return MISREAD;
    }
    const value = cleanVisualValue(candidate);
    if (value) {
      return value;
    }
  }
  return null;
}

interface VisualName {
  givenNames: string;
  surname: string;
}

function parseVisualName(text: string): VisualName | null {
  const lines = text
    .split(LINE_BREAK)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  let surname: string | typeof MISREAD = "";
  let givenNames: string | typeof MISREAD = "";
  for (let index = 0; index < lines.length; index += 1) {
    if (!surname && SURNAME_LABEL.test(lines[index])) {
      surname = valueAfterLabel(lines, index, SURNAME_LABEL) ?? "";
    }
    if (!givenNames && GIVEN_NAME_LABEL.test(lines[index])) {
      givenNames = valueAfterLabel(lines, index, GIVEN_NAME_LABEL) ?? "";
    }
  }
  // A misread printed field makes the whole printed name untrustworthy.
  if (surname === MISREAD || givenNames === MISREAD) {
    return null;
  }
  return surname || givenNames ? { givenNames, surname } : null;
}

function extendsPrefix(full: string, prefix: string) {
  return prefix.length > 0 && full.length > prefix.length && full.startsWith(prefix);
}

/** How a printed value relates to the MRZ value; an unread printed field says nothing. */
function compareField(printed: string, mrz: string) {
  if (printed === "" || printed === mrz) {
    return "agrees" as const;
  }
  return extendsPrefix(printed, mrz) ? ("extends" as const) : ("differs" as const);
}

function combine(mrz: MrzName, checksumValid: boolean, visual: VisualName | null) {
  const warnings: PassportNameWarning[] = [];
  if (!checksumValid) {
    warnings.push("checksum_failed");
  }
  let { givenNames, possiblyTruncated, surname } = mrz;
  let source: PassportNameSource = "mrz";
  if (visual) {
    const surnameRelation = compareField(visual.surname, surname);
    const givenRelation = compareField(visual.givenNames, givenNames);
    const relations = [surnameRelation, givenRelation];
    if (relations.every((relation) => relation === "agrees")) {
      source = "mrz+visual";
      // A printed name identical to a full-length MRZ name was not cut.
      possiblyTruncated = possiblyTruncated && !(visual.surname && visual.givenNames);
    } else if (possiblyTruncated && !relations.includes("differs")) {
      // The printed name continues the cut-off MRZ name: use the printed one.
      surname = surnameRelation === "extends" ? visual.surname : surname;
      givenNames = givenRelation === "extends" ? visual.givenNames : givenNames;
      source = "mrz+visual";
      possiblyTruncated = false;
      warnings.push("completed_from_visual_zone");
    } else {
      warnings.push("mrz_visual_mismatch");
    }
  }
  if (possiblyTruncated) {
    warnings.push("possibly_truncated");
  }
  return {
    givenNames,
    mrzChecksumValid: checksumValid,
    ok: true as const,
    possiblyTruncated,
    source,
    surname,
    warnings,
  };
}

// A stored name holds letters (any script), spaces, hyphens and apostrophes only: never a digit
// or symbol. A part that is not empty holds at least one letter.
const NAME_PART = /^[\p{L}\p{M}' -]*$/u;
const HAS_LETTER = /\p{L}/u;

/** The traveller name limit: a passport full name longer than this is refused. */
export const PASSPORT_FULL_NAME_MAX_LENGTH = 120;

export type PassportNameCheck =
  | { fullName: string; givenNames: string; ok: true; surname: string }
  | { ok: false; reason: "invalid_name" | "name_required" | "name_too_long" };

function validNamePart(part: string) {
  return NAME_PART.test(part) && (part === "" || HAS_LETTER.test(part));
}

/**
 * The one name validator, on the server, for names read by OCR and names a staff member edited
 * alike. Nothing reaches a result row, a traveller or an activity message without passing it:
 * letters of any script, spaces, hyphens and apostrophes only, a name present, and the full name
 * within the traveller limit. Returns the normalized parts and full name.
 */
export function checkPassportName(givenNames: string, surname: string): PassportNameCheck {
  // One form for one name: a decomposed "é" and a precomposed one compare and store alike.
  const given = normalizeNamePart(givenNames.normalize("NFC"));
  const family = normalizeNamePart(surname.normalize("NFC"));
  if (!(validNamePart(given) && validNamePart(family))) {
    return { ok: false, reason: "invalid_name" };
  }
  const fullName = passportFullName(given, family);
  if (!fullName) {
    return { ok: false, reason: "name_required" };
  }
  if (fullName.length > PASSPORT_FULL_NAME_MAX_LENGTH) {
    return { ok: false, reason: "name_too_long" };
  }
  return { fullName, givenNames: given, ok: true, surname: family };
}

/**
 * The last gate before a name leaves this module: a candidate the name validator refuses (OCR
 * noise, a misread number) is no name at all.
 */
export function extractPassportName(ocrText: string): PassportNameExtraction {
  const candidate = extractCandidateName(ocrText);
  if (candidate.ok && !checkPassportName(candidate.givenNames, candidate.surname).ok) {
    return { failure: "no_name_found", ok: false };
  }
  return candidate;
}

function extractCandidateName(ocrText: string): PassportNameExtraction {
  const visual = parseVisualName(ocrText);
  const lines = findMrzLines(ocrText);
  const mrz = lines ? parseMrzName(lines.lineOne) : null;
  if (lines && mrz) {
    const checksumValid = lines.lineTwo !== null && lineTwoChecksumsValid(lines.lineTwo);
    const result = combine(mrz, checksumValid, visual);
    if (lines.lineTwo === null || lines.lineTwo.length !== TD3_LINE_LENGTH) {
      result.warnings.push("mrz_second_line_unreadable");
    }
    return result;
  }
  if (visual) {
    return {
      givenNames: visual.givenNames,
      mrzChecksumValid: false,
      ok: true,
      possiblyTruncated: false,
      source: "visual",
      surname: visual.surname,
      warnings: ["no_machine_readable_zone"],
    };
  }
  return { failure: "no_name_found", ok: false };
}

/** The CRM traveller convention: given names, then surname, as printed. */
export function passportFullName(givenNames: string, surname: string) {
  return [normalizeNamePart(givenNames), normalizeNamePart(surname)].filter(Boolean).join(" ");
}
