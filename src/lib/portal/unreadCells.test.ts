import { expect, test } from "bun:test";
import type { SheetReading } from "./sheetReading";
import { unreadCellRows } from "./unreadCells";

const reading: SheetReading = {
  dayOrderExample: "",
  fields: [{ id: "dateOfBirth", label: "Date of birth" }],
  notes: [],
  problem: "",
  tabs: [
    {
      columns: [{ field: "dateOfBirth", heading: "DOB", index: 27, samples: [] }],
      headingRow: 0,
      headingRowChoices: [],
      isRead: true,
      name: "Guests",
      questions: [],
      rowCount: 1,
      sourceHeadingRow: 1,
      suggestsMatching: false,
      why: "",
    },
  ],
  unread: [{ field: "dateOfBirth", row: 5, sheet: "Guests", text: "31/02/1990" }],
};

test("a cell that was left out is named with its column, its row and its person", () => {
  const people = [
    { fullName: "Asha Rao", sourceRowNumber: 5, sourceSheet: "Guests" },
    { fullName: "Dev Nair", sourceRowNumber: 5, sourceSheet: "Other" },
  ];
  expect(unreadCellRows(reading, people)).toEqual([
    {
      disposition: "warning",
      message: "Column AB, Date of birth: “31/02/1990” was not understood, so it is not saved.",
      rowNumber: 5,
      travellerName: "Asha Rao",
    },
  ]);
  expect(unreadCellRows(undefined, people)).toEqual([]);
});
