import { instantMs } from "@convex/crm/referenceTimePolicy";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/formatDate";
import {
  EMPTY_DATE_RANGE,
  getFilterDateRangeError,
  normalizeDateRange,
} from "@/lib/portal/periodFilter";
import { shortTravelDates } from "@/lib/portal/shortText";
import { getDashboardPeriodPresetId } from "./periodPresets";

/**
 * The chosen period beside a heading: "last 30 days", "1 – 20 Dec 2026". Nothing for All time, nor for
 * dates that are not applied because they are the wrong way round.
 */
export function periodInHeading(dateRange) {
  const { from, to } = normalizeDateRange(dateRange);
  if (!(from || to) || getFilterDateRangeError({ from, to })) {
    return "";
  }
  const preset = getDashboardPeriodPresetId({ from, to });
  if (preset) {
    return preset === "30d" ? "last 30 days" : "this month";
  }
  // No viewer's day is given, so the year is always written.
  const { short } = shortTravelDates(from || to, from && to, "");
  if (from && to) {
    return short;
  }
  return `${from ? "from" : "until"} ${short}`;
}

/** @param {{ from: string | null, to: string | null }} dateRange */
export function formatPeriodLabel(dateRange) {
  const { from, to } = normalizeDateRange(dateRange || EMPTY_DATE_RANGE);
  if (!(from || to)) {
    return "All time";
  }
  if (from && to) {
    return `${formatDisplayDate(from)} – ${formatDisplayDate(to)}`;
  }
  if (from) {
    return `From ${formatDisplayDate(from)}`;
  }
  return `Until ${formatDisplayDate(to)}`;
}

export function formatDataAsOf(iso) {
  if (!iso) {
    return null;
  }
  try {
    const formatted = formatDisplayDateTime(iso);
    return formatted === "-" ? null : formatted;
  } catch {
    return null;
  }
}

export function isSummaryStale(iso, staleMinutes = 5) {
  if (!iso) {
    return false;
  }
  const ms = instantMs(iso);
  if (ms === null) {
    return false;
  }
  return Date.now() - ms > staleMinutes * 60 * 1000;
}

export function formatRelativeTime(iso) {
  if (!iso) {
    return "";
  }
  const ms = instantMs(iso);
  if (ms === null) {
    return "";
  }
  const diffMinutes = Math.max(0, Math.floor((Date.now() - ms) / 60_000));
  if (diffMinutes < 1) {
    return "just now";
  }
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`;
  }
  const hours = Math.floor(diffMinutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}
