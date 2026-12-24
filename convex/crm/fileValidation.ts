import type { RuntimeValue } from "../lib/runtimeValues";
import { isRuntimeNumber } from "../lib/runtimeValues";
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

const MIME_TOKEN = /^[a-z0-9!#$&^_.+*-]+\/[a-z0-9!#$&^_.+*-]+$/i;
/** The longest type and subtype a MIME type may have (RFC 6838): 127 characters each. */
const MAX_MIME_TYPE_LENGTH = 255;
const DISALLOWED_ACTIVE_MIME_TYPES = new Set([
  "application/xhtml+xml",
  "image/svg+xml",
  "text/html",
  "text/javascript",
]);

/** Types a commercial file (query, proposal or job card file area) may be. Shared with the editor. */
export const COMMERCIAL_FILE_MIME_PREFIXES = [
  "application/pdf",
  "image/",
  "text/plain",
  "application/msword",
  "application/vnd.ms-",
  "application/vnd.openxmlformats-officedocument.",
] as const;

export function normalizeMimeType(value: RuntimeValue) {
  return String(value ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
}

export function isAllowedAttachmentMimeType(
  value: RuntimeValue,
  allowedPrefixes: readonly string[]
) {
  const normalized = normalizeMimeType(value);
  return (
    normalized.length <= MAX_MIME_TYPE_LENGTH &&
    MIME_TOKEN.test(normalized) &&
    !DISALLOWED_ACTIVE_MIME_TYPES.has(normalized) &&
    allowedPrefixes.some((prefix) => normalized.startsWith(prefix))
  );
}

export function resolveStorageMimeType(storageType: RuntimeValue, claimedType: RuntimeValue) {
  const storageMimeType = normalizeMimeType(storageType);
  return storageMimeType || normalizeMimeType(claimedType);
}

export function storageMimeTypeMatchesClaim(storageType: RuntimeValue, claimedType: RuntimeValue) {
  const storageMimeType = normalizeMimeType(storageType);
  const claimedMimeType = normalizeMimeType(claimedType);
  return !(storageMimeType && claimedMimeType) || storageMimeType === claimedMimeType;
}

export function isExactAttachmentSize(actualSize: RuntimeValue, claimedSize: RuntimeValue) {
  return (
    isRuntimeNumber(actualSize) &&
    isRuntimeNumber(claimedSize) &&
    Number.isSafeInteger(actualSize) &&
    Number.isSafeInteger(claimedSize) &&
    actualSize >= 1 &&
    actualSize <= MAX_ATTACHMENT_BYTES &&
    actualSize === claimedSize
  );
}
