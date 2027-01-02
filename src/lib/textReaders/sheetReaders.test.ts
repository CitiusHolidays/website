import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { NASTY_TEXT } from "../../../test-helpers/nastyText";
import { forRandomCases, type RandomCase } from "../../../test-helpers/randomCases";
import {
  FLIGHT_EXPORT_HEADER,
  type FlightWorkbookParseResult,
  type TravellerWorkbookParseResult,
} from "../portal/spreadsheetImports";
import type { WorkbookCellValue, WorkbookRow, WorkbookRows } from "../portal/workbookAdapter";
import { discoverReaders, REPOSITORY } from "./discoverReaders";

/**
 * Every reader of a spreadsheet, found in the code, against cells nobody planned for: each person or
 * flight in the sheet is imported, named as a duplicate or named as a problem. See docs/BAD_INPUT.md.
 */
type Result = FlightWorkbookParseResult | TravellerWorkbookParseResult;
type ReadSheet = (workbook: WorkbookRows) => Result;

const NO_VALUE = /Invalid Date|NaN/;

interface SheetKind {
  headings: readonly string[];
  row: (index: number) => string[];
  tab: string;
}

const people = (tab: string, ...more: string[]): SheetKind => ({
  headings: ["SURNAME", "GIVEN NAME", ...more],
  row: (index) => ["Rao", `Person ${index}`, ...more.map(() => "")],
  tab,
});

interface Sheets {
  readonly [reader: string]: SheetKind;
}

/** One small right sheet for each reader. A new reader has to bring one. */
const SHEETS: Sheets = {
  parseFlightWorkbook: {
    headings: FLIGHT_EXPORT_HEADER,
    row: (index) => ["1 Jan 2027", "Air", `AI ${index}`, "10:00", "DEL", "12:00", "BOM", "2h", ""],
    tab: "Flights",
  },
  parsePassengerWorkbook: {
    headings: ["Name As per Govt. ID Proof", "WILLING TO GO", "Remarks", "Date of Birth"],
    row: (index) => [`Person ${index}`, "CONFIRMED", "", ""],
    tab: "Passengers",
  },
  parsePassportWorkbook: people("Passport", "Passport Number", "Date of Birth", "Passport Exp"),
  parseRoomingWorkbook: people("Rooming", "ROOMING Category", "Gender", "Age"),
  parseTravellerMasterWorkbook: people("Master list", "Dealer Name", "Meal", "Guardian"),
  parseVisaWorkbook: people("Visa", "Status Of Visa", "Date of Appointment", "Contact Number"),
};

const readers = await Promise.all(
  discoverReaders()
    .filter(({ reads }) => reads === "sheet")
    .map(async ({ file, name }) => {
      const loaded: Record<string, ReadSheet> = await import(join(REPOSITORY, file));
      return { name, read: loaded[name] ?? (() => ({ errors: [], groups: [] })) };
    })
);

const book = (tab: string, rows: WorkbookRow[]): WorkbookRows => ({
  SheetNames: [tab],
  Sheets: { [tab]: rows },
});

/** Everything the reader says about the sheet: what it took, what it left out, what is wrong. */
function rowsNamed(result: Result) {
  const named =
    "groups" in result
      ? result.groups.flatMap(({ segments }) => segments)
      : [...result.rows, ...result.skipped];
  const repeated = "repeated" in result ? result.repeated : [];
  return [...named, ...repeated, ...result.errors]
    .map(({ sourceRowNumber }) => sourceRowNumber)
    .sort((a, b) => a - b);
}

const NASTY_CELLS: WorkbookCellValue[] = [...Object.values(NASTY_TEXT), 0, -1, 1e21, true, null];

function sheetOf(kind: SheetKind, random: RandomCase) {
  const size = random.int(1, 6);
  const nasty = Array.from({ length: size }, (_, index): WorkbookCellValue[] => {
    const row: WorkbookCellValue[] = kind.row(index);
    const column = random.int(0, row.length - 1);
    row[column] = random.pick(NASTY_CELLS);
    random.note(`row ${index + 1}, ${kind.headings[column]}: ${String(row[column]).slice(0, 30)}`);
    return row;
  });
  return nasty;
}

const isBlank = (row: WorkbookRow) =>
  row.every((cell) => !(cell instanceof Date) && String(cell ?? "").trim() === "");

function sheetFor(name: string): SheetKind {
  const kind = SHEETS[name];
  if (!kind) {
    throw new Error(`Add a right sheet for ${name} to SHEETS. See docs/BAD_INPUT.md.`);
  }
  return kind;
}

describe("Readers of spreadsheets", () => {
  test("Each has a right sheet to start from", () => {
    expect(readers.length).toBeGreaterThan(5);
    expect(
      readers.map(({ name }) => name).filter((name) => !(name in SHEETS)),
      "Add a small right sheet for this reader to SHEETS in src/lib/textReaders/sheetReaders.test.ts, and it gets every check here. See docs/BAD_INPUT.md."
    ).toEqual([]);
  });

  describe.each(readers)("$name", ({ name, read }) => {
    const kind = sheetFor(name);
    const right = [0, 1, 2].map(kind.row);

    test("Reads its right sheet", () => {
      expect(rowsNamed(read(book(kind.tab, [[...kind.headings], ...right])))).toEqual([2, 3, 4]);
    });

    test("Says something about every row, whatever is in one of its cells", async () => {
      await forRandomCases(60, async (random) => {
        const rows = sheetOf(kind, random);
        const result = read(book(kind.tab, [[...kind.headings], ...rows]));
        const expected = rows.flatMap((row, index) => (isBlank(row) ? [] : [index + 2]));
        expect(rowsNamed(result)).toEqual(expected);
        expect(JSON.stringify(result)).not.toMatch(NO_VALUE);
        await Promise.resolve();
      });
    });

    test("Titles and empty rows above the headings change nothing", () => {
      const titles = [["Citius Holidays"], ["Group list, 2 January"], []];
      const below = rowsNamed(read(book(kind.tab, [...titles, [...kind.headings], ...right])));
      expect(below).toEqual([5, 6, 7]);
    });

    test("Columns nobody asked for change nothing", () => {
      const wider = [[...kind.headings, "Shoe size"], ...right.map((row) => [...row, "42"])];
      expect(rowsNamed(read(book(kind.tab, wider)))).toEqual([2, 3, 4]);
    });
  });
});

/** The people of these tabs left the group, and a workbook without the usual tab name is read whole. */
const LEFT_THE_GROUP = ["Drop out", "Dropouts", "Cancelled"];

test("Nobody is imported from a tab of people who left the group", () => {
  const kind = sheetFor("parsePassportWorkbook");
  const passport = readers.find(({ name }) => name === "parsePassportWorkbook");
  const taken = LEFT_THE_GROUP.flatMap((tab) => {
    const workbook: WorkbookRows = {
      SheetNames: ["Group A", tab],
      Sheets: {
        "Group A": [[...kind.headings], kind.row(1)],
        [tab]: [[...kind.headings], kind.row(2)],
      },
    };
    const result = passport?.read(workbook);
    return result && "rows" in result ? result.rows.filter((row) => row.sourceSheet === tab) : [];
  });
  expect(taken).toEqual([]);
});
