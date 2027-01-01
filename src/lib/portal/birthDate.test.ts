import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import {
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseTravellerMasterWorkbookFile,
  parseVisaWorkbook,
} from "./spreadsheetImports";
import { workbookArrayBufferFromSheets, workbookFromSheets } from "./workbookAdapter";

// 00:30 on 1 January 2027 in India, and still 31 December 2026 in UTC.
beforeEach(() => setSystemTime(new Date("2026-12-31T19:00:00.000Z")));
afterEach(() => setSystemTime());

const WRITTEN_AND_READ = [
  ["12/06/67", "1967-06-12"],
  ["12.06.67", "1967-06-12"],
  ["12/06/67 00:00", "1967-06-12"],
  ["12-Jun-67", "1967-06-12"],
  ["12-Jun-49", "1949-06-12"],
  ["12/06/25", "2025-06-12"],
  ["12-Jun-25", "2025-06-12"],
  ["01/01/27", "2027-01-01"],
  ["02/01/27", "1927-01-02"],
  // A year in full is what somebody wrote, right or wrong.
  ["12/06/1967", "1967-06-12"],
  ["12/06/2067", "2067-06-12"],
  ["2067-06-12", "2067-06-12"],
];
const WRITTEN = WRITTEN_AND_READ.map(([written]) => written);
const READ = WRITTEN_AND_READ.map(([, read]) => read);

const OWN_BIRTH = "Date of Birth As per passport";
const OWN_ISSUE = "Passport Issue date";
const OWN_EXPIRY = "Passport expiry date";
/** One guest for each date, which stands in all the date columns of the row. */
const sheet = (columns: string[], dates: string[], rest: string[] = []) =>
  workbookFromSheets({
    Sheet1: [
      ["SURNAME", "GIVEN NAME", ...columns, "Passport Number", "Contact Number", ...rest],
      ...dates.map((date, index) => [
        "VERMA",
        `GUEST ${index}`,
        ...columns.map(() => date),
        "",
        `90000000${10 + index}`,
        ...rest.map(() => ""),
      ]),
    ],
  });

describe("A birth date with a two-figure year is never in the future", () => {
  test.each([
    ["traveller master", parseTravellerMasterWorkbook, "Dealer Name"],
    ["passport", parsePassportWorkbook, "Dealer Code"],
    ["rooming", parseRoomingWorkbook, "ROOMING Category"],
    ["visa", parseVisaWorkbook, "Status Of Visa"],
  ])("under the CRM's own headings of a %s sheet", (_sheet, parse, knownBy) => {
    const { rows } = parse(sheet([OWN_BIRTH], WRITTEN, [knownBy]));
    expect(rows.map(({ passport }) => passport.dateOfBirth)).toEqual(READ);
    // The key a guest without a number is known by has the same date.
    expect(rows.map(({ importKey }) => importKey.split("|")[1])).toEqual(READ);
  });

  test("under the CRM's own headings of a ticketing sheet", () => {
    const { rows } = parsePassengerWorkbook(
      workbookFromSheets({
        Sheet1: [
          [
            "WILLING TO GO ",
            "Name As per Govt. ID Proof",
            "SURNAME",
            "GIVEN NAME",
            OWN_BIRTH,
            "Passport no ",
          ],
          ...WRITTEN.map((date, index) => [
            "CONFIRMED",
            `VERMA GUEST ${index}`,
            "VERMA",
            `GUEST ${index}`,
            date,
            "",
          ]),
        ],
      })
    );
    expect(rows.map(({ passport }) => passport.dateOfBirth)).toEqual(READ);
  });

  test("under any other heading", async () => {
    const buffer = await workbookArrayBufferFromSheets({
      Guests: [
        ["Name as per passport", "DOB (DD/MM/YYYY)", "Mobile"],
        ...WRITTEN.map((date, index) => [
          `${String.fromCharCode(65 + index)}sha Verma`,
          date,
          `90000000${10 + index}`,
        ]),
      ],
    });
    const { rows } = await parseTravellerMasterWorkbookFile(new File([buffer], "guests.xlsx"));
    expect(rows.map(({ passport }) => passport.dateOfBirth)).toEqual(READ);
  });

  test("and every other date keeps its reading", () => {
    const dates = ["12/06/67", "12-Jun-49", "12/06/25", "02/01/27"];
    const asWritten = ["2067-06-12", "2049-06-12", "2025-06-12", "2027-01-02"];
    const { rows } = parseTravellerMasterWorkbook(
      sheet([OWN_ISSUE, OWN_EXPIRY], dates, ["Dealer Name"])
    );
    expect(rows.map(({ passport }) => passport.issueDate)).toEqual(asWritten);
    expect(rows.map(({ passport }) => passport.expiryDate)).toEqual(asWritten);
    const visa = parseVisaWorkbook(sheet(["Appointment Date"], dates, ["Status Of Visa"]));
    expect(visa.rows.map(({ biometricAppointmentDate }) => biometricAppointmentDate)).toEqual(
      asWritten
    );
  });
});
