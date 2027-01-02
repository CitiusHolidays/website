import { importKeyOfPerson } from "@convex/crm/lib/importKeys";
import { canBePassportNumber, comparedPassportNumber } from "@convex/crm/lib/passportFields";
import {
  parseIsoCalendarDate,
  parseNamedCalendarDate,
  parseNumericDmyCalendarDate,
  parseNumericYmdCalendarDate,
} from "@convex/crm/referenceTimePolicy";
import { formatCount } from "../countMessage";
import { isRuntimeNumber, isRuntimeString, propertiesWhen } from "../runtimeValues";
import { birthDateAsWritten } from "./birthDate";
import {
  FLIGHT_EXPORT_HEADER as flightExportHeader,
  PASSENGER_EXPORT_HEADERS as passengerExportHeaders,
  PASSPORT_EXPORT_HEADERS as passportExportHeaders,
  ROOMING_EXPORT_HEADERS as roomingExportHeaders,
  TRAVELLER_MASTER_EXPORT_HEADERS as travellerMasterExportHeaders,
  VISA_EXPORT_HEADERS as visaExportHeaders,
} from "./passengerSpreadsheetHeaders";
import {
  formatRoomSummaryText as formatRoomSummary,
  summarizeRoomTypes as summarizeRooms,
} from "./roomSummary";
import {
  FLIGHT_FIELDS,
  PASSENGER_FIELDS,
  type SheetField,
  TEMPLATE_FIELDS,
  TRAVELLER_FIELDS,
} from "./sheetFields";
import {
  cellText,
  type DayOrder,
  dayOrderOf,
  headingKey,
  NO_HEADINGS,
  planTabs,
  type SheetChoices,
  type SheetReading,
  type SheetRules,
  type TabPlan,
  type UnreadCell,
  withDayFirst,
} from "./sheetReading";
import { NOT_CONFIRMED } from "./spreadsheetRoomTypes";
import { NOT_TRAVELLING } from "./spreadsheetTravelling";
import { normalizeTravellerGender } from "./travellerSummary";

export const FLIGHT_EXPORT_HEADER = flightExportHeader;
export const PASSENGER_EXPORT_HEADERS = passengerExportHeaders;
export const PASSPORT_EXPORT_HEADERS = passportExportHeaders;
export const ROOMING_EXPORT_HEADERS = roomingExportHeaders;
export const TRAVELLER_MASTER_EXPORT_HEADERS = travellerMasterExportHeaders;
export const VISA_EXPORT_HEADERS = visaExportHeaders;
export const formatRoomSummaryText = formatRoomSummary;
export const summarizeRoomTypes = summarizeRooms;

import {
  parseExcelDateCode,
  type WorkbookCellValue,
  type WorkbookRow,
  type WorkbookRows,
  workbookRowsFromFile,
} from "./workbookAdapter";

type HeaderMap = Map<string, number>;
type ImportKind = "passenger" | "traveller" | "rooming" | "passport" | "visa";

export interface SpreadsheetImportError {
  id: string;
  message: string;
  sourceRowNumber: number;
  sourceSheet: string;
}

export interface SpreadsheetSkippedRow {
  fullName: string;
  id: string;
  reason: string;
  sourceRowNumber: number;
  sourceSheet: string;
  status: string;
}

export interface PassengerTicketingImport {
  domesticPnr: string;
  domesticTicket: string;
  domesticVendor: string;
  internationalFare: string;
  internationalPnr: string;
  internationalVendor: string;
}

export interface ImportedPassportDetails {
  dateOfBirth: string;
  expiryDate: string;
  issueDate: string;
  number: string;
  placeOfIssue?: string;
}

export interface ImportedGuardian {
  contact?: string;
  name: string;
}

/** A field the sheet has no column for, or a blank cell in, is absent: import then keeps what is saved. */
export interface ImportedTravellerRow {
  ageYears?: number;
  biometricAppointmentDate?: string;
  contactNo: string;
  domesticTravelRequired?: boolean;
  /** Only from a traveller master. It is saved for a guest who has none. */
  email?: string;
  foodPreference?: string;
  fullName: string;
  gender: string;
  givenName: string;
  guardians?: ImportedGuardian[];
  hotelAllocation?: string;
  id: string;
  importKey: string;
  importKind: ImportKind;
  minorStatus?: "adult" | "minor";
  notTravelling?: boolean;
  parentalConsentReceived?: boolean;
  passport: ImportedPassportDetails;
  passportStatus?: string;
  paymentType?: string;
  roomType?: string;
  sourceDealerCode: string;
  sourceDealerName: string;
  sourceDescription: string;
  sourceGroup?: string;
  sourceRowNumber: number;
  sourceRsoName: string;
  sourceSheet: string;
  sourceSoName: string;
  specialRequests: string;
  surname: string;
  ticketing?: PassengerTicketingImport;
  travelBatchReference?: string;
  travelHub: string;
  visaNotes?: string;
  visaRequired?: boolean;
  visaStatus?: string;
}

export interface TravellerWorkbookParseResult {
  errors: SpreadsheetImportError[];
  rows: ImportedTravellerRow[];
  skipped: SpreadsheetSkippedRow[];
}

export interface ImportedFlightSegment {
  airline: string;
  arriveTime: string;
  dateLabel: string;
  departTime: string;
  destination: string;
  duration: string;
  flightNumber: string;
  id: string;
  importKey: string;
  origin: string;
  segmentIndex: number;
  sourceGroupIndex: number;
  sourceRowNumber: number;
  sourceSheet: string;
  transit: string;
}

export interface ImportedFlightGroup {
  groupIndex: number;
  id: string;
  name: string;
  segments: ImportedFlightSegment[];
  sourceSheet: string;
  travelBatchReference?: string;
}

type MutableImportedFlightGroup = ImportedFlightGroup & {
  headerStart: number;
  /** Flight rows read so far. A repeated one counts, so that the rows after it keep their keys. */
  rowCount: number;
};

export interface FlightWorkbookParseResult {
  errors: SpreadsheetImportError[];
  groups: ImportedFlightGroup[];
  /** Rows that name a flight their group has already. Such a flight is taken once, from its first row. */
  repeated: SpreadsheetImportError[];
}

/** A result with what was found in the workbook, for the window to show. */
type WithReading<Result> = Result & { reading: SheetReading };
/** The same, which can be read again from the same file with what staff chose. */
export type SheetFileResult<Result> = WithReading<Result> & {
  reread: (choices: SheetChoices) => WithReading<Result>;
};

interface TemplateRowBaseInput {
  headers: HeaderMap;
  importKind: Exclude<ImportKind, "passenger">;
  row: WorkbookRow;
  sheetName: string;
  sourceRowNumber: number;
}

interface TemplateWorkbookOptions {
  fields?: readonly SheetField[];
  importKind: Exclude<ImportKind, "passenger">;
  /** The field this kind of sheet is for, beside the names. */
  mainField?: string;
  preferredSheetNames: string[];
  /** Whether all tabs with the CRM's own headings are read, because they are parts of one list. */
  readsAllTabs?: boolean;
  requiredHeaders: string[];
}

interface ImportKeyInput {
  contactNo: string;
  dateOfBirth: string;
  fullName: string;
}

interface TemplateImportKeyInput extends ImportKeyInput {
  passportNumber: string;
}

const PASSENGER_REQUIRED_HEADERS = ["Name As per Govt. ID Proof", "WILLING TO GO"];
const TICKETING_TEMPLATE_REQUIRED_HEADERS = [
  "SURNAME",
  "Name As per Govt. ID Proof",
  "Passport no ",
];
const VISA_NOT_NEEDED_RE = /not(required|needed)|novisa|noneed/;
const VISA_ON_ARRIVAL_RE = /onarrival|^voa$/;
const VISA_DOCS_PENDING_RE = /doc(ument)?s?pending/;
const VISA_DOCS_VERIFIED_RE = /doc(ument)?s?verified/;
const MINUTE_MS = 60_000;
/** Day 0 of an Excel sheet, which a cell with only a time in it falls on. */
const EXCEL_DAY_ZERO = Date.UTC(1899, 11, 30);

function clean(value: WorkbookCellValue): string {
  if (value instanceof Date) {
    return formatDateObject(value);
  }
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

const headerKey = headingKey;

function normalizedKey(value: WorkbookCellValue): string {
  return clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function rowToHeaderMap(row: WorkbookRow): HeaderMap {
  const map = new Map();
  row.forEach((cell, index) => {
    const key = headerKey(cell);
    if (key && !map.has(key)) {
      map.set(key, index);
    }
  });
  return map;
}

function getByHeader(
  row: WorkbookRow,
  headers: HeaderMap,
  names: readonly string[] = []
): WorkbookCellValue {
  for (const name of names) {
    const index = headers.get(headerKey(name));
    if (index !== undefined) {
      return row[index];
    }
  }
  return "";
}

async function readFile<Result>(
  file: File,
  read: (workbook: WorkbookRows, choices?: SheetChoices) => WithReading<Result>
): Promise<SheetFileResult<Result>> {
  const workbook = await workbookRowsFromFile(file);
  return { ...read(workbook), reread: (choices) => read(workbook, choices) };
}

export const parsePassengerWorkbookFile = (file: File) => readFile(file, readPassengerWorkbook);
export const parseFlightWorkbookFile = (file: File) => readFile(file, readFlightWorkbook);
export const parseTravellerMasterWorkbookFile = (file: File) =>
  readFile(file, readTemplateWorkbook(TRAVELLER_MASTER));
export const parseRoomingWorkbookFile = (file: File) =>
  readFile(file, readTemplateWorkbook(ROOMING));
export const parsePassportWorkbookFile = (file: File) =>
  readFile(file, readTemplateWorkbook(PASSPORT));
export const parseVisaWorkbookFile = (file: File) => readFile(file, readTemplateWorkbook(VISA));

function formatDateObject(value: Date): string {
  return [
    String(value.getUTCFullYear()).padStart(4, "0"),
    String(value.getUTCMonth() + 1).padStart(2, "0"),
    String(value.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

/** "Not veg" and "No non-veg": what the guest does eat is a guess. */
const NEGATED_MEAL_RE = /^(no|not|never|without)\b/i;
/** The short spellings of a meal. Longer ones have "nonveg", "jain", "vegan" or "veg" in them. */
const MEAL_SPELLINGS = new Map([
  ["nv", "Non-Veg"],
  ["nveg", "Non-Veg"],
  ["nonv", "Non-Veg"],
  ["v", "Veg"],
]);

/**
 * The meal a cell means. A blank one is Veg, as it is for a new guest. A word nobody knows is empty,
 * never Veg: a guest who eats meat would get the wrong food without anybody hearing of it.
 */
export function normalizeFoodPreference(value: WorkbookCellValue): string {
  const key = headerKey(value);
  if (!key) {
    return "Veg";
  }
  const spelled = MEAL_SPELLINGS.get(key);
  if (spelled) {
    return spelled;
  }
  if (NEGATED_MEAL_RE.test(clean(value))) {
    return "";
  }
  if (key.includes("nonveg")) {
    return "Non-Veg";
  }
  if (key.includes("jain")) {
    return "Jain";
  }
  if (key.includes("vegan")) {
    return "Vegan";
  }
  return key.includes("veg") ? "Veg" : "";
}

export function normalizeRoomType(value: WorkbookCellValue, fallback = "Twin"): string {
  const key = headerKey(value);
  if (!key || key.endsWith(headerKey(NOT_CONFIRMED))) {
    return fallback;
  }
  if (key.includes("single") || key === "sgl") {
    return "Single";
  }
  if (key.includes("double") || key === "dbl") {
    return "Double";
  }
  if (key.includes("triple") || key === "tpl") {
    return "Triple";
  }
  if (key.includes("child")) {
    return "Child with Bed";
  }
  if (key.includes("family")) {
    return "Family Room";
  }
  if (key.includes("twin") || key === "twn") {
    return "Twin";
  }
  return fallback;
}

export function normalizePaymentType(value: WorkbookCellValue, fallback = "Company Paid"): string {
  const key = headerKey(value);
  if (!key) {
    return fallback;
  }
  if (key.includes("upgrade")) {
    return "Upgraded Self Paid";
  }
  if (key.includes("self")) {
    return "Self Paid";
  }
  if (key.includes("company")) {
    return "Company Paid";
  }
  return fallback;
}

/**
 * Whole cells that mean a visa status in other words than the CRM's, as the owner said on 31 December
 * 2026: a valid visa is done, and with a self visa the traveller arranges it. The CRM has no status for
 * the latter; Not Required is the nearest, because Citius has nothing to do.
 */
const VISA_WORDS = new Map([
  ["done", "Approved"],
  ["issued", "Approved"],
  ["selfvisa", "Not Required"],
  ["validvisa", "Approved"],
  ["visaissued", "Approved"],
]);

export function normalizeVisaStatus(value: WorkbookCellValue): string {
  const key = headerKey(value);
  if (!key) {
    return "";
  }
  const word = VISA_WORDS.get(key);
  if (word) {
    return word;
  }
  if (VISA_NOT_NEEDED_RE.test(key)) {
    return "Not Required";
  }
  if (VISA_ON_ARRIVAL_RE.test(key)) {
    return "Visa on Arrival";
  }
  if (key.includes("checklist")) {
    return "Checklist Shared";
  }
  if (VISA_DOCS_PENDING_RE.test(key)) {
    return "Documents Pending";
  }
  if (VISA_DOCS_VERIFIED_RE.test(key)) {
    return "Documents Verified";
  }
  if (key.includes("appointment")) {
    return "Appointment Scheduled";
  }
  if (key.includes("submitted")) {
    return "Submitted";
  }
  if (key.includes("awaiting")) {
    return "Awaiting";
  }
  if (key.includes("approved")) {
    return "Approved";
  }
  if (key.includes("rejected")) {
    return "Rejected";
  }
  if (key.includes("reapplied") || key.includes("reapply")) {
    return "Re-applied";
  }
  if (key.includes("notstarted") || key.includes("pending")) {
    return "Not Started";
  }
  return "";
}

const FIRST_DATE_YEAR = 1910;
const LAST_DATE_YEAR = 2100;

export function normalizeImportedDate(value: WorkbookCellValue): string {
  if (value instanceof Date) {
    return formatDateObject(value);
  }
  if (isRuntimeNumber(value)) {
    const parsed = parseExcelDateCode(value);
    // 1985 is a year and 250388 a day typed without its strokes. As day counts they would be a day in
    // 1905 and one in 2585.
    if (parsed && parsed.y >= FIRST_DATE_YEAR && parsed.y <= LAST_DATE_YEAR) {
      return [
        String(parsed.y).padStart(4, "0"),
        String(parsed.m).padStart(2, "0"),
        String(parsed.d).padStart(2, "0"),
      ].join("-");
    }
  }
  const text = String(value ?? "").trim();
  if (!text) {
    return "";
  }

  // Read every supported shape strictly without a local-time guess or `new Date` rollover:
  // padded/unpadded ISO or numeric YMD, numeric DMY (a two-digit year is 20xx), then named
  // months. Impossible calendar days, bad year lengths, repeated or mixed whitespace delimiters and
  // malformed suffixes stay as raw text so server validation rejects them instead of turning them
  // into a valid-looking date.
  const isoDate = parseIsoCalendarDate(text);
  if (isoDate.matched) {
    return isoDate.date ?? text;
  }

  const numericYmd = parseNumericYmdCalendarDate(text);
  if (numericYmd.matched) {
    return numericYmd.date ?? text;
  }

  const numericDmy = parseNumericDmyCalendarDate(text);
  if (numericDmy.matched) {
    return numericDmy.date ?? text;
  }

  const namedDate = parseNamedCalendarDate(text);
  if (namedDate.matched) {
    return namedDate.date ?? text;
  }

  return text;
}

/** A birth date, which is never in the future. Every other date keeps the reading above. */
const normalizeImportedBirthDate = (value: WorkbookCellValue) =>
  value instanceof Date
    ? normalizeImportedDate(value)
    : birthDateAsWritten(String(value ?? ""), normalizeImportedDate(value));

const clockText = (hours: number, minutes: number) =>
  `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;

/** The workbook reader gives a time cell in UTC, so it is read in UTC, too. */
function formatTime(value: WorkbookCellValue): string {
  if (value instanceof Date) {
    return clockText(value.getUTCHours(), value.getUTCMinutes());
  }
  if (isRuntimeNumber(value)) {
    const parsed = parseExcelDateCode(value);
    if (parsed) {
      return clockText(parsed.H, parsed.M);
    }
  }
  return clean(value);
}

/** A flying or waiting time in a time cell: the hours since day 0, which can be more than 24. */
function formatDuration(value: WorkbookCellValue): string {
  if (value instanceof Date) {
    const minutes = Math.floor((value.getTime() - EXCEL_DAY_ZERO) / MINUTE_MS);
    return clockText(Math.floor(minutes / 60), minutes % 60);
  }
  return clean(value);
}

function passengerImportKey({ contactNo, dateOfBirth, fullName }: ImportKeyInput): string {
  return importKeyOfPerson({
    contactNo: clean(contactNo),
    dateOfBirth: normalizeImportedBirthDate(dateOfBirth),
    fullName: clean(fullName),
  });
}

function hasPassengerHeaders(row: WorkbookRow): boolean {
  return hasOldPassengerHeaders(row) || hasTicketingTemplateHeaders(row);
}

function hasOldPassengerHeaders(row: WorkbookRow): boolean {
  const headers = row.map(headerKey);
  return PASSENGER_REQUIRED_HEADERS.every((header) => headers.includes(headerKey(header)));
}

function hasTicketingTemplateHeaders(row: WorkbookRow): boolean {
  const headers = row.map(headerKey);
  return TICKETING_TEMPLATE_REQUIRED_HEADERS.every((header) => headers.includes(headerKey(header)));
}

function fullNameFromTemplateRow(row: WorkbookRow, headers: HeaderMap): string {
  const fullName = clean(
    getByHeader(row, headers, ["Name As per Govt. ID Proof", "Passenger Name", "Full Name"])
  );
  if (fullName) {
    return fullName;
  }
  return [
    clean(getByHeader(row, headers, ["SURNAME", "Surname", "Last Name"])),
    clean(getByHeader(row, headers, ["GIVEN NAME", "Given Name", "First Name"])),
  ]
    .filter(Boolean)
    .join(" ");
}

interface PassengerNameParts {
  givenName: string;
  surname: string;
}

function templateNameParts(row: WorkbookRow, headers: HeaderMap): PassengerNameParts {
  const surname = clean(getByHeader(row, headers, ["SURNAME", "Surname", "Last Name"]));
  const givenName = clean(
    getByHeader(row, headers, [
      "GIVEN NAME",
      "Given Name",
      "First Name",
      "Name As per Govt. ID Proof",
      "Passenger Name",
      "Full Name",
    ])
  );
  return { givenName, surname };
}

function passengerFullName(row: WorkbookRow, headers: HeaderMap): string {
  const name = clean(
    getByHeader(row, headers, ["Name As per Govt. ID Proof", "Passenger Name", "Full Name"])
  );
  const surname = clean(getByHeader(row, headers, ["SURNAME", "Surname", "Last Name"]));
  const hasTicketingNameParts = Boolean(surname && name && headers.has(headerKey("SURNAME")));
  if (hasTicketingNameParts) {
    return [name, surname].filter(Boolean).join(" ");
  }
  return name || surname;
}

function passengerNameParts(row: WorkbookRow, headers: HeaderMap): PassengerNameParts {
  const surname = clean(getByHeader(row, headers, ["SURNAME", "Surname", "Last Name"]));
  const givenName = clean(
    getByHeader(row, headers, ["Name As per Govt. ID Proof", "Passenger Name", "Full Name"])
  );
  return { givenName, surname };
}

function adjacentCellByHeader(
  row: WorkbookRow,
  headers: HeaderMap,
  header: string,
  offset = 1
): WorkbookCellValue {
  const index = headers.get(headerKey(header));
  return index === undefined ? "" : row[index + offset];
}

function passengerTicketingFromRow(row: WorkbookRow, headers: HeaderMap): PassengerTicketingImport {
  return {
    domesticPnr: clean(getByHeader(row, headers, ["Domestic PNR"])),
    domesticTicket: clean(getByHeader(row, headers, ["Domestic ticket", "Domestic Ticket"])),
    domesticVendor: clean(adjacentCellByHeader(row, headers, "Domestic PNR")),
    internationalFare: clean(getByHeader(row, headers, ["International fare"])),
    internationalPnr: clean(getByHeader(row, headers, ["International PNR"])),
    internationalVendor: clean(adjacentCellByHeader(row, headers, "International PNR")),
  };
}

function isPassportValidForTravel(value: WorkbookCellValue): boolean | null {
  const key = headerKey(value);
  if (!key) {
    return null;
  }
  if (
    key === "no" ||
    key === "n" ||
    key.includes("invalid") ||
    key.includes("renewal") ||
    key.includes("expired")
  ) {
    return false;
  }
  if (key === "yes" || key === "y" || key.includes("valid")) {
    return true;
  }
  return null;
}

function passportStatusFromValidity(
  validForTravel: boolean | null,
  passportNumber: string
): string | undefined {
  if (validForTravel === false) {
    return "Pending";
  }
  return canBePassportNumber(passportNumber) ? "Received" : undefined;
}

/** What people type where a value is still missing. */
const PLACEHOLDER_RE =
  /^(n\s*\/?\s*a|n\.a\.?|not available|not applicable|nil|none|null|tb[acd]|-+|\.+|_+|\?+|x+)$/i;

const NO_PASSPORT_YET_RE = /^(applied|pending|awaited|not available|under renewal|in process)\b/i;

/** "NA" says no more than a blank cell, so it never replaces what is saved. */
const saidCell = (value: WorkbookCellValue): WorkbookCellValue =>
  isRuntimeString(value) && PLACEHOLDER_RE.test(value.trim()) ? "" : value;

const TO_BE_TOLD_RE = /^tb[acd]$/i;

/**
 * The number, or what staff wrote in its place: "TBA" and "Applied" are saved as they stand and are
 * nobody's number (`canBePassportNumber`). "NA" and a dash say no more than a blank cell.
 */
function passportNumberFromCell(value: WorkbookCellValue): string {
  const text = clean(value);
  return PLACEHOLDER_RE.test(text) && !TO_BE_TOLD_RE.test(text) ? "" : text;
}

/** Only what the server takes; anything else is left out and named in the notes. */
function genderFromCell(value: WorkbookCellValue): string {
  const gender = normalizeTravellerGender(value);
  return gender === "Male" || gender === "Female" ? gender : "";
}

const EMAIL_RE = /^[^\s@,;/]+@[^\s@,;/]+\.[^\s@,;/]+$/;

/** One address; two in a cell, or anything else, is left out and named in the notes. */
function emailFromCell(value: WorkbookCellValue): string {
  const email = clean(value).toLowerCase();
  return EMAIL_RE.test(email) ? email : "";
}

/** A blank cell says nothing about the food; the normalizer would read it as Veg. */
function foodPreferenceFromCell(value: WorkbookCellValue): string | undefined {
  return (clean(value) && normalizeFoodPreference(value)) || undefined;
}

function templateImportKey({
  contactNo,
  dateOfBirth,
  fullName,
  passportNumber,
}: TemplateImportKeyInput): string {
  if (canBePassportNumber(passportNumber)) {
    return `passport:${passportNumber.toUpperCase()}`;
  }
  return passengerImportKey({ contactNo, dateOfBirth, fullName });
}

const headingsById = (fields: readonly SheetField[]) =>
  new Map(fields.map(({ headings, id }) => [id, headings] as const));
const TEMPLATE_HEADINGS = headingsById(TRAVELLER_FIELDS);
const PASSENGER_HEADINGS = headingsById(PASSENGER_FIELDS);

const MINOR_VALUES = new Set(["1", "child", "minor", "true", "y", "yes"]);
const ADULT_VALUES = new Set(["0", "adult", "false", "n", "no"]);
const CONSENT_RECEIVED_VALUES = new Set(["1", "received", "true", "y", "yes"]);
const CONSENT_PENDING_VALUES = new Set(["0", "false", "n", "no", "notreceived", "pending"]);
const WHOLE_NUMBER_RE = /^\d{1,3}$/;
/** One cell may name two guardians: "Meera Iyer & Ravi Iyer", "... and ...", ".../...". */
const GUARDIAN_NAME_SEPARATOR_RE = /\s*(?:&|\/|\band\b)\s*/i;
const GUARDIAN_CONTACT_SEPARATOR_RE = /\s*[&/,;]\s*/;

function firstHeaderIndex(headers: HeaderMap, names: readonly string[] = []): number | undefined {
  for (const name of names) {
    const index = headers.get(headerKey(name));
    if (index !== undefined) {
      return index;
    }
  }
}

function minorStatusFromCell(value: WorkbookCellValue): "adult" | "minor" | undefined {
  const key = headerKey(value);
  if (MINOR_VALUES.has(key)) {
    return "minor";
  }
  return ADULT_VALUES.has(key) ? "adult" : undefined;
}

/** Yes records consent, No clears it; a blank or unrecognised cell leaves it unchanged. */
function parentalConsentFromCell(value: WorkbookCellValue): boolean | undefined {
  const key = headerKey(value);
  if (CONSENT_RECEIVED_VALUES.has(key)) {
    return true;
  }
  return CONSENT_PENDING_VALUES.has(key) ? false : undefined;
}

function ageFromCell(value: WorkbookCellValue): number | undefined {
  const text = clean(value);
  return WHOLE_NUMBER_RE.test(text) ? Number(text) : undefined;
}

function splitCell(value: WorkbookCellValue, separator: RegExp) {
  return clean(saidCell(value))
    .split(separator)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Guardians named in one column pair. A cell naming two people splits on "&", "and" or "/";
 * contacts pair up by position only when there is one per name, so a single phone number
 * beside two names is not attributed to either.
 */
function guardiansFromColumns(
  row: WorkbookRow,
  nameIndex: number | undefined,
  contactIndex: number | undefined
): ImportedGuardian[] {
  if (nameIndex === undefined) {
    return [];
  }
  const names = splitCell(row[nameIndex], GUARDIAN_NAME_SEPARATOR_RE);
  const rawContacts =
    contactIndex === undefined ? [] : splitCell(row[contactIndex], GUARDIAN_CONTACT_SEPARATOR_RE);
  const contacts = rawContacts.length === names.length ? rawContacts : [];
  return names.map((name, index) => {
    const contact = contacts[index];
    return contact ? { contact, name } : { name };
  });
}

type GuardianImportFields = Pick<
  ImportedTravellerRow,
  "ageYears" | "guardians" | "minorStatus" | "parentalConsentReceived"
>;

/**
 * Only columns present on the sheet become fields, so other sheets leave links and the
 * parental consent mark untouched.
 */
function guardianFieldsFromRow(row: WorkbookRow, headers: HeaderMap): GuardianImportFields {
  const fields: GuardianImportFields = {};
  const columnOf = (id: string) => firstHeaderIndex(headers, TEMPLATE_HEADINGS.get(id));
  const nameIndex = columnOf("guardianName");
  const secondNameIndex = columnOf("secondGuardianName");
  if (nameIndex !== undefined || secondNameIndex !== undefined) {
    fields.guardians = [
      ...guardiansFromColumns(row, nameIndex, columnOf("guardianContact")),
      ...guardiansFromColumns(row, secondNameIndex, columnOf("secondGuardianContact")),
    ];
  }
  const minorIndex = columnOf("minor");
  const minorStatus = minorIndex === undefined ? undefined : minorStatusFromCell(row[minorIndex]);
  if (minorStatus) {
    fields.minorStatus = minorStatus;
  }
  const ageIndex = columnOf("age");
  const ageYears = ageIndex === undefined ? undefined : ageFromCell(row[ageIndex]);
  if (ageYears !== undefined) {
    fields.ageYears = ageYears;
  }
  const consentIndex = columnOf("parentalConsent");
  const consent =
    consentIndex === undefined ? undefined : parentalConsentFromCell(row[consentIndex]);
  if (consent !== undefined) {
    fields.parentalConsentReceived = consent;
  }
  return fields;
}

function travelBatchReferenceFromRow(row: WorkbookRow, headers: HeaderMap): string | undefined {
  const index = firstHeaderIndex(headers, TEMPLATE_HEADINGS.get("travelBatch"));
  if (index === undefined) {
    return;
  }
  // The import takes an empty cell as saying nothing, too: the guest stays in their batch.
  const reference = clean(row[index]);
  if (!PLACEHOLDER_RE.test(reference)) {
    return reference;
  }
}

function templateRowBase({
  headers,
  importKind,
  row,
  sheetName,
  sourceRowNumber,
}: TemplateRowBaseInput): ImportedTravellerRow {
  const cell = (id: string) => saidCell(getByHeader(row, headers, TEMPLATE_HEADINGS.get(id)));
  const fullName = fullNameFromTemplateRow(row, headers);
  const nameParts = templateNameParts(row, headers);
  const dateOfBirth = normalizeImportedBirthDate(cell("dateOfBirth"));
  const contactNo = clean(cell("contactNo"));
  const passportNumber = passportNumberFromCell(
    getByHeader(row, headers, TEMPLATE_HEADINGS.get("passportNumber"))
  );
  const passportIssueDate = normalizeImportedDate(cell("passportIssueDate"));
  const passportExpiryDate = normalizeImportedDate(cell("passportExpiryDate"));
  const validForTravel = isPassportValidForTravel(cell("passportValid"));
  const placeOfIssue = clean(cell("placeOfIssue"));
  const isMaster = importKind === "traveller";
  const email = isMaster ? emailFromCell(cell("email")) : "";
  const hotel = isMaster ? clean(cell("hotelAllocation")) : "";
  const remarks = clean(cell("remarks"));
  const roomType = normalizeRoomType(cell("roomType"), "") || undefined;
  const visaStatus = normalizeVisaStatus(cell("visaStatus"));

  return {
    ...guardianFieldsFromRow(row, headers),
    biometricAppointmentDate: normalizeImportedDate(cell("appointmentDate")),
    contactNo,
    ...propertiesWhen(email, () => ({ email })),
    foodPreference: foodPreferenceFromCell(cell("foodPreference")),
    fullName,
    gender: genderFromCell(cell("gender")),
    givenName: nameParts.givenName,
    hotelAllocation: importKind === "rooming" ? roomType : hotel || undefined,
    id: `${sheetName}:${sourceRowNumber}`,
    importKey: templateImportKey({ contactNo, dateOfBirth, fullName, passportNumber }),
    importKind,
    notTravelling:
      headerKey(getByHeader(row, headers, ["Travelling"])) === headerKey(NOT_TRAVELLING) ||
      undefined,
    passport: {
      dateOfBirth,
      expiryDate: passportExpiryDate,
      issueDate: passportIssueDate,
      number: passportNumber,
      ...propertiesWhen(placeOfIssue, () => ({ placeOfIssue })),
    },
    passportStatus: passportStatusFromValidity(validForTravel, passportNumber),
    paymentType: normalizePaymentType(cell("paymentType"), "") || undefined,
    roomType,
    sourceDealerCode: clean(cell("dealerCode")),
    sourceDealerName: clean(cell("dealerName")),
    sourceDescription: clean(cell("description")),
    sourceRowNumber,
    sourceRsoName: clean(cell("rsoName")),
    sourceSheet: sheetName,
    sourceSoName: clean(cell("soName")),
    specialRequests: remarks,
    surname: nameParts.surname,
    travelBatchReference: travelBatchReferenceFromRow(row, headers),
    travelHub: clean(cell("travelHub")),
    visaNotes: clean(cell("visaNotes")),
    visaRequired: visaStatus ? visaStatus !== "Not Required" : undefined,
    visaStatus: visaStatus || undefined,
  };
}

function hasTemplateHeaders(row: WorkbookRow, requiredHeaders: string[]): boolean {
  const headerSet = new Set(row.map(headerKey));
  return requiredHeaders.every((header) => headerSet.has(headerKey(header)));
}

/** A row on its way to a row reader, under the headings of the CRM's own sheets. */
interface SheetRow {
  cells: WorkbookRow;
  /** The row as it stands in the workbook. */
  raw: WorkbookRow;
  sourceRowNumber: number;
}
interface SheetToRead {
  headers: HeaderMap;
  plan: TabPlan;
  rows: SheetRow[];
}

const NAME_FIELDS = new Set(["fullName", "surname", "givenName"]);
const UNCLEAR_NAMES = new Set([
  "name",
  "names",
  "customer",
  "customername",
  "client",
  "clientname",
  "passenger",
  "passengers",
  "pax",
  "traveller",
  "traveler",
  "guest",
  "participant",
  "employee",
]);
/** Unmatched headings that probably hold something the import saves, for the matching step. */
const LIKELY_COLUMNS: SheetRules["likely"] = [
  [/passport|\bppt?\b/, "passportNumber"],
  [/birth|\bdob\b/, "dateOfBirth"],
  [/expir|valid/, "passportExpiryDate"],
  [/gender|\bsex\b/, "gender"],
  [/mobile|phone|\bcontact\b/, "contactNo"],
  [/\broom/, "roomType"],
  [/\bvisa\b/, "visaStatus"],
  [/\bmeal|\bfood|\bdiet/, "foodPreference"],
];

/** Two to five words of letters, as a person's name is written. */
const PERSON_NAME_RE = /^\p{L}[\p{L}.'’-]*(?: \p{L}[\p{L}.'’-]*){1,4}$/u;
const COMPANY_WORD_RE =
  /\b(?:agenc(?:y|ies)|and|associates|brothers|bros|co|company|corporation|dealers?|distributors?|enterprises?|group|hardware|industries|limited|llp|ltd|mart|pvt|sales|shop|stores?|suppliers?|traders?|trading|works)\b/i;
const MOSTLY = 0.9;

/**
 * Whether the one column headed "Name", "Guest" or the like holds the people of the sheet: nothing
 * else in it is a name, a passport number stands beside it, and the cells read as persons and
 * hardly repeat. A company's or a manager's name fails one of these, and staff are asked.
 */
function soleNameField(cells: WorkbookCellValue[], fields: ReadonlySet<string>) {
  const names = cells.map(cellText).filter(Boolean);
  const isSole = [...NAME_FIELDS].every((field) => !fields.has(field));
  const arePeople =
    names.length === cells.length &&
    names.every((name) => PERSON_NAME_RE.test(name) && !COMPANY_WORD_RE.test(name)) &&
    new Set(names.map((name) => name.toLowerCase())).size >= names.length * MOSTLY;
  return isSole && fields.has("passportNumber") && names.length > 0 && arePeople ? "fullName" : "";
}

function missingName(fields: ReadonlySet<string>, unclear: readonly string[]) {
  if (fields.has("fullName") || (fields.has("surname") && fields.has("givenName"))) {
    return "";
  }
  if (unclear.length > 0) {
    return `It is not clear whether “${unclear.join("” or “")}” is the person's name. Say which column has it.`;
  }
  if (fields.has("surname")) {
    return "Only the surname was recognised. Say which column has the given names, or the full name.";
  }
  if (fields.has("givenName")) {
    return "Only the given names were recognised. Say which column has the surname, or mark one column as the full name.";
  }
  return "No column with the person's name was recognised. Say which one it is.";
}

const PEOPLE_RULES = {
  anyDocumentDates: new Set([
    ...["dateofissue", "issuedate", "issueddate", "issuedon"],
    ...["dateofexpiry", "dateofexpiration", "expirydate", "expirationdate", "expiry", "expdate"],
    ...["expireson", "validtill", "validupto", "validuntil", "doi", "doe"],
  ]),
  likely: LIKELY_COLUMNS,
  mainFields: NAME_FIELDS,
  missing: missingName,
  otherDocument: /\bvisa|insurance|\bpolicy\b|licen[cs]e|aadhaa?r|\bid card|\bpermit|vaccin/i,
  passportColumns: new Set([
    "passportNumber",
    "passportIssueDate",
    "passportExpiryDate",
    "placeOfIssue",
  ]),
  settle: soleNameField,
  unclear: UNCLEAR_NAMES,
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_FIRST_RE = /mm\W*dd/i;
const HAS_DIGIT_RE = /\d/;
const YES_RE = /^(y|yes|ok|going|willing|confirm(ed)?)$/i;
const DATE_FIELDS = new Set([
  "dateOfBirth",
  "passportIssueDate",
  "passportExpiryDate",
  "appointmentDate",
]);

const NOTED_VALUES = 4;

/** Cells that were left out because they could not be read, by the field they were meant for. */
class UnreadCells {
  private readonly outcome: string;
  /** By field, then by the text without its case and spacing: "Valid Visa" and "Valid visa" are one. */

  private readonly byField = new Map<string, Map<string, { places: string[]; text: string }>>();

  /** Every one of them, in the order they were read. */
  readonly all: UnreadCell[] = [];

  constructor(outcome = "not understood and left out") {
    this.outcome = outcome;
  }

  add(field: string, sheet: string, sourceRowNumber: number, cell: WorkbookCellValue) {
    const values = this.byField.get(field) ?? new Map<string, { places: string[]; text: string }>();
    const text = cellText(cell);
    this.all.push({ field, row: sourceRowNumber, sheet, text });
    const key = text.toLowerCase().replaceAll(" ", "");
    const value = values.get(key) ?? { places: [], text };
    value.places.push(`${sheet} row ${sourceRowNumber}`);
    values.set(key, value);
    this.byField.set(field, values);
  }

  has(field: string) {
    return this.byField.has(field);
  }

  notes(fields: readonly SheetField[]) {
    return fields.flatMap(({ id, label }) => {
      const values = [...(this.byField.get(id)?.values() ?? [])].map(
        ({ places, text }) =>
          `“${text}” (${places.length === 1 ? places[0] : `${places.length} rows`})`
      );
      const more =
        values.length > NOTED_VALUES ? ` and ${values.length - NOTED_VALUES} other values` : "";
      return values.length > 0
        ? [`${label}, ${this.outcome}: ${values.slice(0, NOTED_VALUES).join(", ")}${more}.`]
        : [];
    });
  }
}

function dateFromCell(cell: WorkbookCellValue, isBirthDate: boolean, dayOrder?: DayOrder) {
  const value = dayOrder === "month" ? withDayFirst(cell) : cell;
  const date = isBirthDate ? normalizeImportedBirthDate(value) : normalizeImportedDate(value);
  return ISO_DATE_RE.test(date) ? date : "";
}

/** The value of a matched column as the row readers take it; empty when it cannot be read. */
function readableCell(field: string, cell: WorkbookCellValue, dayOrder?: DayOrder) {
  if (DATE_FIELDS.has(field)) {
    return dateFromCell(cell, field === "dateOfBirth", dayOrder);
  }
  if (field === "passportNumber") {
    return HAS_DIGIT_RE.test(cellText(cell)) ? cell : "";
  }
  return field === "willingToGo" && YES_RE.test(cellText(cell)) ? "CONFIRMED" : cell;
}

const wordsOf = (name: string) => name.toLowerCase().split(" ").filter(Boolean);

/** The given names of a full name that starts or ends with the surname, which has its own column. */
function givenNamesBeside(fullName: string, surname: string) {
  const [all, last] = [wordsOf(fullName).length, wordsOf(surname).length];
  const words = fullName.split(" ");
  if (all > last && words.slice(-last).join(" ").toLowerCase() === surname.toLowerCase()) {
    return words.slice(0, -last).join(" ");
  }
  if (all > last && words.slice(0, last).join(" ").toLowerCase() === surname.toLowerCase()) {
    return words.slice(last).join(" ");
  }
}

/** Surname, given names and full name of a row. A full name by itself stays whole. */
function nameCells(text: (field: string) => string) {
  const surname = text("surname");
  const fullName = text("fullName");
  const given = [text("givenName"), text("middleName")].filter(Boolean).join(" ");
  if (surname && given) {
    return { fullName, givenName: given, surname };
  }
  if (surname && fullName) {
    const beside = givenNamesBeside(fullName, surname);
    return beside
      ? { fullName, givenName: beside, surname }
      : { fullName: "", givenName: fullName, surname };
  }
  // As in the CRM's own sheets, a name nobody has split stands whole under the given names too, so
  // that no export guesses its surname.
  return fullName
    ? { fullName, givenName: fullName, surname: "" }
    : { fullName: "", givenName: given, surname };
}

interface MatchedSheetInput {
  dayOrder?: DayOrder;
  fields: readonly SheetField[];
  isPassengerSheet: boolean;
  plan: TabPlan;
  unread: UnreadCells;
}

/** Puts the matched columns of a tab under the CRM's own headings, so one reader serves both. */
function matchedSheet(input: MatchedSheetInput): SheetToRead {
  const { dayOrder, fields, isPassengerSheet, plan, unread } = input;
  const columnOf = new Map(plan.columns.map(({ field, index }) => [field, index] as const));
  const passedOn = fields.filter(
    ({ headings: known, id }) => columnOf.has(id) && known.length > 0 && !NAME_FIELDS.has(id)
  );
  const vendorOf = (id: string) => fields.find(({ after }) => after === id)?.id;
  // Every field takes two columns: its own, and the one a VENDOR is looked for in.
  const headings = [
    "SURNAME",
    isPassengerSheet ? "Name As per Govt. ID Proof" : "GIVEN NAME",
    isPassengerSheet ? "" : "Full Name",
    ...passedOn.flatMap(({ headings: [first], passAs }) => [passAs ?? first, ""]),
  ];
  const rows = dataRows(plan).map(({ raw, sourceRowNumber }): SheetRow => {
    const read = (field = ""): WorkbookCellValue => {
      const column = field ? columnOf.get(field) : undefined;
      const cell = column === undefined ? "" : raw[column];
      const text = cellText(cell);
      if (!text || PLACEHOLDER_RE.test(text)) {
        return "";
      }
      const value = readableCell(field, cell, dayOrder);
      const isExpected = field === "passportNumber" && NO_PASSPORT_YET_RE.test(text);
      if (value === "" && !isExpected) {
        unread.add(field, plan.name, sourceRowNumber, cell);
      }
      return value;
    };
    const { fullName, givenName, surname } = nameCells((field) => cellText(read(field)));
    return {
      cells: [
        surname,
        isPassengerSheet ? givenName || (surname ? "" : fullName) : givenName,
        isPassengerSheet ? "" : fullName,
        ...passedOn.flatMap(({ id }) => [read(id), read(vendorOf(id))]),
      ],
      raw,
      sourceRowNumber,
    };
  });
  return { headers: rowToHeaderMap(headings), plan, rows };
}

/** The rows under the headings of a tab, each with its number. */
function dataRows({ headingHeight, headingRow, rowNumberOf, rows }: TabPlan) {
  const start = headingRow === NO_HEADINGS ? 0 : headingRow + headingHeight;
  return rows
    .slice(start)
    .map((raw, offset) => ({ raw, sourceRowNumber: rowNumberOf(start + offset) }));
}

/** A tab with the CRM's own headings, read as it stands. */
function templateSheet(plan: TabPlan, fields: readonly SheetField[]): SheetToRead {
  const headers = rowToHeaderMap(plan.rows[plan.headingRow]);
  const headingsOf = headingsById(fields);
  for (const { field, index } of plan.columns) {
    const known = headingsOf.get(field) ?? [];
    if (known.length > 0 && firstHeaderIndex(headers, known) === undefined) {
      headers.set(headerKey(known[0]), index);
    }
  }
  const rows = dataRows(plan).map((row) => ({ ...row, cells: row.raw }));
  return { headers, plan, rows };
}

const NOT_GOING_RE = /^(late\s+)?(drop(ped)?[\s-]*out|not\s+(travell?ing|going|coming))$/i;
const CANCELLED_RE = /^(trip\s+|booking\s+)?(cancell?ed|cancel)$/i;
/** Where "Cancelled" is said of a visa, a ticket or a room, and not of the person. */
const BOOKING_HEADING_RE = /visa|ticket|pnr|flight|hotel|room|payment|passport|insurance|air/i;
const TOTAL_RE = /^((grand|sub|net|overall)[\s-]*)?totals?\b/i;

/** Why a row of the list is not a person; empty when it may be one. */
function notAPerson({ headers, plan }: SheetToRead, { raw }: SheetRow) {
  // Our own traveller list marks who is not travelling and keeps them: they come back as they were.
  const ownMark = plan.isTemplate ? firstHeaderIndex(headers, ["Travelling"]) : undefined;
  const texts = raw
    .filter((_, index) => index !== ownMark)
    .map(cellText)
    .filter(Boolean);
  const notGoing =
    texts.find((text) => NOT_GOING_RE.test(text)) ??
    plan.columns
      .filter(({ heading }) => !BOOKING_HEADING_RE.test(heading))
      .map(({ index }) => cellText(raw[index]))
      .find((text) => CANCELLED_RE.test(text));
  if (notGoing) {
    return { reason: `The row says “${notGoing}”.`, status: "Not going" };
  }
  const inField = (field: string) => {
    const column = plan.columns.find((candidate) => candidate.field === field);
    return column ? cellText(raw[column.index]) : "";
  };
  const isNamedTotal = [...NAME_FIELDS].some((field) => TOTAL_RE.test(inField(field)));
  if (
    (TOTAL_RE.test(texts[0] ?? "") || isNamedTotal) &&
    !(inField("passportNumber") || inField("dateOfBirth"))
  ) {
    return { reason: "This is a total, not a person.", status: "Total" };
  }
  if (texts.length >= 3 && new Set(texts).size === 1) {
    return { reason: "This is one text over the whole row, not a person.", status: "Heading" };
  }
  const named = plan.columns.filter(({ heading, index }) => heading && cellText(raw[index]));
  const isHeadingAgain =
    named.length >= 2 &&
    named.length === texts.length &&
    named.every(({ heading, index }) => headingKey(heading) === headingKey(raw[index]));
  return isHeadingAgain ? { reason: "This row repeats the headings.", status: "Heading" } : null;
}

/** A row with nothing but a running number, as in a list prepared for more people. */
const isUnusedRow = ({ plan }: SheetToRead, { cells, raw }: SheetRow) =>
  !(plan.isTemplate || hasAnyValue(cells)) && raw.filter((cell) => cellText(cell)).length <= 1;

/** A name with nothing beside it, in a list whose other rows have more, can be a heading or a note. */
function isNameAlone(sheet: SheetToRead, { raw }: SheetRow) {
  const filled = (row: WorkbookRow) => row.filter((cell) => cellText(cell)).length;
  if (sheet.plan.isTemplate || filled(raw) !== 1) {
    return false;
  }
  const full = sheet.rows.filter((row) => filled(row.raw) >= 3).length;
  return full * 2 >= sheet.rows.length;
}
const NAME_ALONE_MESSAGE =
  "This row has a name and nothing else, so it can be a heading or a note. If it is a person, fill in one more cell and choose the file again.";

type SheetPerson = Pick<
  ImportedTravellerRow,
  "fullName" | "passport" | "sourceSheet" | "sourceRowNumber"
>;

/**
 * One person can stand on several tabs, and not each tab has their passport number. Two tabs that say
 * nothing different of a name mean one person, who is read from the first.
 */
class PeopleOfOtherTabs {
  private readonly byName = new Map<string, SheetPerson[]>();

  add(person: SheetPerson) {
    const key = this.key(person);
    this.byName.set(key, [...(this.byName.get(key) ?? []), person]);
  }

  private key({ fullName }: SheetPerson) {
    return wordsOf(fullName).sort().join(" ");
  }

  /** Why a row is not read again; empty for the tabs that were always read together. */
  reasonFor(person: SheetPerson, { isUsual }: TabPlan) {
    if (isUsual) {
      return "";
    }
    const differs = (left: string, right: string) =>
      Boolean(left && right && headerKey(left) !== headerKey(right));
    const same = (this.byName.get(this.key(person)) ?? []).find(
      ({ passport, sourceSheet }) =>
        sourceSheet !== person.sourceSheet &&
        !differs(
          comparedPassportNumber(passport.number),
          comparedPassportNumber(person.passport.number)
        ) &&
        !differs(passport.dateOfBirth, person.passport.dateOfBirth)
    );
    return same
      ? `This name is read already from ${same.sourceSheet} row ${same.sourceRowNumber}.`
      : "";
  }
}

interface OpenedWorkbook {
  /** Dates that the CRM's own sheets hand on as they stand, though they are none. */
  oddDates: UnreadCells;
  reading: SheetReading;
  sheets: SheetToRead[];
  unread: UnreadCells;
}

interface OpenWorkbookInput {
  choices: SheetChoices;
  fields: readonly SheetField[];
  isPassengerSheet: boolean;
  /** The field this kind of sheet is for, beside the names. */
  mainField?: string;
  rules: Pick<SheetRules, "hasTemplateHeadings" | "preferredTabs" | "readsTogether">;
}

const isWaiting = (plans: TabPlan[]) =>
  plans.some(({ isRead, questions }) => isRead && questions.length > 0);

/** What the window shows of a tab. */
const shownTab = ({
  headingHeight: _height,
  isTemplate: _isTemplate,
  rowNumberOf: _rowNumberOf,
  rows: _rows,
  ...tab
}: TabPlan) => tab;

function matchedDateCells(matched: TabPlan[]) {
  return matched.flatMap((plan) => {
    const columns = plan.columns.filter(({ field }) => DATE_FIELDS.has(field));
    return dataRows(plan).flatMap(({ raw }) => columns.map(({ index }) => raw[index]));
  });
}

function hiddenRowNotes({ hiddenRows, rowNumbers }: WorkbookRows, read: TabPlan[]) {
  return read.flatMap(({ headingHeight, headingRow, name }) => {
    const below = rowNumbers?.[name]?.[Math.max(headingRow, 0) + headingHeight - 1] ?? 0;
    const hidden = (hiddenRows?.[name] ?? []).filter((rowNumber) => rowNumber > below);
    const listed = `${hidden.slice(0, 5).join(", ")}${hidden.length > 5 ? " and more" : ""}`;
    return hidden.length > 0
      ? [
          `${name} has ${formatCount(hidden.length, "hidden row")}, which ${hidden.length === 1 ? "is" : "are"} read too: row ${listed}. Delete anybody who is not going, and choose the file again.`,
        ]
      : [];
  });
}

/**
 * Excel set to month-first dates turns 04/05/1981 into a date in April and leaves 25/03/1988 as text.
 * A column with both, in which no real date has a day after the 12th, was very likely read so.
 */
function swappedDateNotes(plans: TabPlan[]) {
  return plans.flatMap((plan) =>
    plan.columns.flatMap(({ field, heading, index }) => {
      const cells = DATE_FIELDS.has(field) ? dataRows(plan).map(({ raw }) => raw[index]) : [];
      const dates = cells.filter((cell) => cell instanceof Date);
      const { day } = dayOrderOf(cells);
      return day && dates.length > 0 && dates.every((date) => date.getUTCDate() <= 12)
        ? [
            `“${heading}” has real dates beside text such as ${day}. Excel does that when it takes the month for the day, so check the dates: day and month can be the wrong way round.`,
          ]
        : [];
    })
  );
}

const hasField = ({ columns }: TabPlan, field: string) =>
  columns.some((column) => column.field === field);

/** What staff should know of matched columns. A tab without the kind's own column opens the matching. */
function columnNotes(matched: TabPlan[], main: SheetField | undefined) {
  const notes = matched.some((plan) => hasField(plan, "fullName") && !hasField(plan, "surname"))
    ? [
        "The whole name is in one column, so it is kept whole. Nothing says which part is the surname: check each name against the passport.",
      ]
    : [];
  for (const plan of matched) {
    if (main && !(hasField(plan, main.id) || plan.questions.length > 0)) {
      notes.push(
        `${plan.name} has no column recognised as “${main.label}”, so that stays as it is.`
      );
      plan.suggestsMatching = true;
    }
  }
  return notes;
}

/** Which of day and month comes first in the dates of matched tabs, and whether staff have to say. */
function dayOrderQuestion(matched: TabPlan[]) {
  const order = dayOrderOf(matchedDateCells(matched));
  const saysMonthFirst = matched.some(({ columns }) =>
    columns.some(({ field, heading }) => DATE_FIELDS.has(field) && MONTH_FIRST_RE.test(heading))
  );
  const monthFirst = order.month || (saysMonthFirst ? order.either : "");
  const example = order.day ? "" : monthFirst;
  const notes =
    order.either && !order.day && !example
      ? [`Dates such as ${order.either} are read as day, month, year.`]
      : [];
  return { example, notes };
}

/** Excel's own errors stand in for a value that staff can still put right in the file. */
function addExcelErrors({ errorCells }: WorkbookRows, read: TabPlan[], unread: UnreadCells) {
  for (const { columns, name, sourceHeadingRow } of read) {
    for (const { column, rowNumber, text } of errorCells?.[name] ?? []) {
      const field = columns.find(({ index }) => index === column)?.field;
      if (field && rowNumber > sourceHeadingRow) {
        unread.add(field, name, rowNumber, text);
      }
    }
  }
}

/** Finds the lists of people in a workbook, and what staff have to say before they can be read. */
function openPeopleWorkbook(workbook: WorkbookRows, input: OpenWorkbookInput): OpenedWorkbook {
  const { choices, fields, isPassengerSheet, mainField = "", rules } = input;
  const plans = planTabs(workbook, { ...PEOPLE_RULES, ...rules, fields }, choices);
  const read = plans.filter(({ isRead }) => isRead);
  const matched = read.filter(({ isTemplate }) => !isTemplate);
  const main = fields.find(({ id }) => id === mainField);
  const { example, notes: dayNotes } = dayOrderQuestion(matched);
  const notes = [
    ...columnNotes(matched, main),
    ...dayNotes,
    ...hiddenRowNotes(workbook, read),
    ...swappedDateNotes(read),
  ];
  const unread = new UnreadCells();
  addExcelErrors(workbook, read, unread);
  const waits = isWaiting(plans) || (example !== "" && !choices.dayOrder);
  const dayOrder = example ? choices.dayOrder : undefined;
  return {
    oddDates: new UnreadCells("not a full date, so check it after the upload"),
    reading: {
      dayOrderExample: example,
      fields: fields.map(({ id, label }) => ({ id, label })),
      notes,
      problem: workbookProblem(plans, waits, "person"),
      tabs: plans.map(shownTab),
    },
    sheets: waits
      ? []
      : read.map((plan) =>
          plan.isTemplate
            ? templateSheet(plan, fields)
            : matchedSheet({ dayOrder, fields, isPassengerSheet, plan, unread })
        ),
    unread,
  };
}

/** Why no row can be read; empty when some can. */
function workbookProblem(plans: TabPlan[], waits: boolean, what: "flight" | "person") {
  const list = what === "person" ? "the list of people" : "the flights";
  if (plans.every(({ rows }) => rows.length === 0)) {
    return `This workbook is empty. Choose the file that has ${list}.`;
  }
  if (plans.every(({ rowCount }) => rowCount === 0)) {
    return `There are headings but no rows under them. Choose the file that has ${list}.`;
  }
  const read = plans.filter(({ isRead }) => isRead);
  if (read.length === 0) {
    return "No tab is chosen. Say below which tab to read.";
  }
  if (!waits) {
    return "";
  }
  return (
    read.flatMap(({ questions }) => questions)[0] ??
    "Say below whether the dates start with the day or the month."
  );
}

/** Adds what is only known once the rows were read. */
function finishedReading(
  { oddDates, reading, unread }: OpenedWorkbook,
  fields: readonly SheetField[],
  read: { left: number; taken: number }
): SheetReading {
  const mealNote = unread.has("foodPreference")
    ? ["A new guest whose food is left out is saved as Veg. Correct the word in the file first."]
    : [];
  const problem =
    read.taken > 0 || reading.problem
      ? reading.problem
      : `None of the ${read.left} rows can be uploaded. The reason is beside each row below.`;
  return {
    ...reading,
    notes: [...reading.notes, ...unread.notes(fields), ...mealNote, ...oddDates.notes(fields)],
    problem,
    unread: unread.all,
  };
}

/** What the ticketing sheet has of the fields below. */
const PASSENGER_CHECKED = new Set(["foodPreference", "gender"]);

/** Cells that a row reader takes but does not understand. */
function noteUnreadCells(
  { oddDates, unread }: OpenedWorkbook,
  { plan }: SheetToRead,
  { raw, sourceRowNumber }: SheetRow,
  parsed: ImportedTravellerRow
) {
  const taken = new Map([
    ["email", parsed.email],
    ["foodPreference", parsed.foodPreference],
    ["gender", parsed.gender],
    ["paymentType", parsed.paymentType],
    ["roomType", parsed.roomType],
    ["visaStatus", parsed.visaStatus],
  ]);
  const dates = new Map([
    ["dateOfBirth", parsed.passport.dateOfBirth],
    ["passportExpiryDate", parsed.passport.expiryDate],
    ["passportIssueDate", parsed.passport.issueDate],
  ]);
  for (const { field, index } of plan.columns) {
    const text = cellText(raw[index]);
    const date = plan.isTemplate ? dates.get(field) : "";
    if (date && !ISO_DATE_RE.test(date)) {
      oddDates.add(field, plan.name, sourceRowNumber, date);
    }
    const isKnown =
      !taken.has(field) || (parsed.importKind === "passenger" && !PASSENGER_CHECKED.has(field));
    if (!(isKnown || taken.get(field)) && text && !PLACEHOLDER_RE.test(text)) {
      unread.add(field, plan.name, sourceRowNumber, raw[index]);
    }
  }
}

/** One row of a sheet: a person, or the reason why it is none. */
function readTemplateRow(
  sheet: SheetToRead,
  sheetRow: SheetRow,
  importKind: TemplateWorkbookOptions["importKind"]
): PassengerRowParseResult {
  const { cells: row, raw, sourceRowNumber } = sheetRow;
  if (!hasAnyValue(raw) || isUnusedRow(sheet, sheetRow)) {
    return { kind: "empty" };
  }
  const { headers, plan } = sheet;
  const value = templateRowBase({
    headers,
    importKind,
    row,
    sheetName: plan.name,
    sourceRowNumber,
  });
  const { fullName, id, sourceSheet } = value;
  const other = notAPerson(sheet, sheetRow);
  if (other) {
    return { kind: "skipped", value: { ...other, fullName, id, sourceRowNumber, sourceSheet } };
  }
  if (fullName && !isNameAlone(sheet, sheetRow)) {
    return { kind: "row", value };
  }
  const message = fullName
    ? NAME_ALONE_MESSAGE
    : "Row is missing SURNAME/GIVEN NAME or passenger name.";
  return { kind: "error", value: { id, message, sourceRowNumber, sourceSheet } };
}

/** One address for several guests is an office's. Each guest signs in with their own, so none gets it. */
function leaveSharedEmailsOut(rows: ImportedTravellerRow[]) {
  const guests = new Map<string, number>();
  for (const { email } of rows) {
    if (email) {
      guests.set(email, (guests.get(email) ?? 0) + 1);
    }
  }
  const shared = [...guests].filter(([, count]) => count > 1);
  for (const row of rows) {
    if (row.email && (guests.get(row.email) ?? 0) > 1) {
      row.email = undefined;
    }
  }
  const [first] = shared;
  return first
    ? `${formatCount(shared.length, "email")} left out, because several guests have the same one: “${first[0]}” stands beside ${first[1]} names. Guests sign in with their own email.`
    : "";
}

const readTemplateWorkbook =
  ({
    fields = TEMPLATE_FIELDS,
    importKind,
    mainField,
    preferredSheetNames,
    readsAllTabs = false,
    requiredHeaders,
  }: TemplateWorkbookOptions) =>
  (
    workbook: WorkbookRows,
    choices: SheetChoices = {}
  ): WithReading<TravellerWorkbookParseResult> => {
    const rows: ImportedTravellerRow[] = [];
    const skipped: SpreadsheetSkippedRow[] = [];
    const errors: SpreadsheetImportError[] = [];
    const seenPassengerKeys = new Set<string>();
    const otherTabs = new PeopleOfOtherTabs();
    const opened = openPeopleWorkbook(workbook, {
      choices,
      fields,
      isPassengerSheet: false,
      mainField,
      rules: {
        hasTemplateHeadings: (row) => hasTemplateHeaders(row, requiredHeaders),
        preferredTabs: preferredSheetNames,
        readsTogether: ({ rows: sheetRows }) =>
          readsAllTabs && sheetRows.some((row) => hasTemplateHeaders(row, requiredHeaders)),
      },
    });
    const takeRow = (sheet: SheetToRead, sheetRow: SheetRow, parsed: ImportedTravellerRow) => {
      const { fullName, id, importKey, passport, sourceRowNumber, sourceSheet } = parsed;
      const duplicateKey = duplicatePassengerKey(passport.number, importKey);
      const reason = seenPassengerKeys.has(duplicateKey)
        ? "Duplicate passenger row already included in this upload."
        : otherTabs.reasonFor(parsed, sheet.plan);
      if (reason) {
        skipped.push({ fullName, id, reason, sourceRowNumber, sourceSheet, status: "Duplicate" });
        return;
      }
      seenPassengerKeys.add(duplicateKey);
      otherTabs.add(parsed);
      noteUnreadCells(opened, sheet, sheetRow, parsed);
      rows.push(parsed);
    };
    for (const sheet of opened.sheets) {
      for (const sheetRow of sheet.rows) {
        const entry = readTemplateRow(sheet, sheetRow, importKind);
        if (entry.kind === "row") {
          takeRow(sheet, sheetRow, entry.value);
        } else if (entry.kind === "skipped") {
          skipped.push(entry.value);
        } else if (entry.kind === "error") {
          errors.push(entry.value);
        }
      }
    }
    const shared = leaveSharedEmailsOut(rows);
    if (shared) {
      opened.reading.notes.push(shared);
    }
    const left = skipped.length + errors.length;
    const reading = finishedReading(opened, fields, { left, taken: rows.length });
    return { errors, reading, rows, skipped };
  };

const TRAVELLER_MASTER: TemplateWorkbookOptions = {
  fields: TRAVELLER_FIELDS,
  importKind: "traveller",
  preferredSheetNames: ["Master list"],
  // A master with a Dealer Name can have one tab for each region.
  readsAllTabs: true,
  requiredHeaders: ["SURNAME", "GIVEN NAME", "Dealer Name"],
};
const ROOMING: TemplateWorkbookOptions = {
  importKind: "rooming",
  mainField: "roomType",
  preferredSheetNames: ["Rooming"],
  requiredHeaders: ["SURNAME", "GIVEN NAME", "ROOMING Category"],
};
const PASSPORT: TemplateWorkbookOptions = {
  importKind: "passport",
  mainField: "passportNumber",
  preferredSheetNames: ["Passport"],
  requiredHeaders: ["SURNAME", "GIVEN NAME", "Passport Number"],
};
const VISA: TemplateWorkbookOptions = {
  importKind: "visa",
  mainField: "visaStatus",
  preferredSheetNames: ["Visa"],
  requiredHeaders: ["SURNAME", "GIVEN NAME", "Status Of Visa"],
};

/** The rows of a sheet without what the window says about it. */
const rowsOf = ({
  errors,
  rows,
  skipped,
}: TravellerWorkbookParseResult): TravellerWorkbookParseResult => ({ errors, rows, skipped });

export const parseTravellerMasterWorkbook = (workbook: WorkbookRows) =>
  rowsOf(readTemplateWorkbook(TRAVELLER_MASTER)(workbook));
export const parseRoomingWorkbook = (workbook: WorkbookRows) =>
  rowsOf(readTemplateWorkbook(ROOMING)(workbook));
export const parsePassportWorkbook = (workbook: WorkbookRows) =>
  rowsOf(readTemplateWorkbook(PASSPORT)(workbook));
export const parseVisaWorkbook = (workbook: WorkbookRows) =>
  rowsOf(readTemplateWorkbook(VISA)(workbook));

interface PassengerRowParseInput {
  headers: HeaderMap;
  isTicketingTemplate: boolean;
  row: WorkbookRow;
  sheetName: string;
  sourceRowNumber: number;
}

type PassengerRowParseResult =
  | { kind: "empty" }
  | { kind: "error"; value: SpreadsheetImportError }
  | { kind: "row"; value: ImportedTravellerRow }
  | { kind: "skipped"; value: SpreadsheetSkippedRow };

function duplicatePassengerKey(passportNumber: string, importKey: string): string {
  const number = comparedPassportNumber(passportNumber);
  return number ? `passport:${number}` : `row:${importKey}`;
}

function parsePassengerDataRow({
  headers,
  isTicketingTemplate,
  row,
  sheetName,
  sourceRowNumber,
}: PassengerRowParseInput): PassengerRowParseResult {
  const cell = (id: string) => saidCell(getByHeader(row, headers, PASSENGER_HEADINGS.get(id)));
  const status = isTicketingTemplate ? "CONFIRMED" : clean(cell("willingToGo")).toUpperCase();
  const fullName = passengerFullName(row, headers);
  const nameParts = passengerNameParts(row, headers);
  const sourceRef = `${sheetName}:${sourceRowNumber}`;

  if (!(fullName || status)) {
    return { kind: "empty" };
  }
  if (status !== "CONFIRMED") {
    return {
      kind: "skipped",
      value: {
        fullName: fullName || clean(getByHeader(row, headers, ["Name"])),
        id: sourceRef,
        reason: "Only CONFIRMED passenger rows are imported.",
        sourceRowNumber,
        sourceSheet: sheetName,
        status: status || "Blank",
      },
    };
  }
  if (!fullName) {
    return {
      kind: "error",
      value: {
        id: sourceRef,
        message: "Confirmed row is missing Name As per Govt. ID Proof.",
        sourceRowNumber,
        sourceSheet: sheetName,
      },
    };
  }

  const dateOfBirth = normalizeImportedBirthDate(cell("dateOfBirth"));
  const contactNo = clean(cell("contactNo"));
  const passportNumber = passportNumberFromCell(
    getByHeader(row, headers, PASSENGER_HEADINGS.get("passportNumber"))
  );
  const passportExpiryDate = normalizeImportedDate(cell("passportExpiryDate"));
  const passportIssueDate = normalizeImportedDate(cell("passportIssueDate"));
  const baseImportKey = passengerImportKey({ contactNo, dateOfBirth, fullName });
  const ticketing = passengerTicketingFromRow(row, headers);
  return {
    kind: "row",
    value: {
      ...guardianFieldsFromRow(row, headers),
      contactNo,
      domesticTravelRequired:
        Boolean(ticketing.domesticTicket || ticketing.domesticPnr || ticketing.domesticVendor) ||
        undefined,
      foodPreference: foodPreferenceFromCell(cell("foodPreference")),
      fullName,
      gender: genderFromCell(cell("gender")),
      givenName: nameParts.givenName,
      id: sourceRef,
      importKey: baseImportKey,
      importKind: "passenger",
      passport: {
        dateOfBirth,
        expiryDate: passportExpiryDate,
        issueDate: passportIssueDate,
        number: passportNumber,
      },
      passportStatus: canBePassportNumber(passportNumber) ? "Received" : undefined,
      sourceDealerCode: clean(cell("dealerCode")),
      sourceDealerName: clean(cell("dealerName")),
      sourceDescription: clean(cell("description")),
      sourceGroup: clean(cell("sourceGroup")),
      sourceRowNumber,
      sourceRsoName: clean(cell("rsoName")),
      sourceSheet: sheetName,
      sourceSoName: clean(cell("soName")),
      specialRequests: clean(cell("remarks")),
      surname: nameParts.surname,
      ticketing,
      travelBatchReference: travelBatchReferenceFromRow(row, headers),
      travelHub: clean(cell("travelHub")),
    },
  };
}

/**
 * Two people of one name with different passport numbers must not share an import key, and the
 * order of two rows sharing a name, birth date and contact must not change who is saved.
 */
function passengerRowImportKey(row: ImportedTravellerRow, baseKeyRows: number) {
  const passportNumber = row.passport.number;
  if (canBePassportNumber(passportNumber) && baseKeyRows > 1) {
    return templateImportKey({
      contactNo: row.contactNo,
      dateOfBirth: row.passport.dateOfBirth,
      fullName: row.fullName,
      passportNumber,
    });
  }
  return row.importKey;
}

function readPassengerRow(
  sheet: SheetToRead,
  sheetRow: SheetRow,
  isTicketingTemplate: boolean
): PassengerRowParseResult {
  const { cells: row, raw, sourceRowNumber } = sheetRow;
  const sheetName = sheet.plan.name;
  const id = `${sheetName}:${sourceRowNumber}`;
  if (isUnusedRow(sheet, sheetRow)) {
    return { kind: "empty" };
  }
  const other = notAPerson(sheet, sheetRow);
  if (other) {
    const fullName = passengerFullName(row, sheet.headers) || cellText(raw.find(cellText));
    return {
      kind: "skipped",
      value: { ...other, fullName, id, sourceRowNumber, sourceSheet: sheetName },
    };
  }
  if (isNameAlone(sheet, sheetRow)) {
    return {
      kind: "error",
      value: { id, message: NAME_ALONE_MESSAGE, sourceRowNumber, sourceSheet: sheetName },
    };
  }
  const { headers } = sheet;
  return parsePassengerDataRow({ headers, isTicketingTemplate, row, sheetName, sourceRowNumber });
}

function passengerSheetEntries(opened: OpenedWorkbook): PassengerRowParseResult[] {
  const otherTabs = new PeopleOfOtherTabs();
  return opened.sheets.flatMap((sheet) => {
    const { headingRow, columns, isTemplate, rows } = sheet.plan;
    const isTicketingTemplate = isTemplate
      ? hasTicketingTemplateHeaders(rows[headingRow])
      : !columns.some(({ field }) => field === "willingToGo");
    return sheet.rows.map((sheetRow): PassengerRowParseResult => {
      const entry = readPassengerRow(sheet, sheetRow, isTicketingTemplate);
      if (entry.kind !== "row") {
        return entry;
      }
      const { fullName, id, sourceRowNumber, sourceSheet } = entry.value;
      const reason = otherTabs.reasonFor(entry.value, sheet.plan);
      if (reason) {
        const value = { fullName, id, reason, sourceRowNumber, sourceSheet, status: "Duplicate" };
        return { kind: "skipped", value };
      }
      otherTabs.add(entry.value);
      noteUnreadCells(opened, sheet, sheetRow, entry.value);
      return entry;
    });
  });
}

function baseKeyRowsOf(entries: PassengerRowParseResult[]) {
  const counts = new Map<string, number>();
  for (const parsed of entries) {
    if (parsed.kind === "row") {
      const key = parsed.value.importKey;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function emitPassengerRows(entries: PassengerRowParseResult[]): TravellerWorkbookParseResult {
  const rows: ImportedTravellerRow[] = [];
  const skipped: SpreadsheetSkippedRow[] = [];
  const errors: SpreadsheetImportError[] = [];
  const baseKeyRows = baseKeyRowsOf(entries);
  const seenImportKeys = new Set<string>();
  const seenPassengerKeys = new Set<string>();
  for (const parsed of entries) {
    if (parsed.kind === "empty") {
      continue;
    }
    if (parsed.kind === "error") {
      errors.push(parsed.value);
      continue;
    }
    if (parsed.kind === "skipped") {
      skipped.push(parsed.value);
      continue;
    }
    const parsedRow = parsed.value;
    const baseKey = parsedRow.importKey;
    const importKey = passengerRowImportKey(parsedRow, baseKeyRows.get(baseKey) ?? 0);
    const duplicateKey = duplicatePassengerKey(parsedRow.passport.number, importKey);
    if (seenPassengerKeys.has(duplicateKey) || seenImportKeys.has(importKey)) {
      skipped.push({
        fullName: parsedRow.fullName,
        id: parsedRow.id,
        reason: "Duplicate passenger row already included in this upload.",
        sourceRowNumber: parsedRow.sourceRowNumber,
        sourceSheet: parsedRow.sourceSheet,
        status: "CONFIRMED",
      });
      continue;
    }
    seenPassengerKeys.add(duplicateKey);
    seenImportKeys.add(importKey);
    rows.push(importKey === baseKey ? parsedRow : { ...parsedRow, importKey });
  }
  return { errors, rows, skipped };
}

export const parsePassengerWorkbook = (workbook: WorkbookRows) =>
  rowsOf(readPassengerWorkbook(workbook));

function readPassengerWorkbook(
  workbook: WorkbookRows,
  choices: SheetChoices = {}
): WithReading<TravellerWorkbookParseResult> {
  const opened = openPeopleWorkbook(workbook, {
    choices,
    fields: PASSENGER_FIELDS,
    isPassengerSheet: true,
    rules: {
      hasTemplateHeadings: hasPassengerHeaders,
      preferredTabs: [],
      // Such a sheet says of each person whether they are going.
      readsTogether: ({ rows }) => rows.some(hasOldPassengerHeaders),
    },
  });
  const result = emitPassengerRows(passengerSheetEntries(opened));
  const left = result.skipped.length + result.errors.length;
  const reading = finishedReading(opened, PASSENGER_FIELDS, { left, taken: result.rows.length });
  return { ...result, reading };
}

function isFlightHeaderSlice(row: WorkbookRow, startIndex: number): boolean {
  return FLIGHT_EXPORT_HEADER.every(
    (header, offset) => headerKey(row[startIndex + offset]) === headerKey(header)
  );
}

function findFlightHeaderStart(row: WorkbookRow): number {
  for (let index = 0; index <= row.length - FLIGHT_EXPORT_HEADER.length; index += 1) {
    if (isFlightHeaderSlice(row, index)) {
      return index;
    }
  }
  return -1;
}

function hasAnyValue(row: WorkbookRow): boolean {
  return row.some((cell) => clean(cell));
}

const TIME_CELL_RE = /^\d{1,2}[:.]\d{2}|^\d{3,4}\s*(h|hrs|hours)?$|^\d{1,2}\s*(am|pm)$/i;
const ROUTE_SEPARATOR_RE = /\s*(?:-|–|—|→|>|\/|\bto\b)\s*/i;
const FLIGHT_TIME_OR_PLACE = new Map([
  ["departure", ["departTime", "origin"]],
  ["dep", ["departTime", "origin"]],
  ["arrival", ["arriveTime", "destination"]],
  ["arr", ["arriveTime", "destination"]],
]);

/** "Departure" heads a time in one sheet and a city in another; the cells say which. */
function timeOrPlace(heading: string, cells: WorkbookCellValue[]) {
  const [time = "", place = ""] = FLIGHT_TIME_OR_PLACE.get(headingKey(heading)) ?? [];
  const filled = cells.filter((cell) => cellText(cell));
  const times = filled.filter(
    (cell) => cell instanceof Date || isRuntimeNumber(cell) || TIME_CELL_RE.test(cellText(cell))
  );
  if (filled.length === 0 || (times.length > 0 && times.length < filled.length)) {
    return "";
  }
  return times.length > 0 ? time : place;
}

const FLIGHT_RULES: SheetRules = {
  decide: timeOrPlace,
  fields: FLIGHT_FIELDS,
  hasTemplateHeadings: (row) => findFlightHeaderStart(row) >= 0,
  likely: [
    [/\bdep|\bfrom\b/, "origin"],
    [/\barr|\bto\b/, "destination"],
  ],
  mainFields: new Set(["flightNumber"]),
  missing: (fields) => {
    const isMissing = (id: string) => !fields.has(id);
    if (isMissing("flightNumber")) {
      return "No column with the flight number was recognised. Say which one it is.";
    }
    return isMissing("date")
      ? "No column with the date of the flight was recognised. Say which one it is."
      : "";
  },
  preferredTabs: [],
  // Each tab holds the flights of one group.
  readsTogether: () => true,
  unclear: new Set(FLIGHT_TIME_OR_PLACE.keys()),
};

const isTravelBatchRow = (row: WorkbookRow) => headerKey(row[0]) === headerKey("Travel Batch");

/** The rows of a tab under the flight sheet's own headings, one group for each time it has headings. */
function flightRows(
  plan: TabPlan,
  unread: UnreadCells
): Pick<SheetRow, "cells" | "sourceRowNumber">[] {
  if (plan.isTemplate) {
    return plan.rows.map((cells, row) => ({ cells, sourceRowNumber: row + 1 }));
  }
  const columnOf = new Map(plan.columns.map(({ field, index }) => [field, index] as const));
  const before = plan.rows.slice(0, Math.max(plan.headingRow, 0)).filter(isTravelBatchRow);
  const heading = { cells: [...FLIGHT_EXPORT_HEADER], sourceRowNumber: plan.sourceHeadingRow };
  const body = dataRows(plan).map(({ raw, sourceRowNumber }) => {
    if (isTravelBatchRow(raw)) {
      return { cells: raw, sourceRowNumber };
    }
    const headed = plan.columns.filter(({ field, heading: text }) => field && text);
    if (headed.every(({ heading: text, index }) => headingKey(raw[index]) === headingKey(text))) {
      return { ...heading, sourceRowNumber };
    }
    const read = (field: string): WorkbookCellValue => {
      const column = columnOf.get(field);
      return column === undefined ? "" : raw[column];
    };
    const route = cellText(read("route"));
    const places = route.split(ROUTE_SEPARATOR_RE).filter(Boolean);
    const [from = "", to = ""] = places.length === 2 ? places : [];
    if (route && !from) {
      unread.add("route", plan.name, sourceRowNumber, route);
    }
    const cells = FLIGHT_FIELDS.slice(0, FLIGHT_EXPORT_HEADER.length).map(({ id }) => read(id));
    cells[4] ||= from;
    cells[6] ||= to;
    return { cells, sourceRowNumber };
  });
  return [
    ...before.map((cells) => ({ cells, sourceRowNumber: plan.sourceHeadingRow })),
    heading,
    ...body,
  ];
}

/** One flight of a group; its key keeps a repeated import on the same saved flight. */
function flightSegment(
  {
    groupIndex,
    headerStart: start,
    rowCount: segmentIndex,
    sourceSheet,
  }: MutableImportedFlightGroup,
  { cells: row, sourceRowNumber }: Pick<SheetRow, "cells" | "sourceRowNumber">
): ImportedFlightSegment {
  const dateLabel = clean(row[start]);
  const flightNumber = clean(row[start + 2]);
  const origin = clean(row[start + 4]);
  const destination = clean(row[start + 6]);
  return {
    airline: clean(row[start + 1]),
    arriveTime: formatTime(row[start + 5]),
    dateLabel,
    departTime: formatTime(row[start + 3]),
    destination,
    duration: formatDuration(row[start + 7]),
    flightNumber,
    id: `${sourceSheet}:${groupIndex + 1}:${segmentIndex + 1}`,
    importKey: [
      normalizedKey(sourceSheet),
      groupIndex,
      segmentIndex,
      normalizedKey(flightNumber),
      normalizedKey(dateLabel),
      normalizedKey(origin),
      normalizedKey(destination),
    ].join("|"),
    origin,
    segmentIndex,
    sourceGroupIndex: groupIndex,
    sourceRowNumber,
    sourceSheet,
    transit: formatDuration(row[start + 8]),
  };
}

const flightCode = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** "12-Jun-2031" and "2031-06-12" are one day. A day without a year is compared as it is written. */
function flightDay(label: string) {
  const date = normalizeImportedDate(label);
  return ISO_DATE_RE.test(date) ? date : flightCode(label);
}

/** What a flight saves beside the number, day and places that make it that flight. */
const FLIGHT_DETAILS = ["airline", "departTime", "arriveTime", "duration", "transit"] as const;
type FlightDetail = (typeof FLIGHT_DETAILS)[number];

const detailText = (segment: ImportedFlightSegment, field: FlightDetail) =>
  NO_DETAIL_RE.test(segment[field]) ? "" : segment[field].toLowerCase().replace(/\s/g, "");
/** An empty cell, or the dash our own export writes for one. */
const NO_DETAIL_RE = /^[-–—\s]*$/;

const otherDetails = (left: ImportedFlightSegment, right: ImportedFlightSegment) =>
  FLIGHT_DETAILS.filter((field) => detailText(left, field) !== detailText(right, field));

/**
 * One flight number on one day between the same two places is one flight, however it is typed. Without
 * a day or a number ("-" until it is known), only a row that says all the same is.
 */
function isSameFlight(left: ImportedFlightSegment, right: ImportedFlightSegment) {
  const day = flightDay(left.dateLabel);
  const number = flightCode(left.flightNumber);
  return (
    number === flightCode(right.flightNumber) &&
    day === flightDay(right.dateLabel) &&
    flightCode(left.origin) === flightCode(right.origin) &&
    flightCode(left.destination) === flightCode(right.destination) &&
    ((day !== "" && number !== "") || otherDetails(left, right).length === 0)
  );
}

const FLIGHT_LABELS = new Map(FLIGHT_FIELDS.map(({ id, label }) => [id, label.toLowerCase()]));
const detailsInWords = (segment: ImportedFlightSegment, fields: readonly FlightDetail[]) =>
  fields.map((field) => `${FLIGHT_LABELS.get(field)} ${segment[field]}`).join(", ");

/** Gives the flight what only its repeated row has, and says what became of every other word there. */
function mergeRepeated(first: ImportedFlightSegment, again: ImportedFlightSegment) {
  const other = otherDetails(first, again).filter((field) => detailText(again, field));
  const added = other.filter((field) => !detailText(first, field));
  const differs = other.filter((field) => detailText(first, field));
  const { dateLabel, flightNumber, sourceRowNumber: row } = first;
  const flight = [flightNumber, dateLabel].filter(Boolean).join(" on ");
  const message = [
    `${flight} is already in row ${row}, so it is added once.`,
    added.length > 0 ? `Taken from this row: ${detailsInWords(again, added)}.` : "",
    differs.length > 0
      ? `The rows differ. Used: ${detailsInWords(first, differs)}. Left out: ${detailsInWords(again, differs)}. If this row is right, take row ${row} out of the file.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const { id, sourceRowNumber, sourceSheet } = again;
  return {
    merged: { ...first, ...Object.fromEntries(added.map((field) => [field, again[field]])) },
    repeated: { id, message, sourceRowNumber, sourceSheet } satisfies SpreadsheetImportError,
  };
}

/** Adds the row's flight to its group, or joins it to the same flight that the group has already. */
function addFlight(
  group: MutableImportedFlightGroup,
  row: Parameters<typeof flightSegment>[1],
  repeated: SpreadsheetImportError[]
) {
  const segment = flightSegment(group, row);
  const at = group.segments.findIndex((earlier) => isSameFlight(earlier, segment));
  group.rowCount += 1;
  if (at < 0) {
    group.segments.push(segment);
  } else {
    const joined = mergeRepeated(group.segments[at], segment);
    group.segments[at] = joined.merged;
    repeated.push(joined.repeated);
  }
}

/** The flights of one tab. Each time the headings stand in it, a new group starts. */
function flightGroupsOf(
  plan: TabPlan,
  unread: UnreadCells,
  { errors, repeated }: Pick<FlightWorkbookParseResult, "errors" | "repeated">
): ImportedFlightGroup[] {
  const sourceSheet = plan.name;
  const groups: MutableImportedFlightGroup[] = [];
  let current: MutableImportedFlightGroup | undefined;
  let pendingTravelBatchReference = "";
  for (const flightRow of flightRows(plan, unread)) {
    const { cells: row, sourceRowNumber } = flightRow;
    if (isTravelBatchRow(row)) {
      pendingTravelBatchReference = clean(row[1]);
      continue;
    }
    const headerStart = findFlightHeaderStart(row);
    if (headerStart >= 0) {
      const groupIndex = groups.length;
      current = {
        groupIndex,
        headerStart,
        id: `${sourceSheet}:${groupIndex + 1}`,
        name: `${sourceSheet} itinerary ${groupIndex + 1}`,
        rowCount: 0,
        segments: [],
        sourceSheet,
        travelBatchReference: pendingTravelBatchReference || undefined,
      };
      pendingTravelBatchReference = "";
      groups.push(current);
    } else if (!hasAnyValue(row)) {
      current = undefined;
    } else if (current) {
      const [date, airline, flightNumber] = row.slice(current.headerStart).map(clean);
      if (flightNumber) {
        addFlight(current, flightRow, repeated);
      } else if (date || airline) {
        errors.push({
          id: `${sourceSheet}:${sourceRowNumber}`,
          message: "Flight row is missing Flight No.",
          sourceRowNumber,
          sourceSheet,
        });
      }
    }
  }
  return groups.flatMap(({ headerStart: _headerStart, rowCount: _rowCount, ...group }) =>
    group.segments.length > 0 ? [group] : []
  );
}

function readFlightWorkbook(
  workbook: WorkbookRows,
  choices: SheetChoices = {}
): WithReading<FlightWorkbookParseResult> {
  const plans = planTabs(workbook, FLIGHT_RULES, choices);
  const waits = isWaiting(plans);
  const unread = new UnreadCells();
  const errors: SpreadsheetImportError[] = [];
  const repeated: SpreadsheetImportError[] = [];
  const groups = waits
    ? []
    : plans.flatMap((plan) =>
        plan.isRead ? flightGroupsOf(plan, unread, { errors, repeated }) : []
      );
  const opened: OpenedWorkbook = {
    oddDates: new UnreadCells(),
    reading: {
      dayOrderExample: "",
      fields: FLIGHT_FIELDS.map(({ id, label }) => ({ id, label })),
      notes: [],
      problem: workbookProblem(plans, waits, "flight"),
      tabs: plans.map(shownTab),
    },
    sheets: [],
    unread,
  };
  const read = { left: errors.length, taken: groups.length };
  return { errors, groups, reading: finishedReading(opened, FLIGHT_FIELDS, read), repeated };
}

export function parseFlightWorkbook(workbook: WorkbookRows): FlightWorkbookParseResult {
  const { errors, groups, repeated } = readFlightWorkbook(workbook);
  return { errors, groups, repeated };
}
