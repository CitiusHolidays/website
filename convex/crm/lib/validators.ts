import { ConvexError, v } from "convex/values";
import { isCalendarDate } from "../referenceTimePolicy";

export const MAX_QUERY_NOTES_WORDS = 30;
const WHITESPACE_PATTERN = /\s+/;

export function countWords(value: string | undefined | null) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(WHITESPACE_PATTERN).length;
}

export function assertMaxWordCount(
  value: string | undefined,
  maxWords: number,
  fieldLabel: string
) {
  if (value === undefined) {
    return;
  }
  const wordCount = countWords(value);
  if (wordCount > maxWords) {
    throw new ConvexError(`${fieldLabel} must be ${maxWords} words or fewer`);
  }
}

const TYPED_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Refuses a day the calendar does not have, such as 31 February, which a clock reads as 3 March. A
 * record saved with one before still opens and can be changed: the stored day passes as it is.
 */
export function assertDateExists(
  label: string,
  entered: string | null | undefined,
  stored?: string | null
) {
  const text = entered?.trim() ?? "";
  if (TYPED_DAY.test(text) && !isCalendarDate(text) && text !== stored?.trim()) {
    // The day itself stays out of the message, which is logged: it can be a birth date.
    throw new ConvexError(`${label} is not a real date. Enter another one.`);
  }
}

export function assertDateRangeOrder(
  startDate: string | undefined | null,
  endDate: string | undefined | null,
  startLabel: string,
  endLabel: string
) {
  const start = startDate?.trim();
  const end = endDate?.trim();
  if (!(start && end)) {
    return;
  }
  if (start > end) {
    throw new ConvexError(`${startLabel} must be on or before ${endLabel}.`);
  }
}

export const portalDateRangeValidator = v.optional(
  v.object({
    from: v.optional(v.string()),
    to: v.optional(v.string()),
  })
);

export interface PortalDateRange {
  from?: string;
  to?: string;
}

/** When a day starts in India, where a period is picked. The server's own clock is on UTC. */
export function parsePortalDateOnly(value: string | undefined): number | null {
  if (!value?.trim()) {
    return null;
  }
  const text = value.trim();
  if (!isCalendarDate(text)) {
    return null;
  }
  return new Date(`${text}T00:00:00+05:30`).getTime();
}

export function endOfPortalDateOnly(value: string | undefined): number | null {
  const start = parsePortalDateOnly(value);
  if (start === null) {
    return null;
  }
  return start + 24 * 60 * 60 * 1000 - 1;
}

export function resolvePortalDateRange(range?: PortalDateRange | null) {
  if (!range) {
    return null;
  }
  const sinceMs = parsePortalDateOnly(range.from);
  const untilMs = endOfPortalDateOnly(range.to);
  if (sinceMs === null && untilMs === null) {
    return null;
  }
  return {
    sinceMs: sinceMs ?? 0,
    untilMs: untilMs ?? Date.now(),
  };
}

export function filterRecordsByDateRange<T extends { createdAt: number }>(
  records: T[],
  range?: PortalDateRange | null
) {
  const resolved = resolvePortalDateRange(range);
  if (!resolved) {
    return records;
  }
  return records.filter(
    (record) => record.createdAt >= resolved.sinceMs && record.createdAt <= resolved.untilMs
  );
}
