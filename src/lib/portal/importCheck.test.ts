import { expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { parsePassengerWorkbookFile, parseTravellerMasterWorkbookFile } from "./spreadsheetImports";
import type { WorkbookRow } from "./workbookAdapter";

// What an independent reading of the import found. Each test says what staff should get; every person and number is made up.
async function read(rows: WorkbookRow[], edit?: (sheet: ExcelJS.Worksheet) => void) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("List");
  sheet.addRows(rows);
  edit?.(sheet);
  const file = new File([await workbook.xlsx.writeBuffer()], "list.xlsx");
  return await parseTravellerMasterWorkbookFile(file);
}
const said = ({ reading }: Awaited<ReturnType<typeof read>>) =>
  [...reading.notes, ...reading.tabs.flatMap(({ questions }) => questions)].join("\n");
const day = (text: string) => new Date(`${text}T00:00:00Z`);

test("B1 a visa's dates are never saved as the passport's", async () => {
  const { rows } = await read([
    ["Full Name", "Passport No", "Visa No", "Issue Date", "Expiry Date"],
    ["Asha Rao", "Z1", "V9", day("2026-01-01"), day("2026-06-30")],
  ]);
  expect(rows[0]?.passport.expiryDate ?? "").toBe("");
});
test.each(["Expiry Date (Visa)", "Valid Till (Visa)"])("B1 nor under “%s”", async (heading) => {
  const { rows } = await read([
    ["Full Name", "Passport No", heading],
    ["Asha Rao", "Z1", day("2026-06-30")],
  ]);
  expect(rows[0]?.passport.expiryDate ?? "").toBe("");
});
test.each([
  ["Email (Manager)", "boss@co.test", "email"],
  ["Mobile (Emergency Contact)", "+919800000009", "contactNo"],
  ["Passport No (Old)", "OLD123", "passportNumber"],
  ["DOB (Child)", "01/02/2015", "dateOfBirth"],
])("B2 “%s” is somebody else's or an old one", async (heading, cell, field) => {
  const { reading } = await read([
    ["Full Name", heading],
    ["Asha Rao", cell],
  ]);
  expect(reading.tabs[0]?.columns[1]?.field).not.toBe(field);
});
test("B3 a year alone is no date", async () => {
  const { rows } = await read([
    ["Full Name", "Passport No", "DOB", "Passport Expiry"],
    ["Asha Rao", "Z1", 1985, 2030],
  ]);
  expect(rows[0]?.passport).toMatchObject({ dateOfBirth: "", expiryDate: "" });
});
test("S1 says that a row Excel hides is read", async () => {
  const result = await read(
    [
      ["Full Name", "Passport No"],
      ["Asha Rao", "Z1"],
      ["Gone Person", "Z2"],
    ],
    (sheet) => {
      sheet.getRow(3).hidden = true;
    }
  );
  expect(result.rows.length === 1 || said(result).includes("hidden")).toBe(true);
});
test("S2 warns when real dates and day-first text stand in one column", async () => {
  const result = await read([
    ["Full Name", "Passport No", "DOB"],
    ["Asha Rao", "Z1", day("1981-04-05")],
    ["Ravi Rao", "Z2", "25/03/1988"],
  ]);
  expect(said(result)).toContain("check the dates");
});
test("S3 a cell shown as 01234567 or +919800000001 keeps that", async () => {
  const { rows } = await read(
    [
      ["Full Name", "Passport No", "Mobile"],
      ["Asha Rao", 1_234_567, 919_800_000_001],
    ],
    (sheet) => {
      sheet.getCell("B2").numFmt = "00000000";
      sheet.getCell("C2").numFmt = '"+"0';
    }
  );
  expect([rows[0]?.passport.number, rows[0]?.contactNo]).toEqual(["01234567", "+919800000001"]);
});
test("S4 names a cell with an Excel error", async () => {
  const result = await read(
    [
      ["Full Name", "Passport No", "DOB"],
      ["Asha Rao", "Z1", ""],
    ],
    (sheet) => {
      sheet.getCell("C2").value = { formula: "Other!A1", result: { error: "#REF!" } };
    }
  );
  expect(said(result)).toContain("Date of birth");
});
test("S5 “Not Veg” is not Veg", async () => {
  const { rows } = await read([
    ["Full Name", "Meal"],
    ["Asha Rao", "Not Veg"],
  ]);
  expect(rows[0]?.foodPreference).not.toBe("Veg");
});
test("S6 says that several guests have one email", async () => {
  const result = await read([
    ["Full Name", "Passport No", "Email"],
    ["Asha Rao", "Z1", "hr@co.test"],
    ["Ravi Rao", "Z2", "hr@co.test"],
  ]);
  expect(said(result)).toContain("several guests have the same one");
});
test("S7 “Cancelled” beside a name is somebody who is not going", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("List").addRows([
    ["Full Name", "Passport No", "Remarks"],
    ["Asha Rao", "Z1", ""],
    ["Ravi Rao", "Z2", "Cancelled"],
  ]);
  const file = new File([await workbook.xlsx.writeBuffer()], "list.xlsx");
  const { rows } = await parsePassengerWorkbookFile(file);
  expect(rows.map(({ fullName }) => fullName)).toEqual(["Asha Rao"]);
});
