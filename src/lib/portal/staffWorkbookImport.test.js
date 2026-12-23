import { describe, expect, test } from "bun:test";
import {
  parseStaffWorkbook,
  parseStaffWorkbookFile,
  workbookFromSheets,
} from "./staffWorkbookImport";
import { workbookArrayBufferFromSheets } from "./workbookAdapter";

describe("Staff workbook import parsing", () => {
  test("Parses leave approval matrix staff rows from workbook headers", () => {
    const workbook = workbookFromSheets({
      "Leave Approval Matrix": [
        [
          "S.no",
          "Name",
          "Email",
          "Mobile",
          "Job Role",
          "Department / Team",
          "Location",
          "Level 1 Approver",
          "Escalation (Level 2)",
          "Final Authority",
          "CC to HR",
          "Notes",
        ],
        [
          23,
          "Surajit Roy",
          "surajit@citius.in",
          "9831952974",
          "Finance HOD",
          "Finance Head",
          "Kolkata",
          "Kushmesh Chowdhury",
          "",
          "Surajit Roy",
          "Mithu Chatterjee",
          "Kolkata Accounts HOD / top authority",
        ],
      ],
    });

    const result = parseStaffWorkbook(workbook);
    expect(result.rows).toEqual([
      {
        departmentTeam: "Finance Head",
        email: "surajit@citius.in",
        escalationApproverName: "",
        finalAuthorityName: "Surajit Roy",
        hrCopyName: "Mithu Chatterjee",
        jobRole: "Finance HOD",
        level1ApproverName: "Kushmesh Chowdhury",
        location: "Kolkata",
        mobile: "9831952974",
        name: "Surajit Roy",
        notes: "Kolkata Accounts HOD / top authority",
        sourceRowNumber: 2,
        sourceSheet: "Leave Approval Matrix",
      },
    ]);
    expect(result.skipped).toEqual([]);
  });

  test("Reads an .xlsx file whatever the case of its extension", async () => {
    const bytes = await workbookArrayBufferFromSheets({
      Staff: [
        ["Name", "Email", "Job Role"],
        ["Synthetic One", "one@citius.test", "Sales"],
      ],
    });
    const result = await parseStaffWorkbookFile(new File([bytes], "Matrix.XLSX"));
    expect(result.rows.map((row) => row.email)).toEqual(["one@citius.test"]);
  });

  test("Says in plain words why a wrong file cannot be used", async () => {
    const problem = (content, name) =>
      parseStaffWorkbookFile(new File([content], name)).then(
        () => "accepted",
        (error) => error.message
      );
    const other = await workbookArrayBufferFromSheets({ Sheet1: [["Hotel", "City"]] });
    const [csv, xls, renamed, unrelated] = await Promise.all([
      problem("Name,Email,Job Role", "staff.csv"),
      problem("old", "staff.xls"),
      problem("Name,Email,Job Role", "staff.xlsx"),
      problem(other, "hotels.xlsx"),
    ]);
    expect(csv).toContain("staff.csv is not an Excel workbook (.xlsx)");
    expect(xls).toContain("staff.xls is not an Excel workbook (.xlsx)");
    expect(renamed).toContain("staff.xlsx could not be read as an Excel workbook");
    expect(renamed).not.toContain("zip");
    expect(unrelated).toContain("hotels.xlsx has no staff rows");
  });
});
