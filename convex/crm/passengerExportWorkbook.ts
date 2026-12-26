import ExcelJS from "exceljs";
import type {
  PassengerExportKind,
  PassengerExportRow,
  PassengerExportRowValues,
} from "../../src/lib/portal/passengerExportContract";
import {
  PASSENGER_EXPORT_HEADERS,
  PASSPORT_EXPORT_HEADERS,
  ROOMING_EXPORT_HEADERS,
  SPREADSHEET_MONTHS,
  TRAVELLER_MASTER_EXPORT_HEADERS,
  VISA_EXPORT_HEADERS,
} from "../../src/lib/portal/passengerSpreadsheetHeaders";
import { hasOwnKey, type RuntimeValue } from "../lib/runtimeValues";
import { classifyPassportExpiryUrgency } from "./passportExpiry";
import { isCalendarDate } from "./referenceTimePolicy";

const WHITESPACE_PATTERN = /\s+/;

function date(value: RuntimeValue) {
  const text = String(value ?? "");
  if (!isCalendarDate(text)) {
    return text;
  }
  const [year, month, day] = text.split("-");
  return `${day}-${SPREADSHEET_MONTHS[Number(month) - 1]}-${year}`;
}

function gender(value: RuntimeValue) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  if (normalized.startsWith("m")) {
    return "MALE";
  }
  if (normalized.startsWith("f")) {
    return "FEMALE";
  }
  return String(value ?? "");
}

function food(value: RuntimeValue) {
  if (value === "Non-Veg") {
    return "NON VEG";
  }
  if (value === "Jain") {
    return "JAIN";
  }
  if (value === "Vegan") {
    return "VEGAN";
  }
  return "VEG";
}

function names(row: PassengerExportRow, surnameFirst = false) {
  if (row.surname || row.givenName) {
    return { givenName: row.givenName || row.fullName || "", surname: row.surname || "" };
  }
  const parts = String(row.fullName ?? "")
    .trim()
    .split(WHITESPACE_PATTERN)
    .filter(Boolean);
  if (parts.length <= 1) {
    return { givenName: parts[0] || "", surname: "" };
  }
  const lastName = parts.reduce((_previous, part) => part, "");
  return surnameFirst
    ? { givenName: parts.slice(1).join(" "), surname: parts[0] }
    : { givenName: parts.slice(0, -1).join(" "), surname: lastName };
}

/**
 * Airlines, hotels and visa agents act on this cell, so it is blank unless the stored dates decide
 * it. An expired passport needs no travel date to be a No.
 */
function passportValidForTravel(row: PassengerExportRow, today: string) {
  const expiryDate = row.passport?.expiryDate ?? "";
  const travelDate = row.travelDate ?? "";
  if (!isCalendarDate(expiryDate)) {
    return "";
  }
  const urgency = classifyPassportExpiryUrgency({ expiryDate, referenceDate: today, travelDate });
  if (urgency === "expired") {
    return "No";
  }
  if (urgency === "unknown" || !isCalendarDate(travelDate)) {
    return "";
  }
  if (urgency === "critical") {
    return "No";
  }
  return row.passport?.number ? "Yes" : "";
}

function base(row: PassengerExportRow) {
  const passport = row.passport || {};
  return {
    contact: row.contactNo || "",
    dealer: row.sourceDealerName || "",
    gender: gender(row.gender),
    names: names(row, true),
    passport,
    remarks: row.specialRequests || "",
  };
}

function passengerRow(row: PassengerExportRow, index: number): PassengerExportRowValues {
  const passport = row.passport || {};
  const passengerNames = names(row);
  const ticketing = row.ticketing || {};
  const normalizedGender = gender(row.gender);
  let honorific = "";
  if (normalizedGender === "MALE") {
    honorific = "MR";
  } else if (normalizedGender === "FEMALE") {
    honorific = "MS";
  }
  return [
    index + 1,
    honorific,
    passengerNames.surname,
    passengerNames.givenName,
    gender(row.gender),
    passport.number || "",
    date(passport.dateOfBirth),
    date(passport.issueDate),
    date(passport.expiryDate),
    food(row.foodPreference),
    row.contactNo || "",
    ticketing.internationalFare || "",
    ticketing.internationalPnr || "",
    ticketing.internationalVendor || "",
    ticketing.domesticTicket || "",
    ticketing.domesticPnr || "",
    ticketing.domesticVendor || "",
    row.travelBatchReference || "",
  ];
}

function travellerRow(row: PassengerExportRow, index: number): PassengerExportRowValues {
  const item = base(row);
  return [
    index + 1,
    row.sourceDescription || "",
    row.sourceDealerCode || "",
    item.dealer,
    item.gender,
    item.names.surname,
    item.names.givenName,
    item.passport.number || "",
    date(item.passport.issueDate),
    date(item.passport.expiryDate),
    date(item.passport.dateOfBirth),
    item.passport.placeOfIssue || "",
    item.contact,
    "",
    row.sourceSoName || "",
    food(row.foodPreference),
    row.travelHub || "",
    row.sourceRsoName || "",
    row.travelBatchReference || "",
    minorLabel(row.isMinor),
    row.guardianNames?.[0] || "",
    row.guardianNames?.[1] || "",
    parentalConsentLabel(row),
    "",
  ];
}

/** Yes or No for a minor (the import reads it back); blank for anyone else. */
function parentalConsentLabel(row: PassengerExportRow) {
  if (row.isMinor !== true) {
    return "";
  }
  return row.parentalConsentReceived === true ? "Yes" : "No";
}

function minorLabel(isMinor: boolean | null | undefined) {
  if (isMinor === true) {
    return "Yes";
  }
  return isMinor === false ? "No" : "";
}

function roomType(value: RuntimeValue) {
  const labels = {
    "Child with Bed": "Child with Bed",
    Double: "DOUBLE",
    "Family Room": "FAMILY ROOM",
    Single: "SINGLE",
    Triple: "TRIPLE",
    Twin: "TWIN",
  } satisfies Record<string, string>;
  const label = String(value ?? "");
  return hasOwnKey(labels, label) ? labels[label] : "TWIN";
}

function roomingRow(row: PassengerExportRow, index: number): PassengerExportRowValues {
  const item = base(row);
  return [
    index + 1,
    item.dealer,
    item.gender,
    item.names.surname,
    item.names.givenName,
    roomType(row.roomType),
    row.hotelAllocation || item.remarks,
    item.passport.number || "",
    date(item.passport.issueDate),
    date(item.passport.expiryDate),
    date(item.passport.dateOfBirth),
    item.passport.placeOfIssue || "",
    item.contact,
    "",
    food(row.foodPreference),
    row.travelHub || "",
    "",
    "",
    row.travelBatchReference || "",
    "",
  ];
}

function passportRow(
  row: PassengerExportRow,
  index: number,
  today: string
): PassengerExportRowValues {
  const item = base(row);
  return [
    index + 1,
    item.dealer,
    item.gender,
    item.names.surname,
    item.names.givenName,
    item.passport.number || "",
    date(item.passport.issueDate),
    date(item.passport.expiryDate),
    passportValidForTravel(row, today),
    date(item.passport.dateOfBirth),
    item.passport.placeOfIssue || "",
    item.remarks,
    item.contact,
    row.travelBatchReference || "",
  ];
}

function visaRow(row: PassengerExportRow, index: number, today: string): PassengerExportRowValues {
  const item = base(row);
  const visa = row.visa || {};
  const payment =
    row.paymentType === "Self Paid" || row.paymentType === "Upgraded Self Paid"
      ? row.paymentType
      : "Company Paid";
  return [
    index + 1,
    item.dealer,
    item.gender,
    item.names.surname,
    item.names.givenName,
    item.passport.number || "",
    date(item.passport.issueDate),
    date(item.passport.expiryDate),
    passportValidForTravel(row, today),
    date(item.passport.dateOfBirth),
    item.passport.placeOfIssue || "",
    item.remarks,
    item.contact,
    visa.appointmentDate ? "Yes" : "",
    date(visa.appointmentDate),
    "",
    visa.status || row.visaStatus || "",
    payment,
    "",
    visa.notes || "",
    row.travelBatchReference || "",
  ];
}

const CONFIG = {
  passenger: {
    headers: PASSENGER_EXPORT_HEADERS,
    row: passengerRow,
    sheet: "Passengers",
    suffix: "ticketing-passengers",
  },
  passport: {
    headers: PASSPORT_EXPORT_HEADERS,
    row: passportRow,
    sheet: "Passport",
    suffix: "passport",
  },
  rooming: {
    headers: ROOMING_EXPORT_HEADERS,
    row: roomingRow,
    sheet: "Rooming",
    suffix: "rooming",
  },
  traveller: {
    headers: TRAVELLER_MASTER_EXPORT_HEADERS,
    row: travellerRow,
    sheet: "Master list",
    suffix: "traveller-master",
  },
  visa: { headers: VISA_EXPORT_HEADERS, row: visaRow, sheet: "Visa", suffix: "visa" },
} satisfies Record<
  PassengerExportKind,
  {
    headers: string[];
    row: (row: PassengerExportRow, index: number, today: string) => PassengerExportRowValues;
    sheet: string;
    suffix: string;
  }
>;

export async function buildPassengerExportFile(
  kind: PassengerExportKind,
  jobCode: string,
  rows: PassengerExportRow[],
  today: string
) {
  const config = CONFIG[kind];
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(config.sheet);
  worksheet.addRow(config.headers);
  rows.forEach((row, index) => {
    worksheet.addRow(config.row(row, index, today));
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    buffer,
    fileName: `${jobCode}-${config.suffix}.xlsx`,
  };
}

export async function writePassengerExportFile(
  kind: PassengerExportKind,
  jobCode: string,
  rows: AsyncIterable<PassengerExportRow>,
  outputPath: string,
  today: string
) {
  const config = CONFIG[kind];
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
    filename: outputPath,
    useSharedStrings: false,
    useStyles: false,
  });
  const worksheet = workbook.addWorksheet(config.sheet);
  worksheet.addRow(config.headers).commit();
  let rowCount = 0;
  for await (const row of rows) {
    worksheet.addRow(config.row(row, rowCount, today)).commit();
    rowCount += 1;
  }
  worksheet.commit();
  await workbook.commit();
  return {
    fileName: `${jobCode}-${config.suffix}.xlsx`,
    rowCount,
  };
}

export function buildPassengerExportRows(
  kind: PassengerExportKind,
  rows: PassengerExportRow[],
  today: string
): PassengerExportRowValues[] {
  const config = CONFIG[kind];
  return [config.headers, ...rows.map((row, index) => config.row(row, index, today))];
}
