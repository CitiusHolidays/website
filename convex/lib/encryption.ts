"use node";

import crypto from "node:crypto";
import {
  knownPassportFields,
  mergedPassportFields,
  normalizePassportNumber,
  type PassportFields,
  passportLastFour,
  UNKNOWN_PASSPORT_VALUE,
} from "../crm/lib/passportFields";
import { KEYED_HASH_LABEL, KEYED_HASH_PREFIX } from "./keyedHashFormat";
import { isRuntimeObject, isRuntimeString } from "./runtimeValues";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 16; // 128 bits
const AUTH_TAG_LENGTH = 16; // 128 bits

/**
 * The deployment has no encryption key. Unlike a corrupt payload, this affects every record, so
 * callers that tolerate one unreadable payload must still let this error through.
 */
export class EncryptionConfigurationError extends Error {
  constructor() {
    super("ENCRYPTION_KEY environment variable is not configured. Base64 string required.");
    this.name = "EncryptionConfigurationError";
  }
}

function getEncryptionKey(): Buffer {
  const key = process.env.ENCRYPTION_KEY;
  if (!key) {
    throw new EncryptionConfigurationError();
  }
  return Buffer.from(key, "base64");
}

interface EncryptedPassportDetails extends PassportDetailsPayload {
  encryptedAt: string;
  issueDate: string;
}

function encrypt(data: EncryptedPassportDetails): string {
  const key = getEncryptionKey();
  const plaintext = JSON.stringify(data);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  let encrypted = cipher.update(plaintext, "utf8", "base64");
  encrypted += cipher.final("base64");
  const authTag = cipher.getAuthTag();
  return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted}`;
}

function decrypt(encryptedData: string, parseJson?: true): EncryptedPassportDetails;
function decrypt(encryptedData: string, parseJson: false): string;
function decrypt(encryptedData: string, parseJson = true): EncryptedPassportDetails | string {
  if (!encryptedData) {
    throw new Error("Encrypted passport details are required");
  }
  const key = getEncryptionKey();
  const parts = encryptedData.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted data format");
  }
  const [ivBase64, authTagBase64, ciphertext] = parts;
  const iv = Buffer.from(ivBase64, "base64");
  const authTag = Buffer.from(authTagBase64, "base64");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext, "base64", "utf8");
  decrypted += decipher.final("utf8");
  if (!parseJson) {
    return decrypted;
  }
  const parsed = JSON.parse(decrypted);
  if (
    !(
      isRuntimeObject(parsed) &&
      "dateOfBirth" in parsed &&
      "encryptedAt" in parsed &&
      "expiryDate" in parsed &&
      "issueDate" in parsed &&
      "nationality" in parsed &&
      "number" in parsed &&
      isRuntimeString(parsed.dateOfBirth) &&
      isRuntimeString(parsed.encryptedAt) &&
      isRuntimeString(parsed.expiryDate) &&
      isRuntimeString(parsed.issueDate) &&
      isRuntimeString(parsed.nationality) &&
      isRuntimeString(parsed.number)
    )
  ) {
    throw new Error("Invalid encrypted passport details");
  }
  return {
    dateOfBirth: parsed.dateOfBirth,
    encryptedAt: parsed.encryptedAt,
    expiryDate: parsed.expiryDate,
    issueDate: parsed.issueDate,
    nationality: parsed.nationality,
    number: parsed.number,
    // Absent from every payload written before the passport check existed.
    placeOfBirth: isRuntimeString(parsed.placeOfBirth) ? parsed.placeOfBirth : undefined,
    placeOfIssue: isRuntimeString(parsed.placeOfIssue) ? parsed.placeOfIssue : undefined,
    sex: isRuntimeString(parsed.sex) ? parsed.sex : undefined,
  };
}

export function encryptBuffer(buffer: Buffer): Buffer {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]);
}

export function decryptBuffer(combinedBuffer: Buffer): Buffer {
  const key = getEncryptionKey();
  if (combinedBuffer.length < IV_LENGTH + AUTH_TAG_LENGTH) {
    throw new Error("Invalid encrypted buffer length");
  }
  const iv = combinedBuffer.subarray(0, IV_LENGTH);
  const authTag = combinedBuffer.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
  const ciphertext = combinedBuffer.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

/** The plain hash that was stored before `keyedHash`. Only to find or replace a value of before. */
export const plainHash = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

/** What the rebuild makes of a plain value of before; `keyedHash` of a text is that of its hash. */
export function keyedHashOfPlain(plainValue: string): string {
  const secret = process.env.ENCRYPTION_KEY;
  if (!secret) {
    throw new EncryptionConfigurationError();
  }
  const key = crypto.createHash("sha256").update(`${KEYED_HASH_LABEL}:${secret}`).digest();
  const digest = crypto.createHmac("sha256", key).update(plainValue).digest("hex");
  return `${KEYED_HASH_PREFIX}${digest}`;
}

/**
 * The hash stored for a value that few others could be, such as a passport number or a birth date.
 * It is keyed, so a copy of the database is not enough to try every possible value.
 * `keyedTextHash` in passportPayloadCrypto.ts makes the same one where Node's crypto is missing.
 */
export const keyedHash = (text: string) => keyedHashOfPlain(plainHash(text));

/** What is stored beside a passport's encrypted number: its keyed hash and its last four characters. */
export function passportNumberFacts(number: string | undefined) {
  const compared = normalizePassportNumber(number ?? "");
  return compared
    ? { lastFour: passportLastFour(compared), passportNumberHash: keyedHash(compared) }
    : {};
}

export interface PassportDetailsPayload {
  dateOfBirth: string;
  expiryDate: string;
  issueDate?: string;
  nationality: string;
  number: string;
  placeOfBirth?: string;
  placeOfIssue?: string;
  sex?: string;
}

export function encryptPassportDetails(passportDetails: PassportDetailsPayload): string {
  const required: Array<keyof PassportDetailsPayload> = [
    "number",
    "expiryDate",
    "nationality",
    "dateOfBirth",
  ];
  for (const field of required) {
    if (!passportDetails[field]) {
      throw new Error(`Passport ${field} is required`);
    }
  }
  return encrypt({
    dateOfBirth: passportDetails.dateOfBirth,
    encryptedAt: new Date().toISOString(),
    expiryDate: passportDetails.expiryDate,
    issueDate: passportDetails.issueDate ?? "",
    nationality: passportDetails.nationality,
    number: passportDetails.number,
    // JSON leaves an undefined field out, so these stay absent when nobody knows them.
    placeOfBirth: passportDetails.placeOfBirth,
    placeOfIssue: passportDetails.placeOfIssue,
    sex: passportDetails.sex,
  });
}

/** Encrypts the fields that are known; the required ones nobody knows are stored as unknown. */
export function encryptPassportFields(fields: PassportFields): string {
  return encryptPassportDetails({
    ...fields,
    dateOfBirth: fields.dateOfBirth || UNKNOWN_PASSPORT_VALUE,
    expiryDate: fields.expiryDate || UNKNOWN_PASSPORT_VALUE,
    nationality: fields.nationality || UNKNOWN_PASSPORT_VALUE,
    number: fields.number || UNKNOWN_PASSPORT_VALUE,
  });
}

export function decryptPassportDetails(
  encryptedDetails: string
): PassportDetailsPayload & { encryptedAt: string; issueDate?: string } {
  return decrypt(encryptedDetails, true);
}

/** The stored details with what the incoming ones change (`mergedPassportFields`), as one payload. */
export function mergePassportPayloads(stored: string, incoming: string): string {
  const [storedFields, incomingFields] = [stored, incoming].map((payload) =>
    knownPassportFields({ ...decryptPassportDetails(payload) })
  );
  return encryptPassportFields(mergedPassportFields(storedFields, incomingFields));
}
