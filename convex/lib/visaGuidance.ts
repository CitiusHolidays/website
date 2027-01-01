import { ConvexError, type Infer, v } from "convex/values";
import { indiaCalendarDate, isCalendarDate } from "../crm/referenceTimePolicy";

/**
 * What a traveller needs for the visa, on a destination page. Staff write every word of it; the code
 * adds only who stands behind it and who decides. Travellers read it with the day it was last
 * checked, so without that day it is never published.
 */

const writtenFields = {
  /** The day staff last checked it with the embassy, YYYY-MM-DD, or "" while nobody has. */
  checkedOn: v.string(),
  documents: v.array(v.string()),
  /** The passport it is for, as in "An Indian passport". */
  forTravellersWith: v.string(),
  howLong: v.string(),
  whereToApply: v.string(),
};

export const visaWrittenValidator = v.object(writtenFields);
/** `checkedBy` is the person who put in the day. Only staff ever read it. */
export const visaStoredValidator = v.object({
  ...writtenFields,
  checkedBy: v.optional(v.string()),
});
export const visaForTravellersValidator = v.object({
  ...writtenFields,
  /** Always shown under the text. */
  notice: v.string(),
  writtenBy: v.string(),
});

export type VisaWritten = Infer<typeof visaWrittenValidator>;
type VisaStored = Infer<typeof visaStoredValidator>;
export type VisaForTravellers = Infer<typeof visaForTravellersValidator>;
type VisaField = keyof VisaWritten;

export const VISA_DESK = "Citius visa desk";
export const VISA_NOTICE = "The embassy decides who gets a visa, and its rules can change.";
/** From the day after this many days, staff are asked to check it again. */
export const VISA_CHECK_DAYS = 90;
export const VISA_LIMITS = { document: 200, documents: 30, line: 120, whereToApply: 600 } as const;

const DAY_MS = 86_400_000;
const WHITESPACE = /\s+/g;
const HTTPS_LINK = /https:\/\/[^\s<>"]+/gi;
/** What follows a link in a sentence and is not part of it. */
const AFTER_LINK = /[.,;:!?)\]'’”]+$/;
const OTHER_LINK = /(?<![a-z\d+.-])(?!https:)[a-z][a-z\d+.-]*:\/\/|(?<![\w/.-])www\./i;

const oneLine = (raw: string) => raw.replace(WHITESPACE, " ").trim();

function opens(address: string) {
  try {
    const { hostname, password, protocol, username } = new URL(address);
    return protocol === "https:" && hostname.includes(".") && !(username || password);
  } catch {
    return false;
  }
}

/** The text in pieces, each https address in it as a link. */
export function linkPieces(text: string) {
  const pieces: { at: number; href: string | null; text: string }[] = [];
  let at = 0;
  const add = (end: number, href: string | null) => {
    if (end > at) {
      pieces.push({ at, href, text: text.slice(at, end) });
      at = end;
    }
  };
  for (const match of text.matchAll(HTTPS_LINK)) {
    const address = match[0].replace(AFTER_LINK, "");
    if (opens(address)) {
      add(match.index, null);
      add(match.index + address.length, address);
    }
  }
  add(text.length, null);
  return pieces;
}

function linkProblem(text: string) {
  if (OTHER_LINK.test(text)) {
    return "Write a link in full, starting with https://";
  }
  return [...text.matchAll(HTTPS_LINK)].every(([address]) => opens(address.replace(AFTER_LINK, "")))
    ? null
    : "This link cannot be opened. Copy it again from the browser";
}

const trimmed = (visa: VisaWritten): VisaWritten => ({
  checkedOn: visa.checkedOn.trim(),
  documents: visa.documents.map(oneLine).filter(Boolean),
  forTravellersWith: oneLine(visa.forTravellersWith),
  howLong: oneLine(visa.howLong),
  whereToApply: oneLine(visa.whereToApply),
});

const hasWords = ({ documents, forTravellersWith, howLong, whereToApply }: VisaWritten) =>
  documents.length > 0 || Boolean(forTravellersWith || howLong || whereToApply);

/** What cannot be saved, at the field that needs it. */
export function visaProblems(written: VisaWritten): { field: VisaField; message: string }[] {
  const visa = trimmed(written);
  const problems: { field: VisaField; message: string }[] = [];
  const check = (field: VisaField, text: string, limit: number) => {
    const message = text.length > limit ? `Keep this under ${limit} characters` : linkProblem(text);
    if (message && !problems.some((problem) => problem.field === field)) {
      problems.push({ field, message });
    }
  };
  check("forTravellersWith", visa.forTravellersWith, VISA_LIMITS.line);
  check("howLong", visa.howLong, VISA_LIMITS.line);
  for (const document of visa.documents) {
    check("documents", document, VISA_LIMITS.document);
  }
  if (visa.documents.length > VISA_LIMITS.documents) {
    problems.push({
      field: "documents",
      message: `Write up to ${VISA_LIMITS.documents} documents`,
    });
  }
  check("whereToApply", visa.whereToApply, VISA_LIMITS.whereToApply);
  if (visa.checkedOn && !isCalendarDate(visa.checkedOn)) {
    problems.push({ field: "checkedOn", message: "Enter a real date" });
  } else if (visa.checkedOn > indiaCalendarDate(Date.now())) {
    problems.push({ field: "checkedOn", message: "Enter today or an earlier day" });
  } else if (visa.checkedOn && !hasWords(visa)) {
    problems.push({
      field: "checkedOn",
      message: "Write what travellers need for the visa, or take the day out",
    });
  }
  return problems;
}

/** What a draft may still lack and travellers may not: whom it is for, and the day it was checked. */
export function visaPublishProblems(
  visa: VisaWritten | null | undefined
): { field: VisaField; message: string }[] {
  if (!(visa && hasWords(trimmed(visa)))) {
    return [];
  }
  const { checkedOn, forTravellersWith } = trimmed(visa);
  return [
    ...(forTravellersWith
      ? []
      : [
          {
            field: "forTravellersWith" as const,
            message: "Say which passport this is for before you publish. Others have other rules",
          },
        ]),
    ...(checkedOn
      ? []
      : [
          {
            field: "checkedOn" as const,
            message: "Put in the day it was last checked before you publish",
          },
        ]),
  ];
}

/** Whether two versions say the same, apart from the day they were checked. */
export const sameVisaWords = (one: VisaWritten, other: VisaWritten) => {
  const words = (visa: VisaWritten) => JSON.stringify({ ...trimmed(visa), checkedOn: "" });
  return words(one) === words(other);
};

/** Trims it, and drops it when nothing is written. */
export function cleanVisa(written: VisaWritten | null | undefined): VisaWritten | undefined {
  if (!written) {
    return;
  }
  const [problem] = visaProblems(written);
  if (problem) {
    throw new ConvexError(`Visa: ${problem.message}`);
  }
  const visa = trimmed(written);
  return hasWords(visa) ? visa : undefined;
}

/** The visa part as it is kept: whoever changes the day is the one who checked it. */
export function withChecker(
  visa: VisaWritten | undefined,
  before: VisaStored | undefined,
  name: string
): VisaStored | undefined {
  if (!visa?.checkedOn) {
    return visa;
  }
  const checkedBy = before?.checkedOn === visa.checkedOn ? before.checkedBy : undefined;
  return { ...visa, checkedBy: checkedBy ?? name };
}

/** What travellers read: nothing without the passport and the checked day, and never who checked it. */
export function visaForTravellers(visa: VisaStored | undefined): VisaForTravellers | undefined {
  if (!(visa?.checkedOn && visa.forTravellersWith)) {
    return;
  }
  const { checkedOn, documents, forTravellersWith, howLong, whereToApply } = visa;
  return {
    checkedOn,
    documents,
    forTravellersWith,
    howLong,
    notice: VISA_NOTICE,
    whereToApply,
    writtenBy: VISA_DESK,
  };
}

/** How many days ago it was checked, once that is long enough to check it again. Otherwise null. */
export function visaCheckAge(checkedOn: string, today: string) {
  const days = Math.round((Date.parse(today) - Date.parse(checkedOn)) / DAY_MS);
  return days > VISA_CHECK_DAYS ? days : null;
}

const LONG_DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
  year: "numeric",
});

/** "28 December 2026" */
export const visaDay = (checkedOn: string) =>
  isCalendarDate(checkedOn) ? LONG_DAY.format(new Date(`${checkedOn}T00:00:00Z`)) : "";

/** "Written by the Citius visa desk. Last checked 28 December 2026." */
export function visaSource(checkedOn: string) {
  const day = visaDay(checkedOn);
  return `Written by the ${VISA_DESK}.${day ? ` Last checked ${day}.` : ""}`;
}
