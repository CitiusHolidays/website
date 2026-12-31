import type { TripPassportReason } from "../tripPassportTables";
import {
  comparedPassportNumber,
  differingPassportFields,
  type PassportDetailField,
  type PassportDetailWarning,
  type PassportFields,
  passportFieldNames,
} from "./passportFields";
import type { PassportNameWarning } from "./passportNameExtraction";
import {
  nameTokens,
  PASSPORT_NAME_MATCH_THRESHOLD,
  passportNameScore,
} from "./passportNameMatching";
import { recordedSex } from "./recordedSex";
import { storedNameKeys } from "./travellerNames";

/**
 * What a passport that was just read does to the trip's traveller list by itself (ADR 0023). One
 * pure function decides, `decidePassport`; everything it is not sure of waits for a person.
 *
 * The order is deliberate. A reading that is not clear never gets as far as the list. A passport
 * number beats a name. A name alone completes a traveller only when it is the very same name, one
 * traveller has it, and nothing stored speaks against it. A name that only comes close stops
 * everything, unless that traveller is surely somebody else.
 */

/** One passport as the reader gave it. */
export interface PassportReading {
  details: PassportFields;
  detailsWarnings: readonly PassportDetailWarning[];
  givenNames: string;
  mrzChecksumValid: boolean;
  nameWarnings: readonly PassportNameWarning[];
  possiblyTruncated: boolean;
  surname: string;
}

/** Without each of these the machine-readable lines were not whole, or a check digit was wrong. */
const PROVEN_FIELDS = [
  "number",
  // Read only when the check digit over the whole line is right.
  "nationality",
  "dateOfBirth",
  "expiryDate",
] as const satisfies readonly PassportDetailField[];

/**
 * Why a reading is not clear, or null when it is: the machine-readable lines are whole, every check
 * digit is right as printed, and the printed page agrees with them or could not be read.
 */
export function unclearReading(reading: PassportReading): TripPassportReason | null {
  const { details, detailsWarnings, nameWarnings } = reading;
  if (detailsWarnings.includes("several_passports")) {
    return "several_passports";
  }
  if (nameWarnings.includes("no_machine_readable_zone")) {
    return "no_machine_readable_lines";
  }
  if (nameWarnings.includes("mrz_visual_mismatch")) {
    return "names_disagree";
  }
  if (detailsWarnings.some((warning) => warning.endsWith("_mismatch"))) {
    return "details_differ";
  }
  // Without a number that can be compared, nobody knows whether the passport is on the trip already.
  const isProven =
    PROVEN_FIELDS.every((field) => details[field]) && comparedPassportNumber(details.number);
  if (!(reading.mrzChecksumValid && isProven)) {
    return "check_digits_wrong";
  }
  if (reading.possiblyTruncated) {
    return "name_cut_short";
  }
  if (!(reading.surname && reading.givenNames)) {
    return "one_name_only";
  }
  return detailsWarnings.includes("dateOfBirth_century") ? "birth_year_unclear" : null;
}

/** A traveller already on the trip, with what the CRM holds of their passport. */
export interface TripTraveller<Id> {
  /** Null when the stored details cannot be opened. */
  details: PassportFields | null;
  fullName: string;
  /** As recorded on the traveller, in whatever words. */
  gender?: string;
  givenName?: string;
  hasPicture: boolean;
  id: Id;
  /** As recorded on the traveller; absent when nobody said. */
  isMinor?: boolean;
  /**
   * Where the details come from: a clear passport that made this traveller, a clear passport that
   * completed one staff had listed, or anything else (typed, a sheet, a doubtful reading).
   */
  source: "completed_from_passport" | "made_from_passport" | "other";
  surname?: string;
  verified: boolean;
  /** Whether the holder of the passport just read is a child on this traveller's trip. */
  wouldBeMinor?: boolean;
}

export type PassportDecision<Id> =
  | { kind: "complete"; travellerId: Id }
  | { kind: "create" }
  | { kind: "same"; travellerId: Id }
  | {
      candidates: Id[];
      /** The fields that speak against it, when that is the reason. */
      fields: PassportDetailField[];
      kind: "wait";
      reason: TripPassportReason;
    };

const MIN_PREFIX = 3;
const MAX_CANDIDATES = 5;

function wait<Id>(
  reason: TripPassportReason,
  candidates: readonly TripTraveller<Id>[] = [],
  fields: PassportDetailField[] = []
): PassportDecision<Id> {
  return {
    candidates: candidates.slice(0, MAX_CANDIDATES).map(({ id }) => id),
    fields,
    kind: "wait",
    reason,
  };
}

/** "R" for "Rahul", or "Moh" for "Mohammed". */
function shortens(short: string, long: string) {
  return long.startsWith(short) && (short.length === 1 || short.length >= MIN_PREFIX);
}

/** Every word of the shorter name is, or shortens, a word of the longer one. */
function oneNameHoldsTheOther(left: Set<string>, right: Set<string>) {
  const [short, long] = left.size <= right.size ? [left, right] : [right, left];
  const words = [...long];
  return (
    short.size > 0 &&
    [...short].every((word) =>
      words.some((other) => other === word || shortens(word, other) || shortens(other, word))
    )
  );
}

/** Whether two names could be one person's: a spelling, an initial or a missing name apart. */
export function namesComeClose(left: Set<string>, right: Set<string>) {
  return (
    passportNameScore(left, right) >= PASSPORT_NAME_MATCH_THRESHOLD ||
    oneNameHoldsTheOther(left, right)
  );
}

/**
 * Whether both have this very passport number. "TBA" is nobody's number, so two of them are not the same.
 * That `passportConflicts` finds nothing does not say it: whoever needs one number asks here.
 */
export function hasSameNumber(stored: PassportFields, read: PassportFields) {
  const number = comparedPassportNumber(read.number);
  return number !== "" && comparedPassportNumber(stored.number) === number;
}

/**
 * The stored fields that have another value than the passport's. "TBA" in the place of a stored number
 * says nothing against the one that was read. A known number is another one than any other text.
 */
export function passportConflicts(stored: PassportFields, read: PassportFields) {
  const others = differingPassportFields(stored, read).filter(
    (field) => field !== "number" && stored[field]
  );
  const hasOtherNumber =
    comparedPassportNumber(stored.number) && read.number && !hasSameNumber(stored, read);
  return hasOtherNumber ? ["number" as const, ...others] : others;
}

/**
 * Two clear passports with another number and another birth date are two people, whatever their
 * names. Details somebody typed prove nothing of the kind: either could be a slip.
 */
function surelySomebodyElse<Id>(traveller: TripTraveller<Id>, read: PassportFields) {
  const { details, source, verified } = traveller;
  if (!details || (source === "other" && !verified)) {
    return false;
  }
  const differs = passportConflicts(details, read);
  return differs.includes("number") && differs.includes("dateOfBirth");
}

/**
 * What staff recorded of the person that this passport cannot belong to: another gender, or a child
 * for an adult. Only where the stored details do not say it already: then it was settled before.
 */
function personDiffers<Id>(
  { details, gender, isMinor, wouldBeMinor }: TripTraveller<Id>,
  read: PassportFields
): TripPassportReason | null {
  const recorded = recordedSex(gender);
  const printed = recordedSex(read.sex);
  if (!details?.sex && recorded && printed && recorded !== printed) {
    return "gender_differs";
  }
  return !details?.dateOfBirth &&
    isMinor !== undefined &&
    wouldBeMinor !== undefined &&
    isMinor !== wouldBeMinor
    ? "adult_child_differs"
    : null;
}

/** What a passport adds to the traveller who surely is its holder. */
function fill<Id>(traveller: TripTraveller<Id>, read: PassportFields): PassportDecision<Id> {
  const { details, hasPicture, id, verified } = traveller;
  if (!details) {
    return wait("details_unreadable", [traveller]);
  }
  const differs = passportConflicts(details, read);
  if (differs.length > 0) {
    return wait("details_differ", [traveller], differs);
  }
  if (
    hasPicture &&
    hasSameNumber(details, read) &&
    differingPassportFields(details, read).length === 0
  ) {
    return { kind: "same", travellerId: id };
  }
  const other = personDiffers(traveller, read);
  if (other) {
    return wait(other, [traveller]);
  }
  // Somebody compared these details with a document: adding to them would undo that.
  return verified ? wait("already_verified", [traveller]) : { kind: "complete", travellerId: id };
}

function byNumber<Id>(
  holders: TripTraveller<Id>[],
  read: PassportFields,
  tokens: Set<string>
): PassportDecision<Id> {
  const [holder] = holders;
  if (holders.length > 1) {
    return wait("number_on_several", holders);
  }
  return namesComeClose(tokens, nameTokens(holder.fullName, holder.givenName, holder.surname))
    ? fill(holder, read)
    : wait("number_on_other_name", holders);
}

function byName<Id>(traveller: TripTraveller<Id>, read: PassportFields): PassportDecision<Id> {
  const { details, source } = traveller;
  if (!details) {
    return wait("details_unreadable", [traveller]);
  }
  const differs = passportConflicts(details, read);
  if (differs.includes("dateOfBirth")) {
    return wait("birth_date_differs", [traveller], differs);
  }
  if (differs.includes("number")) {
    return wait("number_differs", [traveller], differs);
  }
  if (source === "other" && passportFieldNames(details).length === 0) {
    const other = personDiffers(traveller, read);
    return other ? wait(other, [traveller]) : { kind: "complete", travellerId: traveller.id };
  }
  return fill(traveller, read);
}

/** Decides what one reading does to a trip with these travellers. */
export function decidePassport<Id>(
  reading: PassportReading,
  travellers: readonly TripTraveller<Id>[]
): PassportDecision<Id> {
  const read = reading.details;
  const names = {
    fullName: `${reading.givenNames} ${reading.surname}`.trim(),
    givenName: reading.givenNames,
    surname: reading.surname,
  };
  const tokens = nameTokens(names.givenName, names.surname);
  const keys = storedNameKeys(names);
  const close = travellers.filter((traveller) =>
    namesComeClose(tokens, nameTokens(traveller.fullName, traveller.givenName, traveller.surname))
  );
  const unclear = unclearReading(reading);
  if (unclear) {
    return wait(unclear, close);
  }
  const holders = travellers.filter(({ details }) => details && hasSameNumber(details, read));
  if (holders.length > 0) {
    return byNumber(holders, read, tokens);
  }
  const couldBe = close.filter((traveller) => !surelySomebodyElse(traveller, read));
  const sameName = (traveller: TripTraveller<Id>) =>
    [...storedNameKeys(traveller)].some((key) => keys.has(key));
  // One listed traveller, two passports of that name: the first may have been given to the wrong one.
  const taken = close.filter(
    (traveller) =>
      traveller.source === "completed_from_passport" &&
      sameName(traveller) &&
      surelySomebodyElse(traveller, read)
  );
  if (taken.length > 0) {
    return wait("same_name_two_passports", taken);
  }
  if (couldBe.length === 0) {
    return { kind: "create" };
  }
  if (couldBe.length > 1) {
    return wait(couldBe.some(sameName) ? "several_same_name" : "similar_name", couldBe);
  }
  const [only] = couldBe;
  return sameName(only) ? byName(only, read) : wait("similar_name", couldBe);
}
