"use node";

import type { Infer } from "convex/values";
import { encryptPassportDetails, hash, passportNumberFacts } from "../lib/encryption";
import { resolveRoomCategory } from "../lib/roomTypes";
import { propertiesWhen } from "../lib/runtimeValues";
import { PASSENGER_IMPORT_BATCH_SIZE } from "./importBatchPolicy";
import {
  exportKindValidator as exportKindValidatorDefinition,
  internalPassengerImportRow as internalPassengerImportRowDefinition,
  publicPassengerImportRow as publicPassengerImportRowDefinition,
} from "./importRowValidators";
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
  const hasPassportDetails = Boolean(
    passportNumber ||
      clean(passport?.dateOfBirth) ||
      clean(passport?.issueDate) ||
      clean(passport?.expiryDate) ||
      clean(passport?.nationality)
  );
  if (!hasPassportDetails) {
    return null;
  }
  return {
    dateOfBirth: clean(passport?.dateOfBirth) || "UNKNOWN",
    expiryDate: clean(passport?.expiryDate) || "UNKNOWN",
    issueDate: clean(passport?.issueDate),
    nationality: clean(passport?.nationality) || "UNKNOWN",
    number: passportNumber || "UNKNOWN",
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
    otherRows: otherRows.map(({ dateOfBirth, passportNumber, ...row }) => ({
      ...row,
      ...sheetPassportNumber(clean(passportNumber)),
      ...propertiesWhen(dateOfBirth, () => ({ birthDate: dateOfBirth })),
    })),
  };
}
export type OtherRowsOfSheet = ReturnType<typeof prepareOtherRows>;

function sheetPassportNumber(passportNumber: string) {
  const { lastFour: passportLastFour, passportNumberHash } = passportNumberFacts(passportNumber);
  const passportNumberSpacedHash = hash(passportNumber.toUpperCase());
  return {
    passportLastFour,
    passportNumberHash,
    ...propertiesWhen(
      passportNumberHash && passportNumberSpacedHash !== passportNumberHash,
      () => ({
        passportNumberSpacedHash,
      })
    ),
  };
}

export function preparePassengerRows(
  rows: PublicPassengerImportRow[]
): InternalPassengerImportRow[] {
  return rows.map((row) => {
    const { passport, sourceStatus: _sourceStatus, ...rest } = row;
    const passportNumber = clean(passport?.number);
    const normalizedPassport = normalizePassport(passport, passportNumber);

    const roomType = row.roomType === undefined ? undefined : resolveRoomCategory(row.roomType);
    if (row.roomType !== undefined && !roomType) {
      throw new Error(
        `Unsupported room type for ${row.sourceSheet}:${row.sourceRowNumber}; use Single, Twin, Double, Triple, Child with Bed, or Family Room`
      );
    }
    const normalizedGender = normalizePassengerGender(row.gender);

    const birthDate = normalizeIsoDate(passport?.dateOfBirth) ?? undefined;
    return {
      ...rest,
      ...propertiesWhen(birthDate, () => ({ birthDate })),
      encryptedPassportPayload: normalizedPassport
        ? encryptPassportDetails(normalizedPassport)
        : undefined,
      gender: normalizedGender,
      passportContentFingerprint: normalizedPassport
        ? hash(JSON.stringify(normalizedPassport))
        : undefined,
      passportExpiryDate: normalizePassportExpiryDate(clean(passport?.expiryDate)),
      ...sheetPassportNumber(passportNumber),
      // SAFETY: roomType is selected from the canonical room-type aliases immediately above.
      roomType: roomType as InternalPassengerImportRow["roomType"],
    };
  });
}
