import type { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { PORTAL_PERMISSIONS as P } from "./constants";

export type DueSoonAnswer = FunctionReturnType<typeof api.crm.navShortcuts.dueSoon>;
export type DueSoonRow = DueSoonAnswer["rows"][number];

const CRORE = 10_000_000;
const LAKH = 100_000;
const DAY_MS = 86_400_000;
const DAYS_NAMED_BY_WEEKDAY = 6;

/** The permissions `dueSoon` checks. The server decides; this only avoids a request that is empty. */
const DUE_SOON_PERMISSIONS: readonly string[] = [
  P.VIEW_JOB_CARDS,
  P.MANAGE_QUERIES,
  P.VIEW_CONTRACTING,
  P.VIEW_FINANCE,
];

export function mayHaveDueSoon(access: { permissions?: readonly string[] }) {
  return DUE_SOON_PERMISSIONS.some((permission) => access.permissions?.includes(permission));
}

const dayText = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
  return (day: string) => format.format(new Date(day));
};
const weekday = dayText({ weekday: "short" });
const dayAndMonth = dayText({ day: "numeric", month: "short" });
const dayMonthYear = dayText({ day: "numeric", month: "short", year: "numeric" });

/** "Today", "Thu", "5 Jan", and the year once it is most of a year away. */
export function dueDay(day: string, today: string) {
  const days = Math.round((Date.parse(day) - Date.parse(today)) / DAY_MS);
  if (days === 0) {
    return "Today";
  }
  if (days === 1) {
    return "Tomorrow";
  }
  if (days > 1 && days <= DAYS_NAMED_BY_WEEKDAY) {
    return weekday(day);
  }
  return Math.abs(days) < 300 ? dayAndMonth(day) : dayMonthYear(day);
}

const twoPlaces = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const wholeRupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export const fullInr = (amount: number) => `INR ${wholeRupees.format(amount)}`;

/** "INR 35.62 L". Rounds first, so 99,99,999 reads "1 Cr" and never "100 L". */
export function shortInr(amount: number) {
  const rupees = Math.round(amount);
  const lakh = Math.round((rupees / LAKH) * 100) / 100;
  if (lakh >= CRORE / LAKH) {
    return `INR ${twoPlaces.format(rupees / CRORE)} Cr`;
  }
  return rupees >= LAKH ? `INR ${twoPlaces.format(lakh)} L` : fullInr(rupees);
}
