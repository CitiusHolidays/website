import { isCalendarDate } from "@convex/crm/referenceTimePolicy";

export function isIsoDate(value) {
  return isCalendarDate(String(value ?? "").trim());
}

/**
 * @param {string | null | undefined} start
 * @param {string | null | undefined} end
 * @param {{ startLabel?: string, endLabel?: string }} [labels]
 * @returns {string | null}
 */
export function getDateRangeError(
  start,
  end,
  { startLabel = "Start date", endLabel = "End date" } = {}
) {
  const from = String(start ?? "").trim();
  const to = String(end ?? "").trim();
  if (!(from && to)) {
    return null;
  }
  if (!(isIsoDate(from) && isIsoDate(to))) {
    return null;
  }
  if (from > to) {
    return `${startLabel} must be on or before ${endLabel}.`;
  }
  return null;
}
