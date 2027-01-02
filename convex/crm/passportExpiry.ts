import { decryptPassportPayloadJson } from "../lib/passportPayloadCrypto";
import { looksWrong } from "./lib/passportDates";
import {
  parseIsoCalendarDate,
  parseNamedCalendarDate,
  parseNumericYmdCalendarDate,
} from "./referenceTimePolicy";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SIX_MONTHS_MS = 183 * MS_PER_DAY;

export type PassportExpiryUrgency = "critical" | "expired" | "ok" | "unknown" | "warning";

function dateOnlyAtNoon(value?: string | null) {
  const normalized = normalizePassportExpiryDate(value);
  if (!normalized) {
    return null;
  }
  const parsed = Date.parse(`${normalized}T12:00:00.000Z`);
  return Number.isNaN(parsed) ? null : parsed;
}

export function classifyPassportExpiryUrgency({
  expiryDate,
  referenceDate,
  travelDate,
}: {
  expiryDate?: string | null;
  referenceDate: string;
  travelDate?: string | null;
}): PassportExpiryUrgency {
  const expiryMs = dateOnlyAtNoon(expiryDate);
  const referenceMs = dateOnlyAtNoon(referenceDate);
  const travelMs = dateOnlyAtNoon(travelDate);
  if (expiryMs === null || referenceMs === null) {
    return "unknown";
  }
  if (expiryMs < referenceMs) {
    return "expired";
  }
  if (travelMs !== null && (expiryMs < travelMs + SIX_MONTHS_MS || expiryMs <= travelMs)) {
    return "critical";
  }
  if (expiryMs <= referenceMs + SIX_MONTHS_MS) {
    return "warning";
  }
  return "ok";
}

/** Expired, or not valid long enough after departure: what the reminder and To do are about. */
export const blocksDeparture = (dates: Parameters<typeof classifyPassportExpiryUrgency>[0]) =>
  ["critical", "expired"].includes(classifyPassportExpiryUrgency(dates));

/** What To do says of a passport that needs somebody. */
export const PASSPORT_DATE_STATES = [
  "ended",
  "endingSoon",
  "endsBeforeTripOver",
  "looksWrong",
] as const;

/** `lastDay` is the day the trip comes home. */
export function passportDateState({
  lastDay,
  today,
  ...dates
}: {
  expiryDate?: string | null;
  issueDate?: string | null;
  lastDay: string;
  today: string;
}): (typeof PASSPORT_DATE_STATES)[number] | "fine" {
  if (looksWrong(dates, today)) {
    return "looksWrong";
  }
  const urgency = classifyPassportExpiryUrgency({
    expiryDate: dates.expiryDate,
    referenceDate: today,
    travelDate: lastDay,
  });
  if (urgency === "expired") {
    return "ended";
  }
  if (urgency !== "critical") {
    return "fine";
  }
  // On its last day a passport still holds.
  const ends = normalizePassportExpiryDate(dates.expiryDate) ?? "";
  return ends < lastDay ? "endsBeforeTripOver" : "endingSoon";
}

/**
 * The expiry dates somebody still has to look at: all but those of `checked`, which the visa desk
 * checked, as long as such a passport outlasts the trip. Both lists hold one date for each person.
 */
export function withoutVisaDeskChecked(
  dates: readonly string[],
  checked: readonly string[],
  trip: { lastDay: string; today: string }
) {
  const left = [...dates];
  for (const expiryDate of checked) {
    const at = left.indexOf(expiryDate);
    if (at >= 0 && passportDateState({ expiryDate, ...trip }) === "endingSoon") {
      left.splice(at, 1);
    }
  }
  return left;
}

/** Strip encrypted passport sentinel values for display/export. */
export function cleanPassportField(value?: string | null) {
  const text = String(value ?? "").trim();
  return text && text.toUpperCase() !== "UNKNOWN" ? text : "";
}

/** Normalize spreadsheet or form expiry values to YYYY-MM-DD for list display. */
export function normalizePassportExpiryDate(value?: string | null) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed || trimmed.toUpperCase() === "UNKNOWN") {
    return;
  }
  const iso = parseIsoCalendarDate(trimmed);
  if (iso.matched) {
    return iso.date ?? undefined;
  }
  const numericYmd = parseNumericYmdCalendarDate(trimmed);
  if (numericYmd.matched) {
    return numericYmd.date ?? undefined;
  }
  return parseNamedCalendarDate(trimmed).date ?? undefined;
}

/** Resolve expiry from plain column and/or decrypted passport JSON (export parity). */
export function passportExpiryFromDecrypted(
  plainExpiry?: string | null,
  decrypted?: { expiryDate?: string } | null
): string {
  const fromPlain = normalizePassportExpiryDate(plainExpiry);
  if (fromPlain) {
    return fromPlain;
  }
  if (!decrypted) {
    return "";
  }
  return normalizePassportExpiryDate(cleanPassportField(decrypted.expiryDate)) ?? "";
}

/** Best-effort decrypt for bounded internal backfill jobs. Portal lists use the denormalized date. */
export async function resolvePassportExpiryForList(
  plainExpiry?: string | null,
  encryptedPayload?: string | null
): Promise<string> {
  const fromPlain = normalizePassportExpiryDate(plainExpiry);
  if (fromPlain) {
    return fromPlain;
  }
  if (!encryptedPayload) {
    return "";
  }

  const decrypted = await decryptPassportPayloadJson(encryptedPayload);
  return passportExpiryFromDecrypted(plainExpiry, decrypted);
}
