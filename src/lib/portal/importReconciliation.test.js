import { describe, expect, test } from "bun:test";
import { buildPassengerImportReportRows, passengerImportReportToCsv } from "./importReconciliation";

describe("BuildPassengerImportReportRows", () => {
  test("Lists unlinked guardian references after the committed rows", () => {
    const rows = buildPassengerImportReportRows(
      [{ action: "create", id: "row-1", travellerName: "Isha Rao" }],
      [],
      [{ disposition: "created", fullName: "Isha Rao", id: "row-1", sourceRowNumber: 4 }],
      [{ fullName: "Isha Rao", message: "Guardian Anil Rao not linked", sourceRowNumber: 4 }]
    );
    expect(rows).toEqual([
      { disposition: "created", message: "", rowNumber: 4, travellerName: "Isha Rao" },
      {
        disposition: "warning",
        message: "Guardian Anil Rao not linked",
        rowNumber: 4,
        travellerName: "Isha Rao",
      },
    ]);
  });

  test("Maps preview actions and batch errors to dispositions", () => {
    const rows = buildPassengerImportReportRows(
      [
        { action: "create", id: "row-1", travellerName: "Ada" },
        { action: "update", id: "row-2", travellerName: "Bob" },
      ],
      [
        {
          batchId: "b1",
          errors: [{ id: "row-2", message: "Invalid room type", sourceRowNumber: 4 }],
          status: "completed",
        },
      ]
    );

    expect(rows).toEqual([
      {
        disposition: "created",
        message: "",
        rowNumber: 1,
        travellerName: "Ada",
      },
      {
        disposition: "failed",
        message: "Invalid room type",
        rowNumber: 4,
        travellerName: "Bob",
      },
    ]);
  });

  test("Prefers commit rowResults when provided", () => {
    const rows = buildPassengerImportReportRows(
      [{ action: "create", id: "row-1", travellerName: "Ada" }],
      [],
      [
        {
          disposition: "created",
          fullName: "Ada Lovelace",
          id: "row-1",
          sourceRowNumber: 3,
        },
      ]
    );

    expect(rows).toEqual([
      {
        disposition: "created",
        message: "",
        rowNumber: 3,
        travellerName: "Ada Lovelace",
      },
    ]);
  });

  test("Reads unchanged for a guest who had all of the row, also when an earlier upload answers", () => {
    const preview = [
      { id: "a", sourceRowNumber: 2, travellerName: "Asha" },
      { id: "b", sourceRowNumber: 3, travellerName: "Ravi" },
      { id: "c", sourceRowNumber: 4, travellerName: "Mira" },
    ];
    const committed = [
      { disposition: "updated", fullName: "Ravi", id: "b", message: "Kept.", sourceRowNumber: 3 },
      {
        disposition: "leftOut",
        fullName: "Mira",
        id: "c",
        message: "Removed.",
        sourceRowNumber: 4,
      },
    ];
    expect(buildPassengerImportReportRows(preview, [], committed, [], new Set(["a", "b"]))).toEqual(
      [
        { disposition: "unchanged", message: "", rowNumber: 2, travellerName: "Asha" },
        { disposition: "unchanged", message: "Kept.", rowNumber: 3, travellerName: "Ravi" },
        { disposition: "left out", message: "Removed.", rowNumber: 4, travellerName: "Mira" },
      ]
    );
  });

  test("Merges resumed commit rows onto the full preview without storing replayed source rows", () => {
    const rows = buildPassengerImportReportRows(
      [
        { action: "update", id: "row-1", travellerName: "Ada" },
        { action: "update", id: "row-2", travellerName: "Bob" },
        { action: "create", id: "row-3", travellerName: "Grace" },
      ],
      [],
      [
        {
          disposition: "created",
          fullName: "Grace",
          id: "row-3",
          sourceRowNumber: 4,
        },
      ]
    );

    expect(rows).toEqual([
      {
        disposition: "replayed",
        message: "Already saved by an earlier upload",
        rowNumber: 1,
        travellerName: "Ada",
      },
      {
        disposition: "replayed",
        message: "Already saved by an earlier upload",
        rowNumber: 2,
        travellerName: "Bob",
      },
      {
        disposition: "created",
        message: "",
        rowNumber: 4,
        travellerName: "Grace",
      },
    ]);
  });
});

test("Every line says the row of the file, also when the server names no row", () => {
  const preview = [
    { action: "create", id: "a", sourceRowNumber: 4, travellerName: "Asha" },
    { action: "update", id: "b", sourceRowNumber: 6, travellerName: "Ravi" },
  ];
  const saved = [{ disposition: "created", fullName: "Asha", id: "a" }];
  expect(buildPassengerImportReportRows(preview, [], saved).map((row) => row.rowNumber)).toEqual([
    4, 6,
  ]);
  expect(buildPassengerImportReportRows(preview, [], []).map((row) => row.rowNumber)).toEqual([
    4, 6,
  ]);
});

describe("PassengerImportReportToCsv", () => {
  test("Escapes quotes in messages", () => {
    const csv = passengerImportReportToCsv([
      {
        disposition: "failed",
        message: 'Say "hello"',
        rowNumber: 2,
        travellerName: "Test",
      },
    ]);
    expect(csv).toContain('"Say ""hello"""');
  });

  test("Neutralizes spreadsheet formula prefixes in imported values", () => {
    const csv = passengerImportReportToCsv([
      {
        disposition: "failed",
        message: '=HYPERLINK("https://attacker.test")',
        rowNumber: 2,
        travellerName: " +SUM(1,2)",
      },
    ]);

    expect(csv).toContain('"\'=HYPERLINK(""https://attacker.test"")"');
    expect(csv).toContain('"\' +SUM(1,2)"');
  });
});
