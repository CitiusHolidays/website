import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fromAny } from "@total-typescript/shoehorn";
import ExcelJS from "exceljs";
import type {
  PassengerExportKind,
  PassengerExportRow,
} from "../../src/lib/portal/passengerExportContract";
import { PASSENGER_EXPORT_KINDS } from "../../src/lib/portal/passengerExportContract";
import {
  EXCEPTIONS_EXPORT_HEADERS,
  INSURANCE_EXPORT_HEADERS,
  PASSENGER_EXPORT_HEADERS,
  PASSPORT_EXPORT_HEADERS,
  ROOMING_EXPORT_HEADERS,
  TRAVELLER_MASTER_EXPORT_HEADERS,
  VISA_EXPORT_HEADERS,
} from "../../src/lib/portal/passengerSpreadsheetHeaders";
import {
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseVisaWorkbook,
} from "../../src/lib/portal/spreadsheetImports";
import { workbookFromSheets } from "../../src/lib/portal/workbookAdapter";
import {
  buildPassengerExportFile,
  buildPassengerExportRows,
  writePassengerExportFile,
} from "./passengerExportWorkbook";
import { PASSENGER_KINDS, type PassengerKind } from "./passengerKindPolicy";

const TODAY = "2026-12-26";

const row = {
  contactNo: "9999999999",
  exception: { problems: ["Details not checked"], status: "Not checked" },
  foodPreference: "Non-Veg",
  fullName: "Asha Rao",
  gender: "Female",
  givenName: "Asha",
  hotelAllocation: "Twin",
  passport: {
    dateOfBirth: "1990-02-03",
    expiryDate: "2032-04-05",
    issueDate: "2022-04-06",
    nationality: "UTOPIA",
    number: "P1234567",
    placeOfIssue: "ZENITH CITY",
    sex: "F",
  },
  paymentType: "Self Paid",
  roomType: "Twin",
  sourceDealerCode: "D01",
  sourceDealerName: "Dealer",
  sourceDescription: "Branch",
  sourceRsoName: "RSO",
  sourceSoName: "SO",
  specialRequests: "Window seat",
  surname: "Rao",
  ticketing: {
    domesticPnr: "DPNR",
    domesticTicket: "DTICKET",
    domesticVendor: "",
    internationalFare: "",
    internationalPnr: "IPNR",
    internationalVendor: "",
  },
  travelBatchReference: "JC-0001 / B01",
  travelDate: "2027-03-01",
  travelEndDate: "2027-03-08",
  travelHub: "Delhi",
  visa: { appointmentDate: "2026-06-18", notes: "Stamped", status: "Approved" },
  visaStatus: "Approved",
};

const CASES = {
  exceptions: {
    file: "JC-0001-passport-exceptions.xlsx",
    headers: EXCEPTIONS_EXPORT_HEADERS,
    sheet: "Passport exceptions",
  },
  insurance: {
    file: "JC-0001-insurance.xlsx",
    headers: INSURANCE_EXPORT_HEADERS,
    sheet: "Insurance",
  },
  passenger: {
    file: "JC-0001-ticketing-passengers.xlsx",
    headers: PASSENGER_EXPORT_HEADERS,
    sheet: "Passengers",
  },
  passport: {
    file: "JC-0001-passport.xlsx",
    headers: PASSPORT_EXPORT_HEADERS,
    sheet: "Passport",
  },
  rooming: {
    file: "JC-0001-rooming.xlsx",
    headers: ROOMING_EXPORT_HEADERS,
    sheet: "Rooming",
  },
  traveller: {
    file: "JC-0001-traveller-master.xlsx",
    headers: TRAVELLER_MASTER_EXPORT_HEADERS,
    sheet: "Master list",
  },
  visa: { file: "JC-0001-visa.xlsx", headers: VISA_EXPORT_HEADERS, sheet: "Visa" },
} satisfies Record<
  PassengerExportKind,
  { file: string; headers: readonly string[]; sheet: string }
>;

describe("Server passenger export workbooks", () => {
  for (const kind of PASSENGER_EXPORT_KINDS) {
    test(`Owns the exact ${kind} template outside browser memory`, async () => {
      const expected = CASES[kind];
      const rows = buildPassengerExportRows(kind, [row], TODAY);
      const file = await buildPassengerExportFile(kind, "JC-0001", [row], TODAY);
      const workbook = new ExcelJS.Workbook();
      // SAFETY: This test controls the asserted value at the framework boundary below.
      await workbook.xlsx.load(fromAny<never, unknown>(file.buffer));

      expect(file.fileName).toBe(expected.file);
      expect(rows[0]).toEqual(expected.headers);
      expect(rows[1]).toHaveLength(expected.headers.length);
      expect(workbook.getWorksheet(expected.sheet)?.rowCount).toBe(2);
    });
  }

  test("Preserves representative passenger values and parser compatibility", () => {
    const rows = buildPassengerExportRows("passenger", [row], TODAY);
    expect(rows[1]).toEqual([
      1,
      "MS",
      "Rao",
      "Asha",
      "FEMALE",
      "P1234567",
      "03-Feb-1990",
      "06-Apr-2022",
      "05-Apr-2032",
      "NON VEG",
      "9999999999",
      "",
      "IPNR",
      "",
      "DTICKET",
      "DPNR",
      "",
      "JC-0001 / B01",
    ]);
    const parsed = parsePassengerWorkbook(workbookFromSheets({ Passengers: rows }));
    expect(parsed.rows[0]).toMatchObject({
      contactNo: "9999999999",
      foodPreference: "Non-Veg",
      fullName: "Asha Rao",
      gender: "Female",
    });
  });

  test("Round-trips every server-owned operational template", () => {
    const traveller = parseTravellerMasterWorkbook(
      workbookFromSheets({ "Master list": buildPassengerExportRows("traveller", [row], TODAY) })
    );
    const rooming = parseRoomingWorkbook(
      workbookFromSheets({ Rooming: buildPassengerExportRows("rooming", [row], TODAY) })
    );
    const passport = parsePassportWorkbook(
      workbookFromSheets({ Passport: buildPassengerExportRows("passport", [row], TODAY) })
    );
    const visa = parseVisaWorkbook(
      workbookFromSheets({ Visa: buildPassengerExportRows("visa", [row], TODAY) })
    );

    expect(traveller.rows[0]).toMatchObject({
      fullName: "Rao Asha",
      importKind: "traveller",
      travelBatchReference: "JC-0001 / B01",
    });
    expect(rooming.rows[0]).toMatchObject({
      fullName: "Rao Asha",
      importKind: "rooming",
      roomType: "Twin",
    });
    expect(passport.rows[0]).toMatchObject({
      fullName: "Rao Asha",
      importKind: "passport",
      passportStatus: "Received",
    });
    expect(visa.rows[0]).toMatchObject({
      biometricAppointmentDate: "2026-06-18",
      fullName: "Rao Asha",
      importKind: "visa",
      paymentType: "Self Paid",
      visaStatus: "Approved",
    });
  });

  test("Prints the room on the rooming list, and asks the hotel for the extra bed", () => {
    const printed = buildPassengerExportRows(
      "rooming",
      [{ ...row, hotelAllocation: "Room 1 (extra bed)" }],
      TODAY
    );
    const [headers, values] = printed;
    expect(values[headers.indexOf("ROOM")]).toBe("Room 1 (extra bed)");
    // What the guest asked for has its own cell, and a kind of room is not a room.
    expect(values[headers.indexOf("REMARKS")]).toBe(row.specialRequests);
    const [, unplaced] = buildPassengerExportRows(
      "rooming",
      [{ ...row, hotelAllocation: "Twin" }],
      TODAY
    );
    expect(unplaced[headers.indexOf("ROOM")]).toBe("");
  });

  test("Lists minor status and both guardians on the traveller master list and reads them back", () => {
    const minor = {
      ...row,
      fullName: "Kavya Iyer",
      guardianNames: ["Meera Iyer", "Ravi Iyer"],
      isMinor: true,
    };
    const adult = { ...row, isMinor: false, passport: { ...row.passport, number: "P7654321" } };
    const rows = buildPassengerExportRows("traveller", [minor, adult], TODAY);
    const header = rows[0] ?? [];
    expect(rows[1]?.[header.indexOf("Minor")]).toBe("Yes");
    expect(rows[1]?.[header.indexOf("Parent/Guardian")]).toBe("Meera Iyer");
    expect(rows[1]?.[header.indexOf("Parent/Guardian 2")]).toBe("Ravi Iyer");
    expect(rows[2]?.[header.indexOf("Minor")]).toBe("No");
    expect(rows[2]?.[header.indexOf("Parent/Guardian")]).toBe("");

    const parsed = parseTravellerMasterWorkbook(workbookFromSheets({ "Master list": rows }));
    expect(parsed.rows[0]).toMatchObject({
      guardians: [{ name: "Meera Iyer" }, { name: "Ravi Iyer" }],
      minorStatus: "minor",
    });
    expect(parsed.rows[1]).toMatchObject({ guardians: [], minorStatus: "adult" });
  });

  test("Lists parental consent for minors only and reads Yes, No and blank back", () => {
    const received = {
      ...row,
      fullName: "Kavya Iyer",
      isMinor: true,
      parentalConsentReceived: true,
    };
    const pending = {
      ...row,
      fullName: "Rohan Iyer",
      isMinor: true,
      parentalConsentReceived: false,
      passport: { ...row.passport, number: "P2222222" },
    };
    const adult = {
      ...row,
      isMinor: false,
      parentalConsentReceived: null,
      passport: { ...row.passport, number: "P7654321" },
    };
    const rows = buildPassengerExportRows("traveller", [received, pending, adult], TODAY);
    const column = (rows[0] ?? []).indexOf("Parental consent");
    expect(column).toBeGreaterThan(-1);
    expect(rows.slice(1).map((values) => values[column])).toEqual(["Yes", "No", ""]);

    const parsed = parseTravellerMasterWorkbook(workbookFromSheets({ "Master list": rows }));
    expect(parsed.rows.map((parsedRow) => parsedRow.parentalConsentReceived)).toEqual([
      true,
      false,
      undefined,
    ]);
  });
});

/** The sheet the export worker writes, read back from the file. */
async function streamedRows(kind: PassengerExportKind, guests: PassengerExportRow[]) {
  const directory = await mkdtemp(join(tmpdir(), "passenger-export-sheet-"));
  try {
    const path = join(directory, "sheet.xlsx");
    const written = await writePassengerExportFile(
      kind,
      "JC-0001",
      Readable.from(guests),
      path,
      TODAY
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(path);
    const sheet = workbook.getWorksheet(CASES[kind].sheet);
    const rows = Array.from({ length: sheet?.rowCount ?? 0 }, (_, index) =>
      CASES[kind].headers.map(
        (_header, column) => sheet?.getRow(index + 1).getCell(column + 1).value ?? ""
      )
    );
    return { rows, written };
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

/** The same guests through both writers: the sheet in memory, checked against the streamed file. */
async function writtenRows(kind: PassengerExportKind, guests: PassengerExportRow[]) {
  const inMemory = buildPassengerExportRows(kind, guests, TODAY);
  const { rows, written } = await streamedRows(kind, guests);
  expect(rows).toEqual(
    inMemory.map((values) => CASES[kind].headers.map((_header, column) => values[column] ?? ""))
  );
  expect(written).toMatchObject({ fileName: CASES[kind].file, rowCount: guests.length });
  return { listedCount: written.listedCount, rows: inMemory };
}

describe("Both writers", () => {
  const blanked = { ...row, passport: undefined };
  const passportCells = {
    exceptions: [],
    insurance: ["Date of Birth", "Nationality", "Passport Number", "Passport Expiry"],
    passenger: ["Passport no ", "Date of Birth", "Passport Issus date", "Passport Exp"],
    passport: ["Passport Number", "Place of Issue", "PP Valid for Travel Yes /No"],
    rooming: ["Passport Number", "Place of Issue"],
    traveller: ["Passport Number", "Place of Issue"],
    visa: ["Passport Number", "Place of Issue", "PP Valid for Travel Yes /No"],
  } satisfies Record<PassengerExportKind, string[]>;

  for (const kind of PASSENGER_EXPORT_KINDS) {
    test(`Make the same ${kind} sheet, with and without the passport details`, async () => {
      const { listedCount, rows } = await writtenRows(kind, [row, blanked]);
      expect(listedCount).toBe(2);
      for (const header of passportCells[kind]) {
        const column = (rows[0] ?? []).indexOf(header);
        expect(rows[1]?.[column]).not.toBe("");
        expect(rows[2]?.[column]).toBe("");
      }
    });
  }

  test("Print the place of issue the details hold", async () => {
    const sheets = await Promise.all(
      (["passport", "rooming", "traveller", "visa"] as const).map((kind) =>
        writtenRows(kind, [row])
      )
    );
    expect(sheets.map(({ rows }) => cell(rows, "Place of Issue"))).toEqual(
      Array.from({ length: 4 }, () => "ZENITH CITY")
    );
  });
});

describe("The insurance sheet", () => {
  test("Holds what an insurer needs and nothing else", async () => {
    const { rows } = await writtenRows("insurance", [row]);
    expect(rows).toEqual([
      [
        "Sl.no.",
        "SURNAME",
        "GIVEN NAME",
        "Sex",
        "Date of Birth",
        "Nationality",
        "Passport Number",
        "Passport Expiry",
        "Contact Number",
        "Travel Start Date",
        "Travel End Date",
        "Travel Batch",
      ],
      [
        1,
        "Rao",
        "Asha",
        "FEMALE",
        "03-Feb-1990",
        "UTOPIA",
        "P1234567",
        "05-Apr-2032",
        "9999999999",
        "01-Mar-2027",
        "08-Mar-2027",
        "JC-0001 / B01",
      ],
    ]);
  });

  test("Prints the passport's sex, and the CRM's when the passport is left out", async () => {
    const { rows } = await writtenRows("insurance", [
      { ...row, gender: "Male", passport: { ...row.passport, sex: "X" } },
      { ...row, gender: "Male", passport: undefined },
    ]);
    expect(rows.slice(1).map((values) => values[3])).toEqual(["X", "MALE"]);
  });
});

describe("The exceptions sheet", () => {
  const guestWith = (
    fullName: string,
    problems: string[],
    numberHash?: string
  ): PassengerExportRow => {
    const [surname, ...given] = fullName.split(" ");
    return {
      contactNo: "9999999999",
      exception: { numberHash, problems, status: problems.length > 0 ? "Not checked" : "Verified" },
      fullName,
      givenName: given.join(" "),
      surname,
      travelBatchReference: "JC-0001 / B01",
    };
  };

  test("Lists only the guests who need work, numbered in order", async () => {
    const { listedCount, rows } = await writtenRows("exceptions", [
      guestWith("Ready Guest", []),
      guestWith("Eriksson Anna Maria", ["No passport scan", "Details not checked"]),
      guestWith("Second Guest", ["Travel date not known"]),
    ]);
    expect(listedCount).toBe(2);
    expect(rows).toEqual([
      [
        "Sl.no.",
        "SURNAME",
        "GIVEN NAME",
        "Contact Number",
        "Travel Batch",
        "Passport Check",
        "What Needs Doing",
      ],
      [
        1,
        "Eriksson",
        "Anna Maria",
        "9999999999",
        "JC-0001 / B01",
        "Not checked",
        "No passport scan; Details not checked",
      ],
      [2, "Second", "Guest", "9999999999", "JC-0001 / B01", "Not checked", "Travel date not known"],
    ]);
  });

  test("Names the other guests with the same passport number, a few at most", async () => {
    const { rows } = await writtenRows("exceptions", [
      guestWith("Pair One", [], "pair"),
      guestWith("Pair Two", [], "pair"),
      guestWith("Alone", [], "alone"),
      ...["A", "B", "C", "D", "E"].map((letter) => guestWith(`Many ${letter}`, [], "many")),
    ]);
    const reasons = Object.fromEntries(
      rows.slice(1).map((values) => [`${values[1]} ${values[2]}`, values[6]])
    );
    expect(reasons).toMatchObject({
      "Many A": "Same passport number as Many B, Many C, Many D and 1 more",
      "Pair One": "Same passport number as Pair Two",
      "Pair Two": "Same passport number as Pair One",
    });
    expect(JSON.stringify(rows)).not.toContain("Alone");
  });

  test("Says so when nobody needs work, and when there is nobody", async () => {
    const ready = await writtenRows("exceptions", [guestWith("Ready Guest", [])]);
    expect(ready.listedCount).toBe(0);
    expect(ready.rows.slice(1)).toEqual([["No guest on this Job Card needs passport work."]]);
    expect((await writtenRows("exceptions", [])).rows.slice(1)).toEqual([
      ["This Job Card has no guests."],
    ]);
  });
});

const VALIDITY_HEADER = "PP Valid for Travel Yes /No";

function cell(rows: ReturnType<typeof buildPassengerExportRows>, header: string) {
  return rows[1]?.[(rows[0] ?? []).indexOf(header)];
}

function guest(expiryDate: string | undefined, travelDate: string | undefined): PassengerExportRow {
  return { ...row, passport: { ...row.passport, expiryDate }, travelDate };
}

describe("PP Valid for Travel on the passport and visa sheets", () => {
  // 1 Mar 2027 plus 183 days is 31 Aug 2027.
  const cases: [name: string, traveller: PassengerExportRow, expected: string][] = [
    ["expired before today", guest("2026-12-25", "2027-03-01"), "No"],
    ["expired, with no travel date", guest("2026-12-25", undefined), "No"],
    ["expired after the trip it was valid for", guest("2026-12-25", "2026-01-10"), "No"],
    ["expires before the travel date", guest("2027-02-01", "2027-03-01"), "No"],
    ["one day inside the six months", guest("2027-08-30", "2027-03-01"), "No"],
    ["exactly on the six months", guest("2027-08-31", "2027-03-01"), "Yes"],
    ["comfortably valid", guest("2032-04-05", "2027-03-01"), "Yes"],
    ["no expiry date", guest("", "2027-03-01"), ""],
    ["expiry date absent", guest(undefined, "2027-03-01"), ""],
    ["unreadable expiry date", guest("under renewal", "2027-03-01"), ""],
    ["expiry on a day that does not exist", guest("2032-02-31", "2027-03-01"), ""],
    ["day-first expiry that could be read two ways", guest("05/04/2032", "2027-03-01"), ""],
    ["no travel date", guest("2032-04-05", ""), ""],
    ["travel date absent, as in an older source chunk", guest("2032-04-05", undefined), ""],
    ["unreadable travel date", guest("2032-04-05", "March 2027"), ""],
    [
      "valid dates with no passport number",
      { ...row, passport: { ...row.passport, number: "" } },
      "",
    ],
    ["no passport at all", { ...row, passport: undefined }, ""],
  ];

  for (const [name, traveller, expected] of cases) {
    test(`Says ${expected || "nothing"} when ${name}`, () => {
      for (const kind of ["passport", "visa"] as const) {
        expect(cell(buildPassengerExportRows(kind, [traveller], TODAY), VALIDITY_HEADER)).toBe(
          expected
        );
      }
    });
  }
});

describe("Dates on the passenger export sheets", () => {
  const dateHeaders = {
    exceptions: [],
    insurance: ["Date of Birth", "Passport Expiry", "Travel Start Date", "Travel End Date"],
    passenger: ["Date of Birth", "Passport Issus date", "Passport Exp"],
    passport: ["Date of Birth As per passport", "Passport Issue date", "Passport expiry date"],
    rooming: ["Date of Birth As per passport", "Passport Issue date", "Passport expiry date"],
    traveller: ["Date of Birth As per passport", "Passport Issue date", "Passport expiry date"],
    visa: [
      "Date of Birth As per passport",
      "Passport Issue date",
      "Passport expiry date",
      "Date of Appointmemt ",
    ],
  } satisfies Record<PassengerExportKind, string[]>;

  for (const kind of PASSENGER_EXPORT_KINDS) {
    test(`Prints every ${kind} date as DD-MMM-YYYY`, () => {
      const rows = buildPassengerExportRows(kind, [row], TODAY);
      const printed =
        kind === "insurance"
          ? ["03-Feb-1990", "05-Apr-2032", "01-Mar-2027", "08-Mar-2027"]
          : ["03-Feb-1990", "06-Apr-2022", "05-Apr-2032", "18-Jun-2026"];
      expect(dateHeaders[kind].map((header) => cell(rows, header))).toEqual(
        printed.slice(0, dateHeaders[kind].length)
      );
    });
  }

  test("Names all twelve months in English", () => {
    const printed = Array.from({ length: 12 }, (_, index) =>
      cell(
        buildPassengerExportRows(
          "passport",
          [guest(`2031-${String(index + 1).padStart(2, "0")}-05`, "")],
          TODAY
        ),
        "Passport expiry date"
      )
    );
    expect(printed.join(" ")).toBe(
      "05-Jan-2031 05-Feb-2031 05-Mar-2031 05-Apr-2031 05-May-2031 05-Jun-2031 " +
        "05-Jul-2031 05-Aug-2031 05-Sep-2031 05-Oct-2031 05-Nov-2031 05-Dec-2031"
    );
  });

  test("Leaves a value that is not a calendar date as it is stored", () => {
    for (const stored of ["under renewal", "2031-13-05", "2031-02-31", ""]) {
      expect(
        cell(
          buildPassengerExportRows("passport", [guest(stored, "")], TODAY),
          "Passport expiry date"
        )
      ).toBe(stored);
    }
  });
});

describe("Importing a sheet the CRM exported", () => {
  const previousTimeZone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = previousTimeZone ?? "UTC";
  });

  const parsers = {
    passenger: parsePassengerWorkbook,
    passport: parsePassportWorkbook,
    rooming: parseRoomingWorkbook,
    traveller: parseTravellerMasterWorkbook,
    visa: parseVisaWorkbook,
  } satisfies Record<PassengerKind, typeof parsePassengerWorkbook>;

  // Staff import in the browser, so the answer must not depend on its time zone.
  for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
    test(`Brings the same dates back in ${timeZone}`, () => {
      process.env.TZ = timeZone;
      const { dateOfBirth, expiryDate, issueDate, number } = row.passport;
      for (const kind of PASSENGER_KINDS) {
        const rows = buildPassengerExportRows(kind, [row], TODAY);
        const parsed = parsers[kind](workbookFromSheets({ [CASES[kind].sheet]: rows }));
        expect(parsed.errors).toEqual([]);
        expect(parsed.rows[0]?.passport).toMatchObject({
          dateOfBirth,
          expiryDate,
          issueDate,
          number,
        });
      }
      const visa = buildPassengerExportRows("visa", [row], TODAY);
      expect(
        parseVisaWorkbook(workbookFromSheets({ Visa: visa })).rows[0]?.biometricAppointmentDate
      ).toBe(row.visa.appointmentDate);
    });
  }

  test("Reads Yes, No and blank from the validity column", () => {
    const travellers = [
      guest("2032-04-05", "2027-03-01"),
      guest("2027-08-30", "2027-03-01"),
      guest("2032-04-05", ""),
    ].map((traveller, index) => ({
      ...traveller,
      passport: { ...traveller.passport, number: `P100000${index}` },
    }));
    for (const kind of ["passport", "visa"] as const) {
      const rows = buildPassengerExportRows(kind, travellers, TODAY);
      const column = (rows[0] ?? []).indexOf(VALIDITY_HEADER);
      expect(rows.slice(1).map((values) => values[column])).toEqual(["Yes", "No", ""]);

      const parsed = parsers[kind](workbookFromSheets({ [CASES[kind].sheet]: rows }));
      expect(parsed.errors).toEqual([]);
      expect(
        parsed.rows.map((parsedRow) => [
          parsedRow.passport.number,
          parsedRow.passport.expiryDate,
          parsedRow.passportStatus,
        ])
      ).toEqual([
        ["P1000000", "2032-04-05", "Received"],
        ["P1000001", "2027-08-30", "Pending"],
        ["P1000002", "2032-04-05", "Received"],
      ]);
    }
  });
});
