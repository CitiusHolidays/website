import type { SacredSite } from "@/data/sacredBharat/sites";
import { getSite } from "@/lib/sacredBharat/catalogue";
import { distanceKm } from "@/lib/sacredBharat/distance";
import type { PassportNotice } from "./passportStore";

const COUNTS = [
  "No",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
export const MONTH_NAMES: readonly string[] = MONTHS;

const NUMBERS = new Intl.NumberFormat("en-IN");
export const number = (value: number) => NUMBERS.format(value);
export const inWords = (count: number) => COUNTS[count] ?? number(count);
export const counted = (count: number, one: string, many = `${one}s`) =>
  `${number(count)} ${count === 1 ? one : many}`;
export const countedInWords = (count: number, one: string, many = `${one}s`) =>
  `${inWords(count)} ${count === 1 ? one : many}`;

/** "2024", "May 2024" or "17 May 2024", whichever was given. */
export function visitDate(date: string) {
  const [year, month, day] = date.split("-");
  return [day && Number(day), month && MONTHS[Number(month) - 1], year].filter(Boolean).join(" ");
}

export const whereIs = ({ place, state }: SacredSite) => `${place}, ${state}`;

export function howFar(from: SacredSite, to: SacredSite) {
  const km = distanceKm(from, to);
  return km < 2
    ? `Next door to ${from.name}.`
    : `About ${number(Math.round(km))} km from ${from.name} in a straight line.`;
}

/** The longest destination an enquiry takes. */
const DESTINATION_LENGTH = 240;

/** Every stop by name, or as many as fit and how many are left. */
export function destinationOf(sites: readonly SacredSite[]) {
  let text = "";
  for (const [index, { name }] of sites.entries()) {
    const next = text ? `${text}, ${name}` : name;
    const left = sites.length - index;
    const ending = ` and ${left} more`;
    if (next.length + (left > 1 ? ending.length : 0) > DESTINATION_LENGTH) {
      return `${text}${ending}`;
    }
    text = next;
  }
  return text;
}

const codeOf = (cause: unknown) => {
  const text = String(cause);
  return ["UNAUTHORIZED", "INVALID_VISIT_DATE", "DRAFT_TOO_LARGE"].find((code) =>
    text.includes(code)
  );
};

function newerDateText({ templeId, visitedOn }: PassportNotice) {
  const name = (templeId && getSite(templeId)?.name) || "This place";
  return visitedOn
    ? `${name} keeps the date ${visitDate(visitedOn)}. It was chosen later on another device.`
    : `${name} stays without a date. That was chosen later on another device.`;
}

export function noticeText(notice: PassportNotice) {
  const { cause, count = 1, kind } = notice;
  if (kind === "merged") {
    return "Your passport is saved to your account.";
  }
  if (kind === "merge-failed") {
    return "We could not save this device’s passport to your account. It is still safe here.";
  }
  if (kind === "not-kept") {
    return "This browser is not keeping your passport, so it will be gone when you close this page. Private browsing or full storage can cause this.";
  }
  if (kind === "waiting") {
    return "Your last change is not saved yet. It is kept on this device and sent when the connection is back.";
  }
  if (kind === "waiting-here") {
    return "Your last change is not saved yet. Keep this page open, it is sent when the connection is back.";
  }
  if (kind === "account-unreachable") {
    return "We cannot open your account right now. What you mark is kept on this device and added to it later.";
  }
  if (kind === "newer-date") {
    return newerDateText(notice);
  }
  if (kind === "clear-unknown") {
    return "We do not know yet whether “Start again” went through. This page tells you when the connection is back.";
  }
  if (kind === "session-unknown") {
    return "We cannot check right now whether you are signed in. What you mark is kept on this device.";
  }
  const code = codeOf(cause);
  if (kind === "clear-failed") {
    return code === "UNAUTHORIZED"
      ? "You are signed out, so “Start again” did not go through. Sign in again and repeat it."
      : "“Start again” did not go through. Check your connection, then press it again.";
  }
  if (count > 1) {
    return code === "UNAUTHORIZED"
      ? "You are signed out, so some of your changes were not saved. Sign in again and repeat them."
      : "Some of your changes were not saved, so we took them back. Please try again.";
  }
  if (code === "UNAUTHORIZED") {
    return "You are signed out, so your last change was not saved. Sign in again and repeat it.";
  }
  if (code === "INVALID_VISIT_DATE") {
    return "That date was not saved. Give a real day, month or year that has passed.";
  }
  return "Your last change was not saved, so we took it back. Please try again.";
}
