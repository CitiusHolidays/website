import ExcelJS from "exceljs";
import {
  isRuntimeBoolean,
  isRuntimeNumber,
  isRuntimeObject,
  isRuntimeString,
} from "../runtimeValues";

export type WorkbookCellValue = string | number | boolean | Date | null | undefined;
export type WorkbookRow = WorkbookCellValue[];
export type WorkbookSheetMap = Record<string, WorkbookRow[]>;
export interface WorkbookRows {
  /** Cells of each tab that show an Excel error such as #REF!. They are blank in `Sheets`. */
  errorCells?: Record<string, { column: number; rowNumber: number; text: string }[]>;
  /** The numbers of the rows that a filter or a person has hidden. */
  hiddenRows?: Record<string, number[]>;
  /** Tabs that Excel does not show. */
  hiddenSheets?: string[];
  /** The number Excel shows beside each row of `Sheets`, which leaves blank rows out. */
  rowNumbers?: Record<string, number[]>;
  SheetNames: string[];
  Sheets: WorkbookSheetMap;
}

interface ExcelDateOptions {
  date1904?: boolean;
}

export interface ParsedExcelDateCode {
  D: number;
  d: number;
  H: number;
  M: number;
  m: number;
  q: number;
  S: number;
  T: number;
  u: number;
  y: number;
}

type ExcelCellObject = ExcelJS.CellValue & {
  error?: ExcelJS.CellErrorValue["error"];
  hyperlink?: string;
  result?: ExcelJS.CellFormulaValue["result"];
  richText?: ExcelJS.RichText[];
  text?: string;
};

export function sanitizeSheetName(name: string, fallback = "Sheet1"): string {
  const cleaned = String(name)
    .replace(/[\\/?*[\]:]/g, " ")
    .trim()
    .slice(0, 31);
  return cleaned || fallback;
}

export function parseExcelDateCode(
  serial: number,
  opts?: ExcelDateOptions,
  b2 = false
): ParsedExcelDateCode | null {
  if (!(isRuntimeNumber(serial) && Number.isFinite(serial)) || serial > 2_958_465 || serial < 0) {
    return null;
  }
  let date = Math.trunc(serial);
  let time = Math.floor(86_400 * (serial - date));
  let dow = 0;
  const out = {
    D: date,
    d: 0,
    H: 0,
    M: 0,
    m: 0,
    q: 0,
    S: 0,
    T: time,
    u: 86_400 * (serial - date) - time,
    y: 0,
  };
  if (Math.abs(out.u) < 1e-6) {
    out.u = 0;
  }
  if (opts?.date1904) {
    date += 1462;
  }
  if (out.u > 0.9999) {
    out.u = 0;
    time += 1;
    if (time === 86_400) {
      time = 0;
      out.T = time;
      date += 1;
      out.D += 1;
    }
  }
  let year: number;
  let month: number;
  let day: number;
  if (date === 60) {
    if (b2) {
      year = 1317;
      month = 10;
      day = 29;
    } else {
      year = 1900;
      month = 2;
      day = 29;
    }
    dow = 3;
  } else if (date === 0) {
    if (b2) {
      year = 1317;
      month = 8;
      day = 29;
    } else {
      year = 1900;
      month = 1;
      day = 0;
    }
    dow = 6;
  } else {
    let adjusted = date;
    if (adjusted > 60) {
      adjusted -= 1;
    }
    const calendar = new Date(1900, 0, 1);
    calendar.setDate(calendar.getDate() + adjusted - 1);
    year = calendar.getFullYear();
    month = calendar.getMonth() + 1;
    day = calendar.getDate();
    dow = calendar.getDay();
    if (date < 60) {
      dow = (dow + 6) % 7;
    }
  }
  out.y = year;
  out.m = month;
  out.d = day;
  out.S = time % 60;
  time = Math.floor(time / 60);
  out.M = time % 60;
  time = Math.floor(time / 60);
  out.H = time;
  out.q = dow;
  return out;
}

function isExcelCellObject(value: ExcelJS.CellValue): value is ExcelCellObject {
  return Boolean(value && isRuntimeObject(value));
}

function normalizeCellValue(value: ExcelJS.CellValue): WorkbookCellValue {
  if (value === null || value === undefined) {
    return "";
  }
  if (value instanceof Date) {
    return value;
  }
  if (isExcelCellObject(value)) {
    if (Object.hasOwn(value, "result")) {
      return normalizeCellValue(value.result);
    }
    if (value.hyperlink) {
      return value.text ?? value.hyperlink;
    }
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? "").join("");
    }
    if (isRuntimeString(value.text)) {
      return value.text;
    }
    if (value.error) {
      return "";
    }
  }
  if (
    isRuntimeString(value) ||
    isRuntimeNumber(value) ||
    isRuntimeBoolean(value) ||
    value instanceof Date
  ) {
    return value;
  }
  return "";
}

const ZERO_PADDED = /^0{2,}$/;
const WITH_PLUS = /^(?:"\+"|\\?\+)0+$/;

/** A number whose format adds zeros or a plus in front, as it is seen: 01234567, +919800000001. */
function numberAsShown(cell: ExcelJS.Cell): WorkbookCellValue {
  const { numFmt = "", value } = cell;
  if (!(isRuntimeNumber(value) && Number.isSafeInteger(value)) || value < 0) {
    return;
  }
  if (WITH_PLUS.test(numFmt)) {
    return `+${value}`;
  }
  return ZERO_PADDED.test(numFmt) && String(value).length < numFmt.length
    ? String(value).padStart(numFmt.length, "0")
    : undefined;
}

/** The Excel error a cell shows, its own or that of its formula. */
function errorOf(value: ExcelJS.CellValue): string {
  if (!isExcelCellObject(value)) {
    return "";
  }
  return value.error ?? errorOf(value.result);
}

function isBlankRow(rowValues: WorkbookRow): boolean {
  return rowValues.every((value) => {
    if (value === null || value === undefined || value === "") {
      return true;
    }
    if (isRuntimeString(value) && value.trim() === "") {
      return true;
    }
    return false;
  });
}

function rowValuesFromWorksheetRow(row: ExcelJS.Row): WorkbookRow {
  const raw = row.values;
  if (!Array.isArray(raw)) {
    return [];
  }
  const values = raw.slice(1).map((value) => normalizeCellValue(value));
  while (
    values.length > 0 &&
    (values.at(-1) === "" || values.at(-1) === null || values.at(-1) === undefined)
  ) {
    values.pop();
  }
  return values;
}

export function workbookFromSheets(sheets: WorkbookSheetMap): WorkbookRows {
  const SheetNames = Object.keys(sheets);
  return { SheetNames, Sheets: { ...sheets } };
}

export async function workbookRowsFromArrayBuffer(buffer: ArrayBuffer): Promise<WorkbookRows> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const Sheets: WorkbookSheetMap = {};
  const SheetNames: string[] = [];
  const hiddenSheets: string[] = [];
  const rowNumbers: Record<string, number[]> = {};
  const errorCells: NonNullable<WorkbookRows["errorCells"]> = {};
  const hiddenRows: Record<string, number[]> = {};
  for (const worksheet of workbook.worksheets) {
    const sheetName = worksheet.name;
    SheetNames.push(sheetName);
    if (worksheet.state !== "visible") {
      hiddenSheets.push(sheetName);
    }
    const rows: WorkbookRow[] = [];
    const numbers: number[] = [];
    const errors: NonNullable<WorkbookRows["errorCells"]>[string] = [];
    const hidden: number[] = [];
    worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      const values = rowValuesFromWorksheetRow(row);
      row.eachCell((cell, column) => {
        const shown = numberAsShown(cell);
        if (shown !== undefined) {
          values[column - 1] = shown;
        }
        const text = errorOf(cell.value);
        if (text) {
          errors.push({ column: column - 1, rowNumber, text });
        }
      });
      if (!isBlankRow(values)) {
        rows.push(values);
        numbers.push(rowNumber);
        if (row.hidden) {
          hidden.push(rowNumber);
        }
      }
    });
    Sheets[sheetName] = rows;
    rowNumbers[sheetName] = numbers;
    errorCells[sheetName] = errors;
    hiddenRows[sheetName] = hidden;
  }
  return { errorCells, hiddenRows, hiddenSheets, rowNumbers, SheetNames, Sheets };
}

/** The only format the reader opens. Older `.xls` and `.csv` files have to be saved as this first. */
export const WORKBOOK_ACCEPT = ".xlsx";

/** A larger file stops the browser before it is read. A list of people is far smaller. */
const MAX_WORKBOOK_MB = 25;

/** The first bytes of an Excel file from before `.xlsx`, and of one that has a password. */
const OLD_FILE_START = [0xd0, 0xcf, 0x11, 0xe0];
const PASSWORD_MARK = "EncryptedPackage";

/** Why an `.xlsx` file cannot be opened, when its own bytes say so. */
function knownFileProblem(fileName: string, buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) {
    return `${fileName} is an empty file. Save it again in Excel and choose it again.`;
  }
  if (OLD_FILE_START.some((byte, index) => bytes[index] !== byte)) {
    return "";
  }
  return new TextDecoder("utf-16le")
    .decode(bytes.subarray(0, bytes.length - (bytes.length % 2)))
    .includes(PASSWORD_MARK)
    ? `${fileName} has a password. Open it in Excel, take the password off under File, Info, Protect Workbook, save it, and choose it again.`
    : `${fileName} is an older Excel file (.xls) with a new name. Open it in Excel, save it as .xlsx, and choose it again.`;
}

/** Reads a chosen file. A file it cannot open is refused in words that say what to do about it. */
export async function workbookRowsFromFile(file: File): Promise<WorkbookRows> {
  if (!file.name.toLowerCase().endsWith(WORKBOOK_ACCEPT)) {
    throw new Error(
      `${file.name} is not an Excel workbook (.xlsx). Open it in Excel, save it as .xlsx, and choose it again.`
    );
  }
  if (file.size > MAX_WORKBOOK_MB * 1024 * 1024) {
    throw new Error(
      `${file.name} is too big to read (${Math.ceil(file.size / 1024 / 1024)} MB; the most is ${MAX_WORKBOOK_MB} MB). Copy the list without its pictures into a new workbook and choose that.`
    );
  }
  const buffer = await file.arrayBuffer();
  const problem = knownFileProblem(file.name, buffer);
  if (problem) {
    throw new Error(problem);
  }
  try {
    return await workbookRowsFromArrayBuffer(buffer);
  } catch (error) {
    throw new Error(
      `${file.name} could not be read as an Excel workbook. Open it in Excel, save it as .xlsx without a password, and choose it again.`,
      { cause: error }
    );
  }
}

export async function workbookArrayBufferFromSheets(sheets: WorkbookSheetMap): Promise<BlobPart> {
  const workbook = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) {
    const worksheet = workbook.addWorksheet(sanitizeSheetName(name));
    for (const row of rows) {
      worksheet.addRow(row);
    }
  }
  return await workbook.xlsx.writeBuffer();
}
