export interface PassengerImportMutationResult {
  batches?: Array<{
    batchId: string;
    errors: Array<{
      id: string;
      kind: string;
      message: string;
      sourceRowNumber?: number;
    }>;
    status: string;
  }>;
  created: number;
  failed?: number;
  guardianLinks?: {
    linked: number;
    warnings: Array<{ fullName: string; message: string; sourceRowNumber?: number }>;
  };
  /** Rows whose guest staff deleted: left out on purpose, so no failure. */
  leftOut?: number;
  total: number;
  /** Those of `updated` whose guest had all of the row already. */
  unchanged?: number;
  updated: number;
}

/** What an upload did, in one sentence for the report and the message. */
export function importCountsText({
  created = 0,
  failed = 0,
  leftOut = 0,
  unchanged = 0,
  updated = 0,
}: Partial<PassengerImportMutationResult>) {
  const left = leftOut > 0 ? `, left out ${leftOut}` : "";
  return created + failed === 0 && updated > 0 && unchanged === updated
    ? `Nothing changed: ${formatCount(updated, "guest")} already saved${left}`
    : `Created ${created}, updated ${updated}${left}`;
}

export interface PassengerImportResultMessage {
  failed: number;
  isPartialFailure: boolean;
  message: string;
}

function guardianLinkText(links: PassengerImportMutationResult["guardianLinks"]) {
  const parts = [
    links?.linked ? `Linked ${formatCount(links.linked, "minor")} to a guardian` : "",
    links?.warnings.length
      ? `${formatCount(links.warnings.length, "guardian reference")} ${links.warnings.length === 1 ? "needs" : "need"} review`
      : "",
  ].filter(Boolean);
  return parts.length > 0 ? ` ${parts.join("; ")}.` : "";
}

export function buildPassengerImportResultMessage(
  result: PassengerImportMutationResult,
  successLabel: string,
  roomSummaryText = ""
): PassengerImportResultMessage {
  const failed = Number(result.failed || 0);
  const base = `${successLabel}. ${importCountsText(result)}, total processed ${result.total}.`;
  const room = roomSummaryText ? ` Room summary: ${roomSummaryText}` : "";
  const guardians = guardianLinkText(result.guardianLinks);
  return {
    failed,
    isPartialFailure: failed > 0,
    message:
      failed > 0
        ? `${base} ${formatCount(failed, "row")} failed.${guardians}${room}`
        : `${base}${guardians}${room}`,
  };
}

import { formatCount } from "@/lib/countMessage";
