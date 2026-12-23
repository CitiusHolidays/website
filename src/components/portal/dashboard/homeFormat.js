import { formatMoney } from "@convex/lib/money";

/** How many rows or cards of a queue the home shows. "See all" opens the rest. */
export const HOME_ROWS = 3;

const CRORE = 10_000_000;
const LAKH = 100_000;
const DAY_MS = 86_400_000;
const INDIA_TIME = "Asia/Kolkata";

const shortNumber = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const wholeNumber = new Intl.NumberFormat("en-IN");
const monthName = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const monthAndYear = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});
const dayAndMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" });

/** "35.62 Cr" and "4.5 L". The full figure always stands beside it or in the table. */
export function shortAmount(value) {
  const amount = Number(value || 0);
  const size = Math.abs(amount);
  if (size >= CRORE) {
    return `${shortNumber.format(amount / CRORE)} Cr`;
  }
  return size >= LAKH ? `${shortNumber.format(amount / LAKH)} L` : wholeNumber.format(amount);
}

export function formatCount(value) {
  return wholeNumber.format(Number(value || 0));
}

/** "40", or "240+" when the server stopped before the last row. */
export function formatTotal(total, complete) {
  return `${formatCount(total)}${complete === false ? "+" : ""}`;
}

/** The app stores approval amounts without a currency for anything but an expense. */
export function formatDecisionAmount({ amount, currency }) {
  if (amount === null || amount === undefined || amount === 0) {
    return "";
  }
  return currency ? formatMoney(amount, currency) : wholeNumber.format(amount);
}

export function plural(count, one, many = `${one}s`) {
  return `${formatCount(count)} ${count === 1 ? one : many}`;
}

/** Whole days between two YYYY-MM-DD days. */
export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

const indiaDay = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  timeZone: INDIA_TIME,
  year: "numeric",
});

/**
 * "12 days", and "Waiting 12 days" for who hears it without the row: calendar days in India. Null
 * when no time was recorded.
 */
export function waitingText(since, today) {
  if (!since) {
    return null;
  }
  const days = daysBetween(indiaDay.format(new Date(since)), today);
  if (days < 1) {
    return { full: "Waiting since today", short: "Today" };
  }
  const short = plural(days, "day");
  return { full: `Waiting ${short}`, short };
}

/** A text that is short as it is, where a short and a whole one are asked for. */
export const wholeText = (text) => ({ full: text, short: text });

/** "In 2 days" on a card under "Leaving in the next 30 days", and "Leaves in 2 days" in full. */
export function leavesInText(date, today) {
  const days = daysBetween(today, date);
  if (days <= 0) {
    return { full: "Leaves today", short: "Today" };
  }
  return days === 1
    ? { full: "Leaves tomorrow", short: "Tomorrow" }
    : { full: `Leaves in ${days} days`, short: `In ${days} days` };
}

const asUtcDay = (day) => new Date(`${day}T00:00:00Z`);

export const shortDay = (day) => (day ? dayAndMonth.format(asUtcDay(day)) : "");
export const shortWeekday = (day) => (day ? weekday.format(asUtcDay(day)) : "");
export const shortMonth = (month) => monthName.format(asUtcDay(`${month}-01`));
export const longMonth = (month) => monthAndYear.format(asUtcDay(`${month}-01`));

/**
 * How a total moved: its size and direction, and "Up 3 on the 30 days before" in full. The server
 * compares the last 30 days with the 30 before.
 */
export function changeRemark(trend) {
  if (!trend) {
    return null;
  }
  if (trend.direction === "flat" || trend.delta === 0) {
    return { full: "Same as the 30 days before", short: "No change" };
  }
  const { direction } = trend;
  const short = formatCount(trend.delta);
  return {
    direction,
    full: `${direction === "up" ? "Up" : "Down"} ${short} on the 30 days before`,
    short,
  };
}
