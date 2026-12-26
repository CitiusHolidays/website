import { afterEach, describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import {
  FLIGHT_EXPORT_HEADER,
  normalizeFoodPreference,
  normalizeImportedDate,
  normalizeRoomType,
  normalizeVisaStatus,
  parseFlightWorkbook,
  parseFlightWorkbookFile,
  parsePassengerWorkbook,
  parsePassportWorkbook,
  parseRoomingWorkbook,
  parseTravellerMasterWorkbook,
  parseVisaWorkbook,
} from "./spreadsheetImports";
import { workbookFromSheets } from "./workbookAdapter";

describe("Passenger spreadsheet imports", () => {
  test("Imports confirmed passenger rows and skips other statuses", () => {
    const workbook = workbookFromSheets({
      Sheet5: [
        [],
        [
          "Opco",
          "Code",
          "Name",
          "Description",
          "SO Name",
          "RSO Name",
          "Pax",
          "Destination",
          "WILLING TO GO ",
          "Boarding Airport",
          "Name As per Govt. ID Proof",
          "Gender",
          "Date of Birth",
          "Passport no ",
          "Passport Issus date",
          "Passport Exp",
          "Meal Preference",
          "Contact No.",
          "REMARKS",
          "GROUP",
        ],
        [
          "ACL",
          9_121_004_953,
          "SUDIP CEMENT SUPPLY",
          "24 PGNS(NORTH)",
          "Cossipore",
          "Rest of Bengal",
          1,
          "South Africa/Equivalent",
          "CONFIRMED",
          "KOLKATA",
          "PRADIP SEN",
          "MALE",
          "1967-06-12",
          "Z4619953",
          "2018-03-23",
          "2028-03-22",
          "NON VEG",
          9_836_184_644,
          "",
          "04-12 FEB",
        ],
        [
          "ACL",
          9_121_004_882,
          "DIBYENDU KUNDU",
          "CALCUTTA [ N ]",
          "Cossipore",
          "Rest of Bengal",
          1,
          "South Africa/Equivalent",
          "UNABLE TO GO",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "",
          "FAMILY PROBLEM",
          "UNABLE TO GO",
        ],
      ],
    });

    const result = parsePassengerWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      foodPreference: "Non-Veg",
      fullName: "PRADIP SEN",
      passportStatus: "Received",
      sourceDealerCode: "9121004953",
      sourceDealerName: "SUDIP CEMENT SUPPLY",
      sourceGroup: "04-12 FEB",
      travelHub: "KOLKATA",
    });
    expect(result.rows[0].passport).toMatchObject({
      dateOfBirth: "1967-06-12",
      expiryDate: "2028-03-22",
      issueDate: "2018-03-23",
      number: "Z4619953",
    });
  });

  test("Reads optional travel batch reference from template rows", () => {
    const workbook = workbookFromSheets({
      Rooming: [
        ["SURNAME", "GIVEN NAME", "ROOMING Category", "Travel Batch"],
        ["GARG", "SANJAY", "TWIN", "JC-0001 / B01"],
      ],
    });

    const result = parseRoomingWorkbook(workbook);
    expect(result.rows[0]).toMatchObject({
      fullName: "GARG SANJAY",
      travelBatchReference: "JC-0001 / B01",
    });
  });

  test("Omits travelBatchReference when the Travel Batch column is absent", () => {
    const workbook = workbookFromSheets({
      Rooming: [
        ["SURNAME", "GIVEN NAME", "ROOMING Category"],
        ["GARG", "SANJAY", "TWIN"],
      ],
    });

    const result = parseRoomingWorkbook(workbook);
    expect(result.rows[0].travelBatchReference).toBeUndefined();
  });

  test("Keeps blank Travel Batch column as empty string for intentional unbatching", () => {
    const workbook = workbookFromSheets({
      Rooming: [
        ["SURNAME", "GIVEN NAME", "ROOMING Category", "Travel Batch"],
        ["GARG", "SANJAY", "TWIN", ""],
      ],
    });

    const result = parseRoomingWorkbook(workbook);
    expect(result.rows[0].travelBatchReference).toBe("");
  });

  test("Reads Parent/Guardian, contact, Minor and Age columns from a master list", () => {
    const workbook = workbookFromSheets({
      "Master list": [
        [
          "SURNAME",
          "GIVEN NAME",
          "Dealer Name",
          "Date of Birth As per passport",
          "Parent / Guardian",
          "Guardian Contact No",
          "Minor (Y/N)",
          "Age",
        ],
        ["IYER", "MEERA", "SYNTHETIC DEALER", "1984-05-10", "", "", "No", ""],
        ["IYER", "KAVYA", "SYNTHETIC DEALER", "02/03/2014", " Iyer  Meera ", "98765 00001", "", ""],
        ["IYER", "ROHAN", "SYNTHETIC DEALER", "", "MEERA IYER", "", "Y", "9"],
      ],
    });

    const [parent, child, sibling] = parseTravellerMasterWorkbook(workbook).rows;
    expect(parent).toMatchObject({ guardians: [], minorStatus: "adult" });
    expect(parent.ageYears).toBeUndefined();
    expect(child).toMatchObject({
      guardians: [{ contact: "98765 00001", name: "Iyer Meera" }],
      passport: { dateOfBirth: "2014-03-02" },
    });
    expect(child.minorStatus).toBeUndefined();
    expect(sibling).toMatchObject({
      ageYears: 9,
      guardians: [{ name: "MEERA IYER" }],
      minorStatus: "minor",
    });
  });

  test("Reads a second guardian from Parent 2 columns or from one cell naming two people", () => {
    const columns = parseTravellerMasterWorkbook(
      workbookFromSheets({
        "Master list": [
          [
            "SURNAME",
            "GIVEN NAME",
            "Dealer Name",
            "Parent 1",
            "Parent 1 Mobile",
            "Parent 2",
            "Parent 2 Email",
          ],
          ["IYER", "KAVYA", "D", "Meera Iyer", "98765 00001", "Ravi Iyer", "ravi@example.test"],
          ["IYER", "ROHAN", "D", "Meera Iyer", "", "", ""],
        ],
      })
    ).rows;
    expect(columns[0].guardians).toEqual([
      { contact: "98765 00001", name: "Meera Iyer" },
      { contact: "ravi@example.test", name: "Ravi Iyer" },
    ]);
    expect(columns[1].guardians).toEqual([{ name: "Meera Iyer" }]);

    const combined = parseTravellerMasterWorkbook(
      workbookFromSheets({
        "Master list": [
          ["SURNAME", "GIVEN NAME", "Dealer Name", "Parent/Guardian", "Guardian Contact"],
          ["IYER", "KAVYA", "D", "Meera Iyer & Ravi Iyer", "98765 00001 / 98765 00002"],
          ["IYER", "ROHAN", "D", "Meera Iyer and Ravi Iyer", "98765 00001"],
          ["RAO", "ISHA", "D", "Anil Rao / Asha Rao", ""],
        ],
      })
    ).rows;
    expect(combined[0].guardians).toEqual([
      { contact: "98765 00001", name: "Meera Iyer" },
      { contact: "98765 00002", name: "Ravi Iyer" },
    ]);
    // One contact for two names cannot be attributed, so it is left off both.
    expect(combined[1].guardians).toEqual([{ name: "Meera Iyer" }, { name: "Ravi Iyer" }]);
    expect(combined[2].guardians).toEqual([{ name: "Anil Rao" }, { name: "Asha Rao" }]);
  });

  test("Reads a Travelling with column on passenger sheets and omits absent guardian columns", () => {
    const header = ["Name As per Govt. ID Proof", "WILLING TO GO", "Date of Birth"];
    const withGuardian = parsePassengerWorkbook(
      workbookFromSheets({
        Sheet1: [
          [...header, "Travelling with"],
          ["KAVYA IYER", "CONFIRMED", "2014-03-02", "MEERA IYER"],
        ],
      })
    );
    expect(withGuardian.rows[0]).toMatchObject({ guardians: [{ name: "MEERA IYER" }] });

    const withoutGuardian = parsePassengerWorkbook(
      workbookFromSheets({ Sheet1: [header, ["MEERA IYER", "CONFIRMED", "1984-05-10"]] })
    );
    expect(withoutGuardian.rows[0]).not.toHaveProperty("guardians");
    expect(withoutGuardian.rows[0]).not.toHaveProperty("minorStatus");
  });

  test("Normalizes meal preferences", () => {
    expect(normalizeFoodPreference("NON VEG")).toBe("Non-Veg");
    expect(normalizeFoodPreference("Jain Meal")).toBe("Jain");
    expect(normalizeFoodPreference("vegan")).toBe("Vegan");
    expect(normalizeFoodPreference("")).toBe("Veg");
  });

  test("Normalizes room types to portal labels", () => {
    expect(normalizeRoomType("SGL")).toBe("Single");
    expect(normalizeRoomType("single")).toBe("Single");
    expect(normalizeRoomType("DBL")).toBe("Double");
    expect(normalizeRoomType("double")).toBe("Double");
    expect(normalizeRoomType("TPL")).toBe("Triple");
    expect(normalizeRoomType("triple sharing")).toBe("Triple");
    expect(normalizeRoomType("family")).toBe("Family Room");
  });

  test("Deduplicates repeated passenger rows within one workbook", () => {
    const header = [
      "WILLING TO GO ",
      "Name As per Govt. ID Proof",
      "Date of Birth",
      "Passport no ",
      "Meal Preference",
    ];
    const duplicate = ["CONFIRMED", "PRADIP SEN", "1967-06-12", "Z4619953", "VEG"];
    const workbook = workbookFromSheets({
      G2: [header, duplicate],
      Sheet5: [header, duplicate],
    });
    const result = parsePassengerWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.skipped[0].reason).toContain("Duplicate");
  });

  test("Does not cap confirmed passenger rows in the parser", () => {
    const header = [
      "WILLING TO GO ",
      "Name As per Govt. ID Proof",
      "Date of Birth",
      "Passport no ",
      "Meal Preference",
    ];
    const rows = Array.from({ length: 150 }, (_, index) => [
      "CONFIRMED",
      `PASSENGER ${index + 1}`,
      "1967-06-12",
      `P${String(index + 1).padStart(4, "0")}`,
      "VEG",
    ]);
    const result = parsePassengerWorkbook(workbookFromSheets({ Sheet1: [header, ...rows] }));
    expect(result.rows).toHaveLength(150);
    expect(result.errors).toHaveLength(0);
    expect(result.skipped).toHaveLength(0);
  });

  test("Reports confirmed rows missing passenger names", () => {
    const workbook = workbookFromSheets({
      G2: [
        ["WILLING TO GO ", "Name As per Govt. ID Proof"],
        ["CONFIRMED", ""],
      ],
    });
    const result = parsePassengerWorkbook(workbook);
    expect(result.rows).toHaveLength(0);
    expect(result.errors[0].message).toContain("missing");
  });

  test("Imports ticketing template rows without a willing-to-go column", () => {
    const workbook = workbookFromSheets({
      Sheet1: [
        [
          "NO",
          "",
          "SURNAME",
          "Name As per Govt. ID Proof",
          "Gender",
          "Passport no ",
          "Date of Birth",
          "Passport Issus date",
          "Passport Exp",
          "Meal Preference",
          "Contact No.",
          "International fare",
          "International PNR",
          "VENDOR",
          "Domestic ticket",
          "Domestic PNR",
          "VENDOR",
        ],
        [
          1,
          "MS",
          "AGARWAL",
          "ANSHIKA",
          "FEMALE",
          "AK429734",
          "1987-07-26",
          "2026-02-12",
          "2036-02-11",
          "VEG",
          9_932_929_359,
          55_168,
          "ICQULJ",
          "LAXMINARAYAN",
          15_281,
          "7V3C5J",
          "TBO",
        ],
      ],
    });

    const result = parsePassengerWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.skipped).toHaveLength(0);
    expect(result.rows[0]).toMatchObject({
      contactNo: "9932929359",
      domesticTravelRequired: true,
      fullName: "ANSHIKA AGARWAL",
      gender: "Female",
      givenName: "ANSHIKA",
      passportStatus: "Received",
      surname: "AGARWAL",
      ticketing: {
        domesticPnr: "7V3C5J",
        domesticTicket: "15281",
        domesticVendor: "TBO",
        internationalFare: "55168",
        internationalPnr: "ICQULJ",
        internationalVendor: "LAXMINARAYAN",
      },
    });
    expect(result.rows[0].passport).toMatchObject({
      dateOfBirth: "1987-07-26",
      expiryDate: "2036-02-11",
      issueDate: "2026-02-12",
      number: "AK429734",
    });
  });
});

describe("Master-list sheet imports", () => {
  test("Parses traveller master rows from the master list sheet", () => {
    const workbook = workbookFromSheets({
      "Master list": [
        [
          "S.No",
          "Branch ",
          "Branch Code",
          "Dealer Name",
          "Gender",
          "SURNAME",
          "GIVEN NAME",
          "Passport Number",
          "Passport Issue date",
          "Passport expiry date",
          "Date of Birth As per passport",
          "Place of Issue",
          "Contact Number",
          "Email id",
          "Base Location",
          "Food Preference",
          "Hub",
          "Airlines",
        ],
        [
          1,
          "Mumbai",
          "MUM",
          "AGGARWAL APPLIANCES",
          "MALE",
          "GARG",
          "SANJAY",
          "Z4619953",
          "2018-03-23",
          "2028-03-22",
          "1967-06-12",
          "Mumbai",
          "9836184644",
          "sanjay@example.com",
          "Mumbai",
          "NON VEG",
          "BOM",
          "Kenya Airlines",
        ],
      ],
    });

    const result = parseTravellerMasterWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      foodPreference: "Non-Veg",
      fullName: "GARG SANJAY",
      gender: "Male",
      importKind: "traveller",
      sourceDealerCode: "MUM",
      sourceDealerName: "AGGARWAL APPLIANCES",
      sourceDescription: "Mumbai",
      sourceRsoName: "Kenya Airlines",
      sourceSoName: "Mumbai",
      travelHub: "BOM",
    });
    expect(result.rows[0].passport).toMatchObject({
      dateOfBirth: "1967-06-12",
      expiryDate: "2028-03-22",
      issueDate: "2018-03-23",
      number: "Z4619953",
    });
  });

  test("Parses rooming rows from the rooming sheet", () => {
    const workbook = workbookFromSheets({
      Rooming: [
        [
          "Sl.no.",
          "Dealer Name",
          "Gender",
          "SURNAME",
          "GIVEN NAME",
          "ROOMING Category",
          "REMARKS",
          "Passport Number",
          "Passport Issue date",
          "Passport expiry date",
          "Date of Birth As per passport",
          "Place of Issue",
          "Contact Number",
          "Email id",
          "Meal",
          "Hub",
        ],
        [
          1,
          "AGGARWAL APPLIANCES",
          "MALE",
          "GARG",
          "SANJAY",
          "TWIN",
          "ADJACENT ROOMS",
          "Z4619953",
          "2018-03-23",
          "2028-03-22",
          "1967-06-12",
          "",
          "9836184644",
          "",
          "NON VEG",
          "KOLKATA",
        ],
      ],
    });

    const result = parseRoomingWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      foodPreference: "Non-Veg",
      fullName: "GARG SANJAY",
      hotelAllocation: "Twin",
      importKind: "rooming",
      roomType: "Twin",
      specialRequests: "ADJACENT ROOMS",
      travelHub: "KOLKATA",
    });
  });

  test("Parses passport rows from the passport sheet", () => {
    const workbook = workbookFromSheets({
      Passport: [
        [
          "Sl.no.",
          "Dealer Name",
          "Gender",
          "SURNAME",
          "GIVEN NAME",
          "Passport Number",
          "Passport Issue date",
          "Passport expiry date",
          "PP Valid for Travel Yes /No",
          "Date of Birth As per passport",
          "Place of Issue",
          "REMARKS:  Expiry PP / Under Renewal",
          "Contact Number",
        ],
        [
          1,
          "AGGARWAL APPLIANCES",
          "MALE",
          "GARG",
          "SANJAY",
          "Z4619953",
          "2018-03-23",
          "2028-03-22",
          "Yes",
          "1967-06-12",
          "Mumbai",
          "",
          "9836184644",
        ],
      ],
    });

    const result = parsePassportWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      fullName: "GARG SANJAY",
      importKind: "passport",
      passportStatus: "Received",
    });
    expect(result.rows[0].passport).toMatchObject({
      dateOfBirth: "1967-06-12",
      expiryDate: "2028-03-22",
      issueDate: "2018-03-23",
      number: "Z4619953",
    });
  });

  test("Parses visa rows from the visa sheet", () => {
    const workbook = workbookFromSheets({
      Visa: [
        [
          "Sl.no.",
          "Dealer Name",
          "Gender",
          "SURNAME",
          "GIVEN NAME",
          "Passport Number",
          "Passport Issue date",
          "Passport expiry date",
          "PP Valid for Travel Yes /No",
          "Date of Birth As per passport",
          "Place of Issue",
          "REMARKS:  Expiry PP / Under Renewal",
          "Contact Number",
          "Biometric Required",
          "Date of Appointmemt ",
          "VFS Center ",
          "Status Of Visa ",
          "Company paid/ Self Paid",
          "Amount",
          "Remarks ",
        ],
        [
          1,
          "AGGARWAL APPLIANCES",
          "MALE",
          "GARG",
          "SANJAY",
          "Z4619953",
          "2018-03-23",
          "2028-03-22",
          "Yes",
          "1967-06-12",
          "Mumbai",
          "",
          "9836184644",
          "Yes",
          "2026-06-18",
          "Delhi",
          "Approved",
          "Self Paid",
          1000,
          "Stamped",
        ],
      ],
    });

    const result = parseVisaWorkbook(workbook);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      biometricAppointmentDate: "2026-06-18",
      fullName: "GARG SANJAY",
      importKind: "visa",
      paymentType: "Self Paid",
      visaNotes: "Stamped",
      visaStatus: "Approved",
    });
  });
});

describe("Flight spreadsheet imports", () => {
  test("Parses repeated flight blocks into itinerary groups", () => {
    const workbook = workbookFromSheets({
      BOM: [
        [],
        [
          "",
          "Date",
          "Airline",
          "Flight No",
          "Depart",
          "from",
          "Arrive",
          "at",
          "Duration",
          "Transit",
        ],
        [
          "",
          "Thu 1 Oct",
          "Kenya Airlines",
          203,
          "02:40:00",
          "Mumbai",
          "06:25:00",
          "Nairobi",
          "6h 15m",
          "-",
        ],
        [
          "",
          "Sun 4 Oct",
          "Kenya Airlines",
          202,
          "16:45:00",
          "Nairobi",
          "01:40:00",
          "Mumbai",
          "6h 25m",
          "-",
        ],
        [],
        [
          "",
          "Date",
          "Airline",
          "Flight No",
          "Depart",
          "from",
          "Arrive",
          "at",
          "Duration",
          "Transit",
        ],
        [
          "",
          "Thu 1 Oct",
          "Kenya Airlines",
          205,
          "06:45:00",
          "Mumbai",
          "10:30:00",
          "Nairobi",
          "6h 15m",
          "-",
        ],
      ],
    });

    const result = parseFlightWorkbook(workbook);
    expect(result.groups).toHaveLength(2);
    expect(result.groups[0].segments).toHaveLength(2);
    expect(result.groups[0].segments[0]).toMatchObject({
      airline: "Kenya Airlines",
      dateLabel: "Thu 1 Oct",
      destination: "Nairobi",
      flightNumber: "203",
      origin: "Mumbai",
    });
    expect(result.errors).toHaveLength(0);
  });

  test("Reports flight rows missing flight numbers", () => {
    const workbook = workbookFromSheets({
      DEL: [
        [
          "",
          "Date",
          "Airline",
          "Flight No",
          "Depart",
          "from",
          "Arrive",
          "at",
          "Duration",
          "Transit",
        ],
        [
          "",
          "Thu 1 Oct",
          "Ethiopian Airlines",
          "",
          "02:30:00",
          "Delhi",
          "06:30:00",
          "Addis Ababa",
          "6h 30m",
          "4h 15m",
        ],
      ],
    });
    const result = parseFlightWorkbook(workbook);
    expect(result.groups).toHaveLength(0);
    expect(result.errors[0].message).toContain("Flight No");
  });
});

describe("Imported spreadsheet dates", () => {
  const previousTimeZone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = previousTimeZone ?? "UTC";
  });

  test("Reads a named month as the day it says, in any time zone", () => {
    for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = timeZone;
      expect(
        ["05-Jan-2031", "5-jan-2031", "31-DEC-2030", "05 Jan 2031", "05/Jan/2031"].map(
          normalizeImportedDate
        )
      ).toEqual(["2031-01-05", "2031-01-05", "2030-12-31", "2031-01-05", "2031-01-05"]);
    }
  });

  test("Reads day-first numbers, ISO text and other text as before", () => {
    process.env.TZ = "Asia/Kolkata";
    expect(
      ["05/01/2031", "5.1.2031", "05-01-31", "2031-01-05", "05-Foo-2031", ""].map(
        normalizeImportedDate
      )
    ).toEqual(["2031-01-05", "2031-01-05", "2031-01-05", "2031-01-05", "05-Foo-2031", ""]);
  });

  test("Gives the same traveller identity for the older and the current export date format", () => {
    process.env.TZ = "Asia/Kolkata";
    const importKeys = ["12/06/1967", "12-Jun-1967"].map((dateOfBirth) => {
      const result = parsePassportWorkbook(
        workbookFromSheets({
          Passport: [
            ["SURNAME", "GIVEN NAME", "Passport Number", "Date of Birth As per passport"],
            ["ERIKSSON", "ANNA MARIA", "", dateOfBirth],
          ],
        })
      );
      return result.rows[0]?.importKey;
    });
    expect(importKeys[0]).toContain("1967-06-12");
    expect(importKeys[1]).toBe(importKeys[0]);
  });
});

describe("Dates and times typed in other ways", () => {
  const ZONES = ["UTC", "Asia/Kolkata", "America/New_York"];
  const zone = process.env.TZ ?? "UTC";
  afterEach(() => {
    process.env.TZ = zone;
  });

  test("Reads any way to write a named month as that day in every time zone", () => {
    const cells = [
      "12-Jun-1967",
      "12 June 1967",
      "Jun 12, 1967",
      "June 12 1967",
      "12th June, 1967",
      "Mon, 12 Jun 1967",
      "12-Jun-1967 00:00",
      "1967 Jun 12",
      "12-June-67",
      "12 06 1967",
      "1967/6/12",
    ];
    for (const name of ZONES) {
      process.env.TZ = name;
      expect(cells.map((cell) => normalizeImportedDate(cell, "past"))).toEqual(
        cells.map(() => "1967-06-12")
      );
    }
  });

  test("Reads a two-digit year as a birth in the past and an expiry in 20xx", () => {
    const sheet = {
      Passport: [
        [
          "SURNAME",
          "GIVEN NAME",
          "Date of Birth",
          "Passport Number",
          "Passport Issue Date",
          "Passport expiry date",
        ],
        ["SHAH", "RAVI", "12.06.67", "Z1234567", "01/01/20", "31/12/29"],
        ["SHAH", "ASHA", "12-Jun-05", "Z1234568", "01-Jan-99", "31-Dec-67"],
      ],
    };
    const { rows } = parsePassportWorkbook(workbookFromSheets(sheet));
    expect(rows.map((row) => row.passport)).toEqual([
      {
        dateOfBirth: "1967-06-12",
        expiryDate: "2029-12-31",
        issueDate: "2020-01-01",
        number: "Z1234567",
      },
      {
        dateOfBirth: "2005-06-12",
        expiryDate: "2067-12-31",
        issueDate: "1999-01-01",
        number: "Z1234568",
      },
    ]);
  });

  test.each(ZONES)("Reads Excel time cells as the time the sheet shows in %s", async (name) => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Flights");
    sheet.addRow([...FLIGHT_EXPORT_HEADER]);
    const row = sheet.addRow([
      "12 FEB",
      "AI",
      "AI101",
      9.5 / 24,
      "DEL",
      13.25 / 24,
      "DXB",
      26.5 / 24,
      0.75 / 24,
    ]);
    for (const column of [4, 6, 8, 9]) {
      row.getCell(column).numFmt = "hh:mm";
    }
    const file = new File([await workbook.xlsx.writeBuffer()], "flights.xlsx");
    process.env.TZ = name;
    const { groups } = await parseFlightWorkbookFile(file);
    expect(groups[0].segments[0]).toMatchObject({
      arriveTime: "13:15",
      departTime: "09:30",
      duration: "26:30",
      transit: "00:45",
    });
  });
});

describe("What a sheet does not say", () => {
  test("Reads back every visa status the CRM writes", () => {
    const statuses = [
      "Not Required",
      "Not Started",
      "Checklist Shared",
      "Documents Pending",
      "Documents Verified",
      "Appointment Scheduled",
      "Submitted",
      "Awaiting",
      "Approved",
      "Rejected",
      "Re-applied",
    ];
    expect(statuses.map((status) => normalizeVisaStatus(status))).toEqual(statuses);
  });

  test("Leaves out what has no column or a blank cell instead of guessing it", () => {
    const [passenger] = parsePassengerWorkbook(
      workbookFromSheets({
        Sheet1: [
          ["WILLING TO GO", "Name As per Govt. ID Proof", "Meal Preference"],
          ["CONFIRMED", "RAVI SHAH", ""],
        ],
      })
    ).rows;
    const [passport] = parsePassportWorkbook(
      workbookFromSheets({
        Passport: [
          ["SURNAME", "GIVEN NAME", "Passport expiry date", "Passport Number"],
          ["SHAH", "RAVI", "2031-01-05", ""],
        ],
      })
    ).rows;
    for (const row of [passenger, passport]) {
      for (const field of [
        "foodPreference",
        "paymentType",
        "roomType",
        "visaRequired",
        "passportStatus",
      ]) {
        expect([field, row[field]]).toEqual([field, undefined]);
      }
    }
  });

  test("Keeps two people of one name apart by their passport numbers", () => {
    const { rows } = parsePassengerWorkbook(
      workbookFromSheets({
        Sheet1: [
          ["WILLING TO GO", "Name As per Govt. ID Proof", "Passport no"],
          ["CONFIRMED", "RAVI SHAH", "Z1234567"],
          ["CONFIRMED", "RAVI SHAH", "Z7654321"],
        ],
      })
    );
    expect(new Set(rows.map((row) => row.importKey)).size).toBe(2);
  });
});
