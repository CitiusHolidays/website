import type { api } from "@convex/_generated/api";
import { looksWrong } from "@convex/crm/lib/passportDates";
import { indiaCalendarDate } from "@convex/crm/referenceTimePolicy";
import type { FunctionReturnType } from "convex/server";
import { formatDisplayDateInputDigits } from "@/lib/formatDate";
import { errorAsSent, errorWords } from "@/lib/portal/errorWords";
import { type PassportCheckRow, shownPassportCheck } from "@/lib/portal/passportCheck";
import { getPassportExpiryInfo } from "@/lib/portal/passportExpiry";
import { isRuntimeNumber, isRuntimeObject } from "@/lib/runtimeValues";

/**
 * The words and rules of the passport check, apart from its window. The details themselves are only
 * ever passed in and handed back: nothing here keeps, logs or caches one.
 */

export type PassportCheck = FunctionReturnType<typeof api.crm.passportCheck.openPassportCheck>;
export type PassportFieldName = keyof PassportCheck["fields"];
/** What is typed: every field, with "" for one that is empty. */
export interface PassportDraft {
  dateOfBirth: string;
  expiryDate: string;
  issueDate: string;
  nationality: string;
  number: string;
  placeOfBirth: string;
  placeOfIssue: string;
  sex: string;
}

interface PassportField {
  kind: "date" | "sex" | "text";
  label: string;
  name: PassportFieldName;
  /** Must be there before a passport is verified; a correction may leave it out. */
  required: boolean;
}

/** In the order a passport prints them. */
export const PASSPORT_FIELDS: readonly PassportField[] = [
  { kind: "text", label: "Passport number", name: "number", required: true },
  { kind: "text", label: "Nationality", name: "nationality", required: true },
  { kind: "date", label: "Date of birth", name: "dateOfBirth", required: true },
  { kind: "sex", label: "Sex", name: "sex", required: true },
  { kind: "text", label: "Place of birth", name: "placeOfBirth", required: false },
  { kind: "text", label: "Place of issue", name: "placeOfIssue", required: true },
  { kind: "date", label: "Issue date", name: "issueDate", required: true },
  { kind: "date", label: "Expiry date", name: "expiryDate", required: true },
];

export const SEX_OPTIONS = [
  { label: "Not set", value: "" },
  { label: "F (female)", value: "F" },
  { label: "M (male)", value: "M" },
  { label: "X (not stated)", value: "X" },
];

export const CORRECTION_REASONS = [
  { label: "The scan is not clear enough", value: "scan_unclear" },
  { label: "A page is missing", value: "page_missing" },
  { label: "The name does not match the traveller", value: "name_mismatch" },
  { label: "The scan is someone else's passport", value: "wrong_person" },
  { label: "Another traveller has the same number", value: "duplicate_number" },
  { label: "The passport has expired", value: "passport_expired" },
  { label: "Something else", value: "other" },
] as const satisfies readonly { label: string; value: NonNullable<PassportCheck["reason"]> }[];

export function correctionReasonLabel(reason: string | null) {
  return CORRECTION_REASONS.find(({ value }) => value === reason)?.label ?? "";
}

/** Printed once and read once, so nothing but a person can tell that one is wrong. */
const ALWAYS_COMPARE = new Set<PassportFieldName>(["placeOfBirth", "placeOfIssue"]);

/** By the kind of doubt, or by the whole code where a field has its own reason for it. */
const WARNING_WORDS = new Map([
  [
    "century",
    "The year of birth could be in the 1900s or the 2000s. Check the full year on the scan.",
  ],
  // Printed once, so nothing is shown twice: it lies after today, or outside birth and expiry.
  [
    "issueDate_mismatch",
    "The date read from the passport does not fit the other dates. Type what is on the scan.",
  ],
  ["mismatch", "The passport shows this twice and the two differ. Type what is on the scan."],
  ["unconfirmed", "This could be read in one place only. Compare it with the scan."],
]);

/** What was found out about each field when the scan was read, in plain words. */
export function fieldWarnings(name: PassportFieldName, warnings: readonly string[]) {
  const prefix = `${name}_`;
  return warnings.flatMap((warning) => {
    const words =
      warning.startsWith(prefix) &&
      (WARNING_WORDS.get(warning) ?? WARNING_WORDS.get(warning.slice(prefix.length)));
    return words ? [words] : [];
  });
}

export function hasSeveralPassports(warnings: readonly string[]) {
  return warnings.includes("several_passports");
}

/** A day with a year that a passport can print. "0197-08-12" is what is left of a year typed short. */
const ISO_DAY = /^([12]\d{3})-(\d{2})-(\d{2})$/;
const NOT_DIGITS = /\D/g;
const FULL_DATE_DIGITS = 8;

/** "12 August 1974": with the month as a word, a day is never taken for a month. */
function dateInWords(value: string) {
  const [, year, month, day] = ISO_DAY.exec(value) ?? [];
  if (!day) {
    return "";
  }
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return "";
  }
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  });
}

/** A field's value as text, for someone who may only look. */
export function fieldText({ kind, name }: PassportField, draft: PassportDraft) {
  const value = draft[name];
  return (kind === "date" && dateInWords(value)) || value || "Not recorded";
}

const TYPE_FULL_DATE = "Type it as DD/MM/YYYY, with all four digits of the year.";

function dateLine(value: string) {
  if (!value) {
    return "";
  }
  const words = dateInWords(value);
  return words ? `${words}.` : `“${value}” is not a full date. ${TYPE_FULL_DATE}`;
}

/**
 * What a date field hands over, given what was typed in it. The field completes a short year by itself,
 * "05" to 2005, also for a birth in 1905. What was typed is kept instead, so that nobody decides on a
 * year they have not seen.
 */
export function dateAsTyped(typed: string, value: string) {
  const { length } = typed.replace(NOT_DIGITS, "");
  return value && length > 0 && length < FULL_DATE_DIGITS
    ? formatDisplayDateInputDigits(typed)
    : value;
}

export function isExpired(expiryDate: string, today = new Date()) {
  return getPassportExpiryInfo({ expiryDate, today, travelDate: "" }).level === "expired";
}

const VERIFY_ANYWAY = "It can still be marked verified when the details match the scan.";
/** Under the expiry date: that it cannot be right, or that the passport has ended. */
export function expiryLine({ expiryDate, issueDate }: PassportDraft, isOpen = false) {
  if (looksWrong({ expiryDate, issueDate }, indiaCalendarDate(Date.now()))) {
    return `This date looks wrong.${isOpen ? " Look at the passport and correct it." : ""}`;
  }
  return isExpired(expiryDate)
    ? `This passport has expired.${isOpen ? ` ${VERIFY_ANYWAY}` : ""}`
    : "";
}

/** Everything a field has to say under it: the date in words, what to compare and what was typed before. */
export function fieldLines(
  { kind, name }: PassportField,
  {
    draft,
    earlier,
    warnings,
  }: { draft: PassportDraft; earlier?: Partial<PassportDraft>; warnings: readonly string[] }
) {
  const value = draft[name];
  const typedBefore = earlier?.[name];
  return [
    kind === "date" ? dateLine(value) : "",
    ...fieldWarnings(name, warnings),
    ALWAYS_COMPARE.has(name)
      ? "Always compare this with the scan: nothing else on the passport confirms it."
      : "",
    name === "expiryDate" ? expiryLine(draft, true) : "",
    typedBefore === undefined || typedBefore === value
      ? ""
      : `Before it changed, you had ${typedBefore ? `“${dateInWords(typedBefore) || typedBefore}”` : "left this empty"}.`,
  ].filter(Boolean);
}

/** The fields to look at first: read with a doubt, or needed and not there. */
export function fieldsToLookAt(draft: PassportDraft, warnings: readonly string[]) {
  return PASSPORT_FIELDS.filter(
    ({ name, required }) =>
      fieldWarnings(name, warnings).length > 0 || (required && !draft[name].trim())
  );
}

export function draftOf(fields: PassportCheck["fields"]) {
  return {
    dateOfBirth: fields.dateOfBirth ?? "",
    expiryDate: fields.expiryDate ?? "",
    issueDate: fields.issueDate ?? "",
    nationality: fields.nationality ?? "",
    number: fields.number ?? "",
    placeOfBirth: fields.placeOfBirth ?? "",
    placeOfIssue: fields.placeOfIssue ?? "",
    sex: fields.sex ?? "",
  } satisfies PassportDraft;
}

/** What was read, in the fields nobody has filled in. */
export function withBlanksFilled(draft: PassportDraft, read: PassportCheck["fields"]) {
  const filled = draftOf(read);
  for (const { name } of PASSPORT_FIELDS) {
    filled[name] = draft[name] || filled[name];
  }
  return filled;
}

/** The doubts about what was read, for the fields that still hold it. */
export function doubtsAbout(
  draft: PassportDraft,
  read: Pick<PassportCheck, "fields" | "warnings">
) {
  const filled = draftOf(read.fields);
  return read.warnings.filter((warning) => {
    const field = PASSPORT_FIELDS.find(({ name }) => warning.startsWith(`${name}_`));
    return !field || (filled[field.name] !== "" && filled[field.name] === draft[field.name]);
  });
}

/** The whole set as it is sent. One that is empty is left out, which clears it. */
export function fieldsOf(draft: PassportDraft): PassportCheck["fields"] {
  const fields: PassportCheck["fields"] = {};
  for (const { name } of PASSPORT_FIELDS) {
    const value = draft[name].trim();
    if (value) {
      fields[name] = value;
    }
  }
  return fields;
}

/** By the day in India, as the server decides it. */
function futureDateProblem(value: string, today = indiaCalendarDate(Date.now())) {
  return value > today ? `${dateInWords(value)} is in the future. Check the year.` : "";
}

/**
 * Why each date cannot be sent, by field. One that was saved as other text may stay as it is in a
 * correction, where the scan may not show what it should be.
 */
export function dateProblems(draft: PassportDraft, opened: PassportDraft, verifying: boolean) {
  const problems: Partial<Record<PassportFieldName, string>> = {};
  for (const { kind, name } of PASSPORT_FIELDS) {
    const value = draft[name];
    if (kind !== "date" || !value) {
      continue;
    }
    if (dateInWords(value)) {
      // Nobody was born tomorrow and no passport was issued then.
      problems[name] = name === "expiryDate" ? "" : futureDateProblem(value);
    } else if (verifying || value !== opened[name]) {
      problems[name] = TYPE_FULL_DATE;
    }
  }
  return problems;
}

/** What the person changed since the details were opened. */
export function typedChanges(draft: PassportDraft, opened: PassportDraft) {
  const changes: Partial<PassportDraft> = {};
  for (const { name } of PASSPORT_FIELDS) {
    if (draft[name] !== opened[name]) {
      changes[name] = draft[name];
    }
  }
  return changes;
}

export interface CheckTraveller extends PassportCheckRow {
  fullName: string;
  id: string;
}

/**
 * Who is still waiting for a check, in the order the list had when the first one was opened. A decided
 * traveller can drop out of a filtered list, so the place in it is kept here and not read from it.
 */
export function waitingForCheck<Row extends CheckTraveller>(
  rows: readonly Row[],
  order: readonly string[],
  seen: ReadonlySet<string>
) {
  const place = new Map(order.map((id, index) => [id, index]));
  return rows
    .filter((row) => !seen.has(row.id) && shownPassportCheck(row) === "pending")
    .sort(
      (left, right) => (place.get(left.id) ?? order.length) - (place.get(right.id) ?? order.length)
    );
}

/** The list from the row after this one, and then from its start. */
export function orderAfter(ids: readonly string[], id: string) {
  const at = ids.indexOf(id);
  return [...ids.slice(at + 1), ...ids.slice(0, Math.max(at, 0))];
}

const OPEN_REFUSED = "You do not have access to this passport. Ask Operations or an Admin.";
const OPEN_FAILED = "This passport could not be opened. Check your connection and try again.";

function secondsToWait<Cause>(cause: Cause) {
  const data = isRuntimeObject(cause) && "data" in cause ? cause.data : undefined;
  if (!(isRuntimeObject(data) && "code" in data && data.code === "PORTAL_FILE_RATE_LIMITED")) {
    return null;
  }
  const wait = "retryAfterSeconds" in data ? data.retryAfterSeconds : undefined;
  return isRuntimeNumber(wait) && wait > 0 ? Math.ceil(wait) : 1;
}

/** Why the details did not open. */
export function openProblem<Cause>(cause: Cause) {
  const wait = secondsToWait(cause);
  if (wait !== null) {
    return `You have opened many passports in the last minute. Wait ${wait} ${wait === 1 ? "second" : "seconds"}, then try again.`;
  }
  return errorAsSent(cause)?.trim() === "FORBIDDEN"
    ? OPEN_REFUSED
    : (errorWords(cause) ?? OPEN_FAILED);
}

/** In the server's answer when the details or the traveller's name changed after they were opened. */
const CHANGED_WHILE_OPEN = " changed while you were checking ";

export function changedWhileOpen(message: string) {
  return message.includes(CHANGED_WHILE_OPEN);
}

/** The id of a field's input, for its label and for the list of problems. */
export const passportFieldId = (formId: string, name: string) => `${formId}-${name}`;
