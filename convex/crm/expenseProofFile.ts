import { boundedFileName } from "../lib/boundedText";
import {
  isAllowedAttachmentMimeType,
  isExactAttachmentSize,
  normalizeMimeType,
  resolveStorageMimeType,
  storageMimeTypeMatchesClaim,
} from "./fileValidation";
import { PERMISSIONS } from "./lib/rolePolicy";

/** The checks on an expense receipt, the same whether it came in one piece or in parts. */

const ALLOWED_MIME_PREFIXES = [
  "application/pdf",
  "image/",
  "application/msword",
  "application/vnd.ms-",
  "application/vnd.openxmlformats-officedocument.",
];
const TYPE_ERROR = "File type not allowed. Use PDF, Office, or image files.";
const SIZE_ERROR = "Each file must be between 1 byte and 15 MB.";

export function canUploadExpenseProof(access: { permissions: string[] }) {
  return (
    access.permissions.includes(PERMISSIONS.CREATE_EXPENSES) ||
    access.permissions.includes(PERMISSIONS.MANAGE_EXPENSES) ||
    access.permissions.includes(PERMISSIONS.MANAGE_ALL_EXPENSES)
  );
}

export function claimedProofTypeError(mimeType: string) {
  return isAllowedAttachmentMimeType(mimeType, ALLOWED_MIME_PREFIXES) ? null : TYPE_ERROR;
}

export function claimedProofSizeError(fileSize: number) {
  return isExactAttachmentSize(fileSize, fileSize) ? null : SIZE_ERROR;
}

/** Checks the file that arrived against what was claimed for it. */
export function checkProofFile(
  file: Pick<Blob, "size" | "type">,
  claim: { fileSize: number; mimeType: string }
) {
  const actualMimeType = resolveStorageMimeType(file.type, claim.mimeType);
  let error: string | null = null;
  if (!storageMimeTypeMatchesClaim(file.type, claim.mimeType)) {
    error = "Uploaded file type does not match its declared MIME type.";
  } else if (claimedProofTypeError(actualMimeType)) {
    error = TYPE_ERROR;
  } else if (!isExactAttachmentSize(file.size ?? 0, claim.fileSize)) {
    error = SIZE_ERROR;
  }
  return { error, mimeType: normalizeMimeType(actualMimeType) || "application/octet-stream" };
}

export function proofFileName(fileName: string) {
  return boundedFileName(fileName) || "expense proof";
}
