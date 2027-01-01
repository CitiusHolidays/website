import ExcelJS from "exceljs";
import type {
  PassengerExportKind,
  PassengerExportRow,
  PassengerExportRowValues,
} from "../../src/lib/portal/passengerExportContract";
import {
  EXCEPTIONS_EXPORT_HEADERS,
  INSURANCE_EXPORT_HEADERS,
  PASSENGER_EXPORT_HEADERS,
  PASSPORT_EXPORT_HEADERS,
  ROOMING_EXPORT_HEADERS,
  SPREADSHEET_MONTHS,
  TRAVELLER_MASTER_EXPORT_HEADERS,
  VISA_EXPORT_HEADERS,
} from "../../src/lib/portal/passengerSpreadsheetHeaders";
import { NOT_CONFIRMED } from "../../src/lib/portal/spreadsheetRoomTypes";
import { NOT_TRAVELLING } from "../../src/lib/portal/spreadsheetTravelling";
import { hasOwnKey, type RuntimeValue } from "../lib/runtimeValues";
import { writtenRoom } from "./lib/roomText";
import { passportTravelState } from "./passengerExportReadiness";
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

/** The name as it is recorded: a full name nobody has split goes under given names, whole. */
function recordedNames(row: PassengerExportRow) {
  return { givenName: row.givenName || row.fullName || "", surname: row.surname || "" };
}

/**
 * The name split for the five sheets that can be imported, which guess where a full name divides.
 * Insurers and staff act on a surname, so the insurance and exceptions sheets print `recordedNames`.
 */
function names(row: PassengerExportRow, surnameFirst = false) {
  if (row.surname || row.givenName) {
    return recordedNames(row);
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
  const { expiryDate, number } = row.passport ?? {};
  const state = passportTravelState({ expiryDate, travelDate: row.travelDate }, today);
  if (state === "expired" || state === "tooClose") {
    return "No";
  }
  return state === "ok" && number ? "Yes" : "";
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
    row.notTravelling ? NOT_TRAVELLING : "",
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
    // A kind of room ("Twin") can stand in the same field, and is no room.
    writtenRoom(row) ? (row.hotelAllocation?.trim() ?? "") : "",
    row.roomTypeConfirmed === false
      ? `${roomType(row.roomType)}${NOT_CONFIRMED}`
      : roomType(row.roomType),
    item.remarks,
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

/** No more than an insurer needs to cover the guest. */
function insuranceRow(row: PassengerExportRow, index: number): PassengerExportRowValues {
  const item = base(row);
  const { givenName, surname } = recordedNames(row);
  return [
    index + 1,
    surname,
    givenName,
    // As the passport prints it; the CRM's own field when the passport's is unknown or left out.
    gender(item.passport.sex) || item.gender,
    date(item.passport.dateOfBirth),
    item.passport.nationality || "",
    item.passport.number || "",
    date(item.passport.expiryDate),
    item.contact,
    date(row.travelDate),
    date(row.travelEndDate),
    row.travelBatchReference || "",
  ];
}

function exceptionRow(row: PassengerExportRow, index: number): PassengerExportRowValues {
  const { givenName, surname } = recordedNames(row);
  return [
    index + 1,
    surname,
    givenName,
    row.contactNo || "",
    row.travelBatchReference || "",
    row.exception?.status || "",
    (row.exception?.problems ?? []).join("; "),
  ];
}

const MAX_NAMED_GUESTS = 3;

/** Names a few guests, so one number typed for a whole group can't fill the cell. */
function guestList(guests: string[]) {
  const others = guests.length - MAX_NAMED_GUESTS;
  if (others <= 0) {
    return guests.length > 1
      ? `${guests.slice(0, -1).join(", ")} and ${guests.slice(-1)}`
      : guests[0];
  }
  return `${guests.slice(0, MAX_NAMED_GUESTS).join(", ")} and ${others} more`;
}

/** The guests who need work, each told which other guests share their passport number. */
function guestsNeedingWork(rows: PassengerExportRow[]): PassengerExportRow[] {
  const sharing = new Map<string, PassengerExportRow[]>();
  for (const row of rows) {
    const numberHash = row.exception?.numberHash;
    if (numberHash) {
      const guests = sharing.get(numberHash) ?? [];
      guests.push(row);
      sharing.set(numberHash, guests);
    }
  }
  return rows.flatMap((row) => {
    const { numberHash = "", problems = [], status = "" } = row.exception ?? {};
    const others = (sharing.get(numberHash) ?? []).filter((other) => other !== row);
    const shared =
      others.length > 0
        ? [`Same passport number as ${guestList(others.map((other) => other.fullName ?? ""))}`]
        : [];
    const all = [...problems, ...shared];
    return all.length > 0 ? [{ ...row, exception: { problems: all, status } }] : [];
  });
}

const CONFIG = {
  exceptions: {
    headers: EXCEPTIONS_EXPORT_HEADERS,
    row: exceptionRow,
    sheet: "Passport exceptions",
    suffix: "passport-exceptions",
  },
  insurance: {
    headers: INSURANCE_EXPORT_HEADERS,
    row: insuranceRow,
    sheet: "Insurance",
    suffix: "insurance",
  },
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

/** The rows under the headers, and how many of them are guests. */
function sheetBody(kind: PassengerExportKind, rows: PassengerExportRow[], today: string) {
  const config = CONFIG[kind];
  if (kind !== "exceptions") {
    return { listedCount: rows.length, values: rows.map((row, i) => config.row(row, i, today)) };
  }
  const listed = guestsNeedingWork(rows);
  if (listed.length > 0) {
    return {
      listedCount: listed.length,
      values: listed.map((row, i) => config.row(row, i, today)),
    };
  }
  // An empty sheet reads like a failed one, so it says why it is empty.
  const nothing =
    rows.length > 0
      ? "No guest on this Job Card needs passport work."
      : "This Job Card has no guests.";
  return { listedCount: 0, values: [[nothing]] };
}

export async function buildPassengerExportFile(
  kind: PassengerExportKind,
  jobCode: string,
  rows: PassengerExportRow[],
  today: string
) {
  const config = CONFIG[kind];
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(config.sheet);
  worksheet.addRows([config.headers, ...sheetBody(kind, rows, today).values]);
  const buffer = await workbook.xlsx.writeBuffer();
  return {
    buffer,
    fileName: `${jobCode}-${config.suffix}.xlsx`,
  };
}

/**
 * Streams the workbook. `rowCount` is the guests read, to compare with the source manifest;
 * `listedCount` is the guests the sheet holds.
 */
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
  let listedCount = 0;
  if (kind === "exceptions") {
    // A shared number shows only across the whole Job Card. These rows hold a few short fields each.
    const guests: PassengerExportRow[] = [];
    for await (const row of rows) {
      guests.push(row);
    }
    const body = sheetBody(kind, guests, today);
    for (const values of body.values) {
      worksheet.addRow(values).commit();
    }
    rowCount = guests.length;
    ({ listedCount } = body);
  } else {
    for await (const row of rows) {
      worksheet.addRow(config.row(row, rowCount, today)).commit();
      rowCount += 1;
    }
    listedCount = rowCount;
  }
  worksheet.commit();
  await workbook.commit();
  return {
    fileName: `${jobCode}-${config.suffix}.xlsx`,
    listedCount,
    rowCount,
  };
}

export function buildPassengerExportRows(
  kind: PassengerExportKind,
  rows: PassengerExportRow[],
  today: string
): PassengerExportRowValues[] {
  return [CONFIG[kind].headers, ...sheetBody(kind, rows, today).values];
}
