import {
  parseIsoCalendarDate,
  parseNamedCalendarDate,
  parseNumericDmyCalendarDate,
  parseNumericYmdCalendarDate,
} from "@convex/crm/referenceTimePolicy";
import { isRuntimeNumber } from "../runtimeValues";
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
};

export interface FlightWorkbookParseResult {
  errors: SpreadsheetImportError[];
  groups: ImportedFlightGroup[];
}

interface TemplateRowBaseInput {
  headers: HeaderMap;
  importKind: Exclude<ImportKind, "passenger">;
  row: WorkbookRow;
  sheetName: string;
  sourceRowNumber: number;
}

// People on a tab like "Late Dropouts" are not travelling, so it is never read by itself. A tab such
// as "Final excl dropouts" is the list of those who are, so the whole name has to fit.
const DROPPED_OUT_SHEET =
  /^(?!(?:after|excl|final|no|non|post|without)\b)(?:[a-z]+[\s_-]+)?(?:drop[\s_-]*(?:ped[\s_-]*)?outs?|cancel(?:led|lations?)|not[\s_-]+travell?ing)(?:[\s_-]+list)?$/i;

interface TemplateWorkbookOptions {
  importKind: Exclude<ImportKind, "passenger">;
  /** Tabs with this heading are all read. Without one, only the first tab that fits is, so a second
   * list of the same people is not added. */
  markerHeader?: string;
  preferredSheetNames: string[];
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

function headerKey(value: WorkbookCellValue): string {
  return clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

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

function getByHeader(row: WorkbookRow, headers: HeaderMap, names: string[]): WorkbookCellValue {
  for (const name of names) {
    const index = headers.get(headerKey(name));
    if (index !== undefined) {
      return row[index];
    }
  }
  return "";
}

function sheetRows(rowArrays: WorkbookRow[] | undefined): WorkbookRow[] {
  return rowArrays ?? [];
}

export async function parsePassengerWorkbookFile(
  file: File
): Promise<TravellerWorkbookParseResult> {
  return parsePassengerWorkbook(await workbookRowsFromFile(file));
}

export async function parseFlightWorkbookFile(file: File): Promise<FlightWorkbookParseResult> {
  return parseFlightWorkbook(await workbookRowsFromFile(file));
}

export async function parseTravellerMasterWorkbookFile(
  file: File
): Promise<TravellerWorkbookParseResult> {
  return parseTravellerMasterWorkbook(await workbookRowsFromFile(file));
}

export async function parseRoomingWorkbookFile(file: File): Promise<TravellerWorkbookParseResult> {
  return parseRoomingWorkbook(await workbookRowsFromFile(file));
}

export async function parsePassportWorkbookFile(file: File): Promise<TravellerWorkbookParseResult> {
  return parsePassportWorkbook(await workbookRowsFromFile(file));
}

export async function parseVisaWorkbookFile(file: File): Promise<TravellerWorkbookParseResult> {
  return parseVisaWorkbook(await workbookRowsFromFile(file));
}

function formatDateObject(value: Date): string {
  return [
    String(value.getUTCFullYear()).padStart(4, "0"),
    String(value.getUTCMonth() + 1).padStart(2, "0"),
    String(value.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

export function normalizeFoodPreference(value: WorkbookCellValue): string {
  const key = headerKey(value);
  if (!key) {
    return "Veg";
  }
  if (key.includes("nonveg") || key.includes("nonvegetarian")) {
    return "Non-Veg";
  }
  if (key.includes("jain")) {
    return "Jain";
  }
  if (key.includes("vegan")) {
    return "Vegan";
  }
  return "Veg";
}

export function normalizeRoomType(value: WorkbookCellValue, fallback = "Twin"): string {
  const key = headerKey(value);
  if (!key) {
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
  if (key.includes("twin")) {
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

export function normalizeVisaStatus(value: WorkbookCellValue): string {
  const key = headerKey(value);
  if (!key) {
    return "";
  }
  if (key.includes("notrequired")) {
    return "Not Required";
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

export function normalizeImportedDate(value: WorkbookCellValue): string {
  if (value instanceof Date) {
    return formatDateObject(value);
  }
  if (isRuntimeNumber(value)) {
    const parsed = parseExcelDateCode(value);
    if (parsed) {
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
  // padded/unpadded ISO or numeric YMD, numeric DMY (two-digit years stay 20xx), then named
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
  return [normalizedKey(fullName), normalizeImportedDate(dateOfBirth), normalizedKey(contactNo)]
    .filter(Boolean)
    .join("|");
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
  return passportNumber ? "Received" : undefined;
}

/** A blank cell says nothing about the food; the normalizer would read it as Veg. */
function foodPreferenceFromCell(value: WorkbookCellValue): string | undefined {
  return clean(value) ? normalizeFoodPreference(value) : undefined;
}

function templateImportKey({
  contactNo,
  dateOfBirth,
  fullName,
  passportNumber,
}: TemplateImportKeyInput): string {
  if (passportNumber) {
    return `passport:${passportNumber.toUpperCase()}`;
  }
  return passengerImportKey({ contactNo, dateOfBirth, fullName });
}

const TRAVEL_BATCH_HEADER_NAMES = ["Travel Batch", "Travel Batch Reference", "Batch Reference"];

/** Parent/Guardian columns (ADR 0018); a minor is linked to up to two matching adults. */
const GUARDIAN_NAME_HEADERS = [
  "Parent/Guardian",
  "Parent/Guardian Name",
  "Parent/Guardian 1",
  "Parent or Guardian",
  "Guardian",
  "Guardian Name",
  "Guardian 1",
  "Guardian 1 Name",
  "Parent",
  "Parent Name",
  "Parent 1",
  "Parent 1 Name",
  "Travelling with",
  "Traveling with",
  "Accompanied by",
];
const GUARDIAN_CONTACT_HEADERS = [
  "Parent/Guardian Contact",
  "Parent/Guardian Contact No",
  "Parent/Guardian Phone",
  "Parent/Guardian Email",
  "Guardian Contact",
  "Guardian Contact No",
  "Guardian Contact Number",
  "Guardian Mobile",
  "Guardian Phone",
  "Guardian Email",
  "Guardian 1 Contact",
  "Guardian 1 Mobile",
  "Guardian 1 Phone",
  "Guardian 1 Email",
  "Parent Contact",
  "Parent Contact No",
  "Parent Mobile",
  "Parent Phone",
  "Parent Email",
  "Parent 1 Contact",
  "Parent 1 Mobile",
  "Parent 1 Phone",
  "Parent 1 Email",
];
const SECOND_GUARDIAN_NAME_HEADERS = [
  "Parent/Guardian 2",
  "Parent/Guardian 2 Name",
  "Guardian 2",
  "Guardian 2 Name",
  "Parent 2",
  "Parent 2 Name",
  "Second Guardian",
  "Second Parent",
];
const SECOND_GUARDIAN_CONTACT_HEADERS = [
  "Parent/Guardian 2 Contact",
  "Parent/Guardian 2 Phone",
  "Parent/Guardian 2 Email",
  "Guardian 2 Contact",
  "Guardian 2 Contact No",
  "Guardian 2 Mobile",
  "Guardian 2 Phone",
  "Guardian 2 Email",
  "Parent 2 Contact",
  "Parent 2 Contact No",
  "Parent 2 Mobile",
  "Parent 2 Phone",
  "Parent 2 Email",
];
const MINOR_HEADERS = [
  "Minor",
  "Is Minor",
  "Minor (Y/N)",
  "Minor Yes/No",
  "Adult/Minor",
  "Adult/Child",
];
const AGE_HEADERS = ["Age", "Age (years)", "Age at travel"];
const MINOR_VALUES = new Set(["1", "child", "minor", "true", "y", "yes"]);
const ADULT_VALUES = new Set(["0", "adult", "false", "n", "no"]);
/** Operations' "Parental consent received" mark on a minor (ADR 0018). */
const PARENTAL_CONSENT_HEADERS = [
  "Parental consent",
  "Parental consent received",
  "Parent consent",
  "Guardian consent",
  "Consent received",
];
const CONSENT_RECEIVED_VALUES = new Set(["1", "received", "true", "y", "yes"]);
const CONSENT_PENDING_VALUES = new Set(["0", "false", "n", "no", "notreceived", "pending"]);
const WHOLE_NUMBER_RE = /^\d{1,3}$/;
/** One cell may name two guardians: "Meera Iyer & Ravi Iyer", "... and ...", ".../...". */
const GUARDIAN_NAME_SEPARATOR_RE = /\s*(?:&|\/|\band\b)\s*/i;
const GUARDIAN_CONTACT_SEPARATOR_RE = /\s*[&/,;]\s*/;

function firstHeaderIndex(headers: HeaderMap, names: string[]): number | undefined {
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
  return clean(value)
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
  const nameIndex = firstHeaderIndex(headers, GUARDIAN_NAME_HEADERS);
  const secondNameIndex = firstHeaderIndex(headers, SECOND_GUARDIAN_NAME_HEADERS);
  if (nameIndex !== undefined || secondNameIndex !== undefined) {
    fields.guardians = [
      ...guardiansFromColumns(row, nameIndex, firstHeaderIndex(headers, GUARDIAN_CONTACT_HEADERS)),
      ...guardiansFromColumns(
        row,
        secondNameIndex,
        firstHeaderIndex(headers, SECOND_GUARDIAN_CONTACT_HEADERS)
      ),
    ];
  }
  const minorIndex = firstHeaderIndex(headers, MINOR_HEADERS);
  const minorStatus = minorIndex === undefined ? undefined : minorStatusFromCell(row[minorIndex]);
  if (minorStatus) {
    fields.minorStatus = minorStatus;
  }
  const ageIndex = firstHeaderIndex(headers, AGE_HEADERS);
  const ageYears = ageIndex === undefined ? undefined : ageFromCell(row[ageIndex]);
  if (ageYears !== undefined) {
    fields.ageYears = ageYears;
  }
  const consentIndex = firstHeaderIndex(headers, PARENTAL_CONSENT_HEADERS);
  const consent =
    consentIndex === undefined ? undefined : parentalConsentFromCell(row[consentIndex]);
  if (consent !== undefined) {
    fields.parentalConsentReceived = consent;
  }
  return fields;
}

function travelBatchHeaderIndex(headers: HeaderMap): number | undefined {
  for (const name of TRAVEL_BATCH_HEADER_NAMES) {
    const index = headers.get(headerKey(name));
    if (index !== undefined) {
      return index;
    }
  }
}

function travelBatchReferenceFromRow(row: WorkbookRow, headers: HeaderMap): string | undefined {
  const index = travelBatchHeaderIndex(headers);
  if (index === undefined) {
    return;
  }
  return clean(row[index]);
}

function templateRowBase({
  headers,
  importKind,
  row,
  sheetName,
  sourceRowNumber,
}: TemplateRowBaseInput): ImportedTravellerRow {
  const fullName = fullNameFromTemplateRow(row, headers);
  const nameParts = templateNameParts(row, headers);
  const dateOfBirth = normalizeImportedDate(
    getByHeader(row, headers, ["Date of Birth As per passport", "Date of Birth", "DOB"])
  );
  const contactNo = clean(
    getByHeader(row, headers, ["Contact Number", "Contact No.", "Contact No", "Mobile", "Phone"])
  );
  const passportNumber = clean(
    getByHeader(row, headers, ["Passport Number", "Passport no", "Passport No.", "Passport no "])
  );
  const passportIssueDate = normalizeImportedDate(
    getByHeader(row, headers, ["Passport Issue date", "Passport Issus date", "Passport Issue Date"])
  );
  const passportExpiryDate = normalizeImportedDate(
    getByHeader(row, headers, [
      "Passport expiry date",
      "Passport Exp",
      "Passport Expiry",
      "Passport Expiry Date",
    ])
  );
  const validForTravel = isPassportValidForTravel(
    getByHeader(row, headers, ["PP Valid for Travel Yes /No", "PP Valid for Travel Yes/No"])
  );
  const remarks = clean(
    getByHeader(row, headers, [
      "REMARKS",
      "Remarks",
      "REMARKS:  Expiry PP / Under Renewal",
      "Remarks ",
    ])
  );
  const roomType =
    normalizeRoomType(
      getByHeader(row, headers, ["ROOMING Category", "Rooming Category", "Room Type"]),
      ""
    ) || undefined;
  const visaStatus = normalizeVisaStatus(
    getByHeader(row, headers, ["Status Of Visa", "Visa Status", "Status"])
  );

  return {
    ...guardianFieldsFromRow(row, headers),
    biometricAppointmentDate: normalizeImportedDate(
      getByHeader(row, headers, ["Date of Appointmemt ", "Date of Appointment", "Appointment Date"])
    ),
    contactNo,
    foodPreference: foodPreferenceFromCell(
      getByHeader(row, headers, ["Meal", "Meal Preference", "Food Preference"])
    ),
    fullName,
    gender: normalizeTravellerGender(getByHeader(row, headers, ["Gender"])),
    givenName: nameParts.givenName,
    hotelAllocation: importKind === "rooming" ? roomType : undefined,
    id: `${sheetName}:${sourceRowNumber}`,
    importKey: templateImportKey({ contactNo, dateOfBirth, fullName, passportNumber }),
    importKind,
    passport: {
      dateOfBirth,
      expiryDate: passportExpiryDate,
      issueDate: passportIssueDate,
      number: passportNumber,
    },
    passportStatus: passportStatusFromValidity(validForTravel, passportNumber),
    paymentType:
      normalizePaymentType(
        getByHeader(row, headers, ["Company paid/ Self Paid", "Payment Type"]),
        ""
      ) || undefined,
    roomType,
    sourceDealerCode: clean(getByHeader(row, headers, ["Branch Code", "Code", "Dealer Code"])),
    sourceDealerName: clean(getByHeader(row, headers, ["Dealer Name", "Name"])),
    sourceDescription: clean(getByHeader(row, headers, ["Branch", "Branch "])),
    sourceRowNumber,
    sourceRsoName: clean(getByHeader(row, headers, ["Airlines", "Airline"])),
    sourceSheet: sheetName,
    sourceSoName: clean(getByHeader(row, headers, ["Base Location", "Base"])),
    specialRequests: remarks,
    surname: nameParts.surname,
    travelBatchReference: travelBatchReferenceFromRow(row, headers),
    travelHub: clean(getByHeader(row, headers, ["Hub", "Travel Hub"])),
    visaNotes: clean(getByHeader(row, headers, ["Remarks ", "Visa Remarks", "Notes"])),
    visaRequired: visaStatus ? visaStatus !== "Not Required" : undefined,
    visaStatus: visaStatus || undefined,
  };
}

function hasTemplateHeaders(row: WorkbookRow, requiredHeaders: string[]): boolean {
  const headerSet = new Set(row.map(headerKey));
  return requiredHeaders.every((header) => headerSet.has(headerKey(header)));
}

function findRowIndex(rows: WorkbookRow[], predicate: (row: WorkbookRow) => boolean): number {
  for (let index = 0; index < rows.length; index += 1) {
    if (predicate(rows[index])) {
      return index;
    }
  }
  return -1;
}

function parseTemplateWorkbook(
  workbook: WorkbookRows,
  { importKind, markerHeader, preferredSheetNames, requiredHeaders }: TemplateWorkbookOptions
): TravellerWorkbookParseResult {
  const hasHeaders = (sheetName: string, extraHeaders: string[]) =>
    findRowIndex(sheetRows(workbook.Sheets[sheetName] ?? []), (row) =>
      hasTemplateHeaders(row, [...requiredHeaders, ...extraHeaders])
    ) >= 0;
  const rows: ImportedTravellerRow[] = [];
  const skipped: SpreadsheetSkippedRow[] = [];
  const errors: SpreadsheetImportError[] = [];
  const seenPassengerKeys = new Set<string>();
  const preferred = new Set<string>(preferredSheetNames.map(headerKey));
  const matchingSheetNames = workbook.SheetNames.filter((sheetName) =>
    preferred.has(headerKey(sheetName))
  );
  const candidateSheetNames =
    matchingSheetNames.length > 0
      ? matchingSheetNames
      : workbook.SheetNames.filter((sheetName) => !DROPPED_OUT_SHEET.test(sheetName.trim()));
  const markedSheetNames = markerHeader
    ? candidateSheetNames.filter((sheetName) => hasHeaders(sheetName, [markerHeader]))
    : candidateSheetNames;
  const sheetNames =
    markedSheetNames.length > 0
      ? markedSheetNames
      : candidateSheetNames.filter((sheetName) => hasHeaders(sheetName, [])).slice(0, 1);

  for (const sheetName of sheetNames) {
    const rawRows = sheetRows(workbook.Sheets[sheetName] ?? []);
    const headerIndex = findRowIndex(rawRows, (row) => hasTemplateHeaders(row, requiredHeaders));
    if (headerIndex < 0) {
      continue;
    }

    const headers = rowToHeaderMap(rawRows[headerIndex]);
    rawRows.slice(headerIndex + 1).forEach((row, offset) => {
      const sourceRowNumber = headerIndex + offset + 2;
      if (!hasAnyValue(row)) {
        return;
      }
      const parsed = templateRowBase({ headers, importKind, row, sheetName, sourceRowNumber });
      if (!parsed.fullName) {
        errors.push({
          id: parsed.id,
          message: "Row is missing SURNAME/GIVEN NAME or passenger name.",
          sourceRowNumber,
          sourceSheet: sheetName,
        });
        return;
      }

      const duplicateKey = parsed.passport.number
        ? `passport:${parsed.passport.number.toUpperCase()}`
        : `row:${parsed.importKey}`;
      if (seenPassengerKeys.has(duplicateKey)) {
        skipped.push({
          fullName: parsed.fullName,
          id: parsed.id,
          reason: "Duplicate passenger row already included in this upload.",
          sourceRowNumber,
          sourceSheet: sheetName,
          status: "Duplicate",
        });
        return;
      }
      seenPassengerKeys.add(duplicateKey);
      rows.push(parsed);
    });
  }

  return { errors, rows, skipped };
}

export function parseRoomingWorkbook(workbook: WorkbookRows): TravellerWorkbookParseResult {
  return parseTemplateWorkbook(workbook, {
    importKind: "rooming",
    preferredSheetNames: ["Rooming"],
    requiredHeaders: ["SURNAME", "GIVEN NAME", "ROOMING Category"],
  });
}

export function parseTravellerMasterWorkbook(workbook: WorkbookRows): TravellerWorkbookParseResult {
  return parseTemplateWorkbook(workbook, {
    importKind: "traveller",
    markerHeader: "Dealer Name",
    preferredSheetNames: ["Master list"],
    requiredHeaders: ["SURNAME", "GIVEN NAME"],
  });
}

export function parsePassportWorkbook(workbook: WorkbookRows): TravellerWorkbookParseResult {
  return parseTemplateWorkbook(workbook, {
    importKind: "passport",
    preferredSheetNames: ["Passport"],
    requiredHeaders: ["SURNAME", "GIVEN NAME", "Passport Number"],
  });
}

export function parseVisaWorkbook(workbook: WorkbookRows): TravellerWorkbookParseResult {
  return parseTemplateWorkbook(workbook, {
    importKind: "visa",
    preferredSheetNames: ["Visa"],
    requiredHeaders: ["SURNAME", "GIVEN NAME", "Status Of Visa"],
  });
}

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
  return passportNumber ? `passport:${passportNumber.toUpperCase()}` : `row:${importKey}`;
}

function parsePassengerDataRow({
  headers,
  isTicketingTemplate,
  row,
  sheetName,
  sourceRowNumber,
}: PassengerRowParseInput): PassengerRowParseResult {
  const status = isTicketingTemplate
    ? "CONFIRMED"
    : clean(getByHeader(row, headers, ["WILLING TO GO", "Status"])).toUpperCase();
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

  const dateOfBirth = normalizeImportedDate(getByHeader(row, headers, ["Date of Birth", "DOB"]));
  const contactNo = clean(
    getByHeader(row, headers, ["Contact No.", "Contact No", "Mobile", "Phone"])
  );
  const passportNumber = clean(
    getByHeader(row, headers, ["Passport no", "Passport no ", "Passport No.", "Passport Number"])
  );
  const passportExpiryDate = normalizeImportedDate(
    getByHeader(row, headers, ["Passport Exp", "Passport Expiry", "Passport Expiry Date"])
  );
  const passportIssueDate = normalizeImportedDate(
    getByHeader(row, headers, [
      "Passport Issus date",
      "Passport Issue Date",
      "Passport Issued Date",
    ])
  );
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
      foodPreference: foodPreferenceFromCell(
        getByHeader(row, headers, ["Meal Preference", "Food Preference"])
      ),
      fullName,
      gender: normalizeTravellerGender(getByHeader(row, headers, ["Gender"])),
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
      passportStatus: passportNumber ? "Received" : undefined,
      sourceDealerCode: clean(getByHeader(row, headers, ["Code", "Dealer Code"])),
      sourceDealerName: clean(getByHeader(row, headers, ["Name", "Dealer Name"])),
      sourceDescription: clean(getByHeader(row, headers, ["Description"])),
      sourceGroup: clean(getByHeader(row, headers, ["GROUP", "Group"])),
      sourceRowNumber,
      sourceRsoName: clean(getByHeader(row, headers, ["RSO Name"])),
      sourceSheet: sheetName,
      sourceSoName: clean(getByHeader(row, headers, ["SO Name"])),
      specialRequests: clean(getByHeader(row, headers, ["REMARKS", "REMARKS 2", "Remarks"])),
      surname: nameParts.surname,
      ticketing,
      travelBatchReference: travelBatchReferenceFromRow(row, headers),
      travelHub: clean(getByHeader(row, headers, ["Boarding Airport", "Travel Hub"])),
    },
  };
}

/**
 * Two people of one name with different passport numbers must not share an import key, and the
 * order of two rows sharing a name, birth date and contact must not change who is saved.
 */
function passengerRowImportKey(row: ImportedTravellerRow, baseKeyRows: number) {
  const passportNumber = row.passport.number;
  if (passportNumber && baseKeyRows > 1) {
    return templateImportKey({
      contactNo: row.contactNo,
      dateOfBirth: row.passport.dateOfBirth,
      fullName: row.fullName,
      passportNumber,
    });
  }
  return row.importKey;
}

function passengerSheetEntries(workbook: WorkbookRows): PassengerRowParseResult[] {
  const entries: PassengerRowParseResult[] = [];
  for (const sheetName of workbook.SheetNames) {
    const rawRows = sheetRows(workbook.Sheets[sheetName] ?? []);
    const headerIndex = findRowIndex(rawRows, hasPassengerHeaders);
    if (headerIndex < 0) {
      continue;
    }
    const isTicketingTemplate = hasTicketingTemplateHeaders(rawRows[headerIndex]);
    const headers = rowToHeaderMap(rawRows[headerIndex]);
    rawRows.slice(headerIndex + 1).forEach((row, offset) => {
      entries.push(
        parsePassengerDataRow({
          headers,
          isTicketingTemplate,
          row,
          sheetName,
          sourceRowNumber: headerIndex + offset + 2,
        })
      );
    });
  }
  return entries;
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

export function parsePassengerWorkbook(workbook: WorkbookRows): TravellerWorkbookParseResult {
  return emitPassengerRows(passengerSheetEntries(workbook));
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

export function parseFlightWorkbook(workbook: WorkbookRows): FlightWorkbookParseResult {
  const groups: MutableImportedFlightGroup[] = [];
  const errors: SpreadsheetImportError[] = [];

  for (const sheetName of workbook.SheetNames) {
    const rawRows = sheetRows(workbook.Sheets[sheetName] ?? []);
    let current: MutableImportedFlightGroup | null = null;
    let groupIndex = 0;
    let pendingTravelBatchReference = "";

    rawRows.forEach((row, rowIndex) => {
      if (headerKey(clean(row[0])) === headerKey("Travel Batch")) {
        pendingTravelBatchReference = clean(row[1]);
        return;
      }

      const headerStart = findFlightHeaderStart(row);
      if (headerStart >= 0) {
        current = {
          groupIndex,
          headerStart,
          id: `${sheetName}:${groupIndex + 1}`,
          name: `${sheetName} itinerary ${groupIndex + 1}`,
          segments: [],
          sourceSheet: sheetName,
          travelBatchReference: pendingTravelBatchReference || undefined,
        };
        pendingTravelBatchReference = "";
        groups.push(current);
        groupIndex += 1;
        return;
      }

      if (!current) {
        return;
      }
      if (!hasAnyValue(row)) {
        current = null;
        return;
      }

      const start = current.headerStart;
      const dateLabel = clean(row[start]);
      const airline = clean(row[start + 1]);
      const flightNumber = clean(row[start + 2]);
      const sourceRowNumber = rowIndex + 1;

      if (!(dateLabel || airline || flightNumber)) {
        return;
      }
      if (!flightNumber) {
        errors.push({
          id: `${sheetName}:${sourceRowNumber}`,
          message: "Flight row is missing Flight No.",
          sourceRowNumber,
          sourceSheet: sheetName,
        });
        return;
      }

      const segmentIndex = current.segments.length;
      const origin = clean(row[start + 4]);
      const destination = clean(row[start + 6]);
      current.segments.push({
        airline,
        arriveTime: formatTime(row[start + 5]),
        dateLabel,
        departTime: formatTime(row[start + 3]),
        destination,
        duration: formatDuration(row[start + 7]),
        flightNumber,
        id: `${sheetName}:${current.groupIndex + 1}:${segmentIndex + 1}`,
        importKey: [
          normalizedKey(sheetName),
          current.groupIndex,
          segmentIndex,
          normalizedKey(flightNumber),
          normalizedKey(dateLabel),
          normalizedKey(origin),
          normalizedKey(destination),
        ].join("|"),
        origin,
        segmentIndex,
        sourceGroupIndex: current.groupIndex,
        sourceRowNumber,
        sourceSheet: sheetName,
        transit: formatDuration(row[start + 8]),
      });
    });
  }

  return {
    errors,
    groups: groups.flatMap(({ headerStart: _headerStart, ...group }) =>
      group.segments.length > 0 ? [group] : []
    ),
  };
}
