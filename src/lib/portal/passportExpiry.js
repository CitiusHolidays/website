import { indiaCalendarDate, isCalendarDate } from "@convex/crm/referenceTimePolicy";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SIX_MONTHS_MS = 183 * MS_PER_DAY;

function parseDate(value) {
  if (!value) {
    return null;
  }
  const text = String(value).trim();
  if (!text || text.toUpperCase() === "UNKNOWN" || !isCalendarDate(text)) {
    return null;
  }
  const parsed = Date.parse(`${text}T12:00:00.000Z`);
  return Number.isNaN(parsed) ? null : parsed;
}

function startOfTodayMs(today = new Date()) {
  return Date.parse(`${indiaCalendarDate(today.getTime())}T12:00:00.000Z`);
}

export function getPassportExpiryInfo({ expiryDate, travelDate, today = new Date() }) {
  const expiryMs = parseDate(expiryDate);
  const travelMs = parseDate(travelDate);
  const todayMs = startOfTodayMs(today);

  if (expiryMs === null) {
    return { daysLeft: null, daysPast: null, level: "unknown" };
  }

  const daysLeft = Math.ceil((expiryMs - todayMs) / MS_PER_DAY);
  if (daysLeft < 0) {
    return { daysLeft, daysPast: Math.abs(daysLeft), level: "expired" };
  }

  if (travelMs !== null) {
    const validThroughTravel = expiryMs >= travelMs + SIX_MONTHS_MS;
    if (!validThroughTravel || expiryMs <= travelMs) {
      return { daysLeft, daysPast: null, level: "critical" };
    }
  }

  const renewThreshold = todayMs + SIX_MONTHS_MS;
  if (expiryMs <= renewThreshold) {
    return { daysLeft, daysPast: null, level: "warning" };
  }

  return { daysLeft, daysPast: null, level: "ok" };
}
