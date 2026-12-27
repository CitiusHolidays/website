import { expect } from "vitest";
import { api } from "../convex/_generated/api";
import type { PassengerKind } from "../convex/crm/passengerKindPolicy";
import { toPassengerImportInput } from "../src/lib/portal/passengerImportRows";
import {
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseVisaWorkbook,
} from "../src/lib/portal/spreadsheetImports";
import { workbookFromSheets } from "../src/lib/portal/workbookAdapter";
import type { Harness } from "./passengerImportHarness";

const PARSERS = {
  passenger: parsePassengerWorkbook,
  passport: parsePassportWorkbook,
  rooming: parseRoomingWorkbook,
  traveller: parseTravellerMasterWorkbook,
  visa: parseVisaWorkbook,
} satisfies Record<PassengerKind, typeof parsePassengerWorkbook>;

/** The last column by which each parser knows its sheet. */
const KNOWN_BY = {
  passenger: "Passport no ",
  passport: "Passport Number",
  rooming: "ROOMING Category",
  traveller: "Dealer Name",
  visa: "Status Of Visa",
} satisfies Record<PassengerKind, string>;

/**
 * The rows as the import window sends them: its parser, then its mapper. A sheet without the column
 * that its parser knows it by gets it, with blank cells.
 */
export function rowsOfSheet(kind: PassengerKind, header: string[], ...cells: string[][]) {
  const columns = header.includes(KNOWN_BY[kind].trim()) ? header : [...header, KNOWN_BY[kind]];
  const parsed = PARSERS[kind](workbookFromSheets({ Sheet1: [columns, ...cells] }));
  if (parsed.errors.length > 0) {
    throw new Error(parsed.errors.map(({ message }) => message).join(" "));
  }
  return parsed.rows.map(toPassengerImportInput);
}

/** Previews and commits a sheet, and says what each did with the rows. */
export async function importSheet(
  f: Harness,
  kind: PassengerKind,
  header: string[],
  ...cells: string[][]
) {
  const args = { jobCardId: f.jobCardId, rows: rowsOfSheet(kind, header, ...cells) };
  const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, args);
  expect(preview.rows).toHaveLength(args.rows.length);
  const result = await f.ops.action(api.crm.importActions.commitPassengerImport, args);
  return {
    messages: result.rowResults.map(({ message }) => message),
    previewed: preview.rows.map(({ action }) => action),
    result,
    saved: result.rowResults.map(({ disposition }) => disposition),
  };
}
