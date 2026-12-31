import type { FunctionReturnType } from "convex/server";
import { expect } from "vitest";
import { api } from "../convex/_generated/api";
import type { PassengerKind } from "../convex/crm/passengerKindPolicy";
import type { PassengerImportChoice } from "../src/lib/portal/passengerImportClient";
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

type PreviewRow = FunctionReturnType<
  typeof api.crm.importActions.previewPassengerImport
>["rows"][number];
type Choose = (row: PreviewRow) => PassengerImportChoice;

/** The import window's "Take the sheet's" for a guest, and "Add" for one whom staff removed. */
export const takeSheet: Choose = ({ differences = [], isRemoved }) => ({
  ...(isRemoved && { addRemoved: true }),
  takeSheet: Object.fromEntries(differences.map(({ field, seen }) => [field, seen])),
});

/** Previews and commits a sheet, and says what each did with the rows. */
export const importSheet = (
  f: Pick<Harness, "jobCardId" | "ops">,
  kind: PassengerKind,
  header: string[],
  ...cells: string[][]
) => importSheetChoosing(f, () => ({}), kind, header, ...cells);

/** The same, with what the person uploading chose for each row. */
export async function importSheetChoosing(
  f: Pick<Harness, "jobCardId" | "ops">,
  choose: Choose,
  kind: PassengerKind,
  header: string[],
  ...cells: string[][]
) {
  return await commitChoosing(f, choose, rowsOfSheet(kind, header, ...cells));
}

/** Previews and commits rows that were read already, with what was chosen for each. */
export async function commitChoosing(
  f: Pick<Harness, "jobCardId" | "ops">,
  choose: Choose,
  rows: ReturnType<typeof rowsOfSheet>
) {
  const args = { jobCardId: f.jobCardId, rows };
  const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, args);
  expect(preview.rows).toHaveLength(args.rows.length);
  const result = await f.ops.action(api.crm.importActions.commitPassengerImport, {
    ...args,
    choices: Object.fromEntries(preview.rows.map((row) => [row.id, choose(row)])),
  });
  return {
    messages: result.rowResults.map(({ message }) => message),
    previewed: preview.rows.map(({ action }) => action),
    result,
    saved: result.rowResults.map(({ disposition }) => disposition),
  };
}
