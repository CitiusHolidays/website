"use node";

import type { Infer } from "convex/values";
import {
  encryptPassportDetails,
  keyedHash,
  passportNumberFacts,
  plainHash,
} from "../lib/encryption";
import { resolveRoomCategory } from "../lib/roomTypes";
import { propertiesWhen } from "../lib/runtimeValues";
import { PASSENGER_IMPORT_BATCH_SIZE } from "./importBatchPolicy";
import { isNameOnlyKey } from "./importProcessor";
import {
  exportKindValidator as exportKindValidatorDefinition,
  internalPassengerImportRow as internalPassengerImportRowDefinition,
  publicPassengerImportRow as publicPassengerImportRowDefinition,
} from "./importRowValidators";
import { importKeyOfPerson, textInNumberKey } from "./lib/importKeys";
import {
  comparedPassportNumber,
  passportNumberWithDashes,
  UNKNOWN_PASSPORT_VALUE,
} from "./lib/passportFields";
import type { publicSheetMateValidator } from "./passengerImportMatching";
import { normalizePassportExpiryDate } from "./passportExpiry";
import { normalizeIsoDate } from "./travellerGuardianPolicy";

export const exportKindValidator = exportKindValidatorDefinition;
export const internalPassengerImportRow = internalPassengerImportRowDefinition;
export const publicPassengerImportRow = publicPassengerImportRowDefinition;

export type InternalPassengerImportRow = Infer<typeof internalPassengerImportRow>;
export type PublicPassengerImportRow = Infer<typeof publicPassengerImportRow>;

export const IMPORT_BATCH_SIZE = PASSENGER_IMPORT_BATCH_SIZE;

export interface RoomSummary {
  [roomType: string]: number;
}

export function chunkRows<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

export function mergeRoomSummaries(left: RoomSummary, right: RoomSummary): RoomSummary {
  const merged = { ...left };
  for (const [roomType, count] of Object.entries(right)) {
    merged[roomType] = (merged[roomType] ?? 0) + count;
  }
  return merged;
}

function clean(value?: string) {
  return String(value ?? "").trim();
}

/** A value the parser or a caller filled with the UNKNOWN placeholder is absent. */
function knownPassportText(value?: string) {
  const text = clean(value);
  return text.toUpperCase() === UNKNOWN_PASSPORT_VALUE ? "" : text;
}

function normalizePassengerGender(gender: PublicPassengerImportRow["gender"]) {
  if (gender === "M" || gender === "male") {
    return "Male" as const;
  }
  if (gender === "F" || gender === "female") {
    return "Female" as const;
  }
  return gender;
}

function normalizePassport(passport: PublicPassengerImportRow["passport"], passportNumber: string) {
  const dateOfBirth = knownPassportText(passport?.dateOfBirth);
  const issueDate = knownPassportText(passport?.issueDate);
  const expiryDate = knownPassportText(passport?.expiryDate);
  const nationality = knownPassportText(passport?.nationality);
  const placeOfIssue = knownPassportText(passport?.placeOfIssue);
  const hasPassportDetails = Boolean(
    passportNumber || dateOfBirth || issueDate || expiryDate || nationality
  );
  if (!hasPassportDetails) {
    return null;
  }
  return {
    dateOfBirth: dateOfBirth || UNKNOWN_PASSPORT_VALUE,
    expiryDate: expiryDate || UNKNOWN_PASSPORT_VALUE,
    issueDate,
    nationality: nationality || UNKNOWN_PASSPORT_VALUE,
    number: passportNumber || UNKNOWN_PASSPORT_VALUE,
    ...propertiesWhen(placeOfIssue, () => ({ placeOfIssue })),
  };
}

/** What finds a guest by a passport number, for the numbers of a sheet's other batches. */
export type PublicSheetMate = Infer<typeof publicSheetMateValidator>;

/** What the browser says of the sheet's rows that come in other batches, as the preview reads it. */
export function prepareOtherRows({
  otherPassportNumbers = [],
  otherRows = [],
}: {
  otherPassportNumbers?: string[];
  otherRows?: PublicSheetMate[];
}) {
  return {
    otherPassportNumbers: otherPassportNumbers.map((number) => sheetPassportNumber(clean(number))),
    otherRows: otherRows.map(({ dateOfBirth, passportNumber, ...row }) => {
      const importKey = sheetImportKey({ ...row, dateOfBirth });
      return {
        ...row,
        ...savedImportKey({ ...row, importKey }),
        ...sheetPassportNumber(clean(passportNumber), importKey),
        ...propertiesWhen(dateOfBirth, () => ({ birthDate: dateOfBirth })),
      };
    }),
  };
}
export type OtherRowsOfSheet = ReturnType<typeof prepareOtherRows>;

/** The key a sheet gives a guest. One made from "TBA" would mean everybody who has no number yet. */
const sheetImportKey = (row: {
  contactNo?: string;
  dateOfBirth?: string;
  fullName: string;
  importKey: string;
}) => (textInNumberKey(row.importKey) ? importKeyOfPerson(row) : row.importKey);

/**
 * The key a guest is saved and compared with. A sheet's own holds the passport number, the birth
 * date, the phone or the name, so all of it is kept as its keyed hash.
 */
const savedImportKey = (row: { fullName: string; importKey: string }) => ({
  importKey: row.importKey.trim() ? keyedHash(row.importKey) : "",
  importKeyIsName: isNameOnlyKey(row),
});

/** The words that the import window of before took for no number, and left out of the key. */
const LEFT_OUT_BEFORE =
  /^(?:tb[acd]$|(?:applied|pending|awaited|not available|under renewal|in process)\b)/i;
/**
 * The key that a guest with a text such as "TO FOLLOW" for a number was saved with before, for the way
 * back. An older window sends it; the one of today sends the key of somebody without a number.
 */
function keySavedBefore(passportNumber: string, sheetKey: string) {
  const text = textInNumberKey(sheetKey) ?? passportNumber;
  return !text || comparedPassportNumber(text) || LEFT_OUT_BEFORE.test(text)
    ? undefined
    : `passport:${text.toUpperCase()}`;
}

function sheetPassportNumber(passportNumber: string, importKey?: string, sheetKey = "") {
  const { lastFour: passportLastFour, passportNumberHash } = passportNumberFacts(passportNumber);
  const spaced = passportNumber.toUpperCase();
  const compared = comparedPassportNumber(passportNumber);
  const dashed = passportNumberWithDashes(passportNumber);
  const isSpaced = compared !== "" && spaced !== compared;
  const savedBefore = keySavedBefore(passportNumber, sheetKey);
  const earlier = {
    ...propertiesWhen(importKey, () => ({ importKey })),
    ...propertiesWhen(compared && dashed !== compared, () => ({
      passportNumberDashedHash: plainHash(dashed),
    })),
    ...propertiesWhen(compared, () => ({ passportNumberHash: plainHash(compared) })),
    ...propertiesWhen(isSpaced, () => ({ passportNumberSpacedHash: plainHash(spaced) })),
    ...propertiesWhen(savedBefore, () => ({ savedImportKey: savedBefore })),
  };
  return {
    earlier,
    passportLastFour,
    passportNumberHash,
    ...propertiesWhen(isSpaced, () => ({ passportNumberSpacedHash: keyedHash(spaced) })),
  };
}

/** What was saved of a number then: any text, hashed and cut with its dashes. */
function numberAsBefore(number: string) {
  const dashed = passportNumberWithDashes(number);
  const spaced = number.toUpperCase();
  return {
    passportLastFour: number ? dashed.slice(-4) : undefined,
    passportNumberHash: number ? plainHash(dashed) : undefined,
    passportNumberSpacedHash: spaced === dashed ? undefined : plainHash(spaced),
  };
}

/** The rows as they were prepared before, to know an import that ran then by its batches. */
export const rowsAsBefore = (
  rows: PublicPassengerImportRow[],
  prepared: InternalPassengerImportRow[]
) =>
  prepared.map(({ earlier: _earlier, importKeyIsName: _isName, ...row }, position) => {
    const { importKey, passport, passportStatus } = rows[position] ?? row;
    const number = knownPassportText(passport?.number);
    const details = normalizePassport(passport, number);
    return {
      ...row,
      importKey,
      passportStatus,
      ...numberAsBefore(number),
      passportContentFingerprint: details ? plainHash(JSON.stringify(details)) : undefined,
    };
  });

export function preparePassengerRows(
  rows: PublicPassengerImportRow[]
): InternalPassengerImportRow[] {
  return rows.map((row) => {
    const { passport, sourceStatus: _sourceStatus, ...rest } = row;
    const passportNumber = knownPassportText(passport?.number);
    const normalizedPassport = normalizePassport(passport, passportNumber);

    const roomType = row.roomType === undefined ? undefined : resolveRoomCategory(row.roomType);
    if (row.roomType !== undefined && !roomType) {
      throw new Error(
        `Unsupported room type for ${row.sourceSheet}:${row.sourceRowNumber}; use Single, Twin, Double, Triple, Child with Bed, or Family Room`
      );
    }
    const normalizedGender = normalizePassengerGender(row.gender);

    const birthDate = normalizeIsoDate(passport?.dateOfBirth) ?? undefined;
    const importKey = sheetImportKey({ ...row, dateOfBirth: birthDate });
    // An older window calls "TBA" a received passport.
    const isNoNumber = passportNumber !== "" && !comparedPassportNumber(passportNumber);
    return {
      ...rest,
      ...propertiesWhen(birthDate, () => ({ birthDate })),
      encryptedPassportPayload: normalizedPassport
        ? encryptPassportDetails(normalizedPassport)
        : undefined,
      gender: normalizedGender,
      ...savedImportKey({ ...row, importKey }),
      passportContentFingerprint: normalizedPassport
        ? keyedHash(JSON.stringify(normalizedPassport))
        : undefined,
      passportExpiryDate: normalizePassportExpiryDate(knownPassportText(passport?.expiryDate)),
      ...sheetPassportNumber(passportNumber, importKey, row.importKey),
      passportStatus:
        isNoNumber && row.passportStatus === "Received" ? undefined : row.passportStatus,
      // SAFETY: roomType is selected from the canonical room-type aliases immediately above.
      roomType: roomType as InternalPassengerImportRow["roomType"],
    };
  });
}
