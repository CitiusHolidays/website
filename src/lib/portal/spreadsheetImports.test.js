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
import {
  workbookArrayBufferFromSheets,
  workbookFromSheets,
  workbookRowsFromArrayBuffer,
} from "./workbookAdapter";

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

describe("Company sheets without a Dealer Name column", () => {
  const HEADINGS = ["Sr No", "Gender", "Surname", "Given Name", "Passport Number", "HUB"];
  const person = (surname, givenName, passport) => [1, "FEMALE", surname, givenName, passport, ""];
  const names = (result) => result.rows.map((row) => row.fullName);

  test("Reads the master list and never the people on a drop-out tab", () => {
    const sheets = {
      "Late Dropouts": [HEADINGS, person("GONE", "GITA", "Z0000003")],
      "Master List": [
        HEADINGS,
        person("SHAH", "ASHA", "Z0000001"),
        person("", "MEERA", "Z0000002"),
      ],
    };
    const travellers = parseTravellerMasterWorkbook(workbookFromSheets(sheets));

    expect(travellers.errors).toEqual([]);
    expect(travellers.rows.map((row) => row.givenName)).toEqual(["ASHA", "MEERA"]);
    expect(
      parsePassportWorkbook(workbookFromSheets(sheets)).rows.map((row) => row.givenName)
    ).toEqual(["ASHA", "MEERA"]);
  });

  for (const tab of ["Dropouts", "Drop Out", "dropped-out", "Cancelled", "Not travelling"]) {
    test(`Leaves out a tab named "${tab}"`, () => {
      const result = parsePassportWorkbook(
        workbookFromSheets({ [tab]: [HEADINGS, person("GONE", "GITA", "Z0000003")] })
      );
      expect(result.rows).toEqual([]);
    });
  }

  for (const tab of ["Final excl dropouts", "After cancellation", "Cancelled visas", "Guests"]) {
    test(`Still reads a tab named "${tab}"`, () => {
      const result = parsePassportWorkbook(
        workbookFromSheets({ [tab]: [HEADINGS, person("SHAH", "ASHA", "Z0000001")] })
      );
      expect(names(result)).toHaveLength(1);
    });
  }

  test("Reads one tab when none is called Master list, not every list of the same people", () => {
    const result = parseTravellerMasterWorkbook(
      workbookFromSheets({
        Guests: [HEADINGS, person("SHAH", "ASHA", "Z0000001")],
        Rooming: [
          ["Surname", "Given Name", "Room"],
          ["SHAH", "ASHA", "Twin"],
        ],
      })
    );
    expect(names(result)).toHaveLength(1);
  });

  test("Still reads every tab that has a Dealer Name", () => {
    const headings = [...HEADINGS, "Dealer Name"];
    const result = parseTravellerMasterWorkbook(
      workbookFromSheets({
        East: [headings, [...person("SHAH", "ASHA", "Z0000001"), "A"]],
        West: [headings, [...person("RAO", "MEERA", "Z0000002"), "B"]],
      })
    );
    expect(names(result)).toHaveLength(2);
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

  const flightSheet = (...rows) =>
    parseFlightWorkbook(workbookFromSheets({ Goa: [[...FLIGHT_EXPORT_HEADER], ...rows] }));
  const DAY_ONE = ["12-Jan-27", "Test Air", "TA 101", "10:00", "DEL", "12:00", "GOI", "2h", ""];
  const daysOf = ({ groups }) => groups.flatMap(({ segments }) => segments.map((s) => s.dateLabel));

  test("Takes a flight that is in the sheet twice once, and says which row was left out", () => {
    const typedOtherwise = ["2027-01-12", "TEST AIR", "ta-101", "10:00", "del", "12:00", "goi"];
    const result = flightSheet(DAY_ONE, DAY_ONE, typedOtherwise);
    expect(daysOf(result)).toEqual(["12-Jan-27"]);
    expect(result.errors).toEqual([]);
    expect(
      result.repeated.map(({ message, sourceRowNumber }) => [sourceRowNumber, message])
    ).toEqual(
      [3, 4].map((row) => [row, "TA 101 on 12-Jan-27 is already in row 2, so it is added once."])
    );
  });

  test("Keeps two flights whose number is not known yet, unless the rows say all the same", () => {
    const unknown = DAY_ONE.with(2, "-");
    const later = unknown.with(3, "18:00").with(5, "20:00");
    const { groups, repeated } = flightSheet(unknown, later, unknown);
    expect(groups[0].segments.map(({ departTime }) => departTime)).toEqual(["10:00", "18:00"]);
    expect(repeated.map(({ sourceRowNumber }) => sourceRowNumber)).toEqual([4]);
  });

  // Date, airline, number, departure, from, arrival, to, duration, transit.
  const DETAILS = [1, 3, 5, 7, 8];

  test("Fills what the first row of a flight leaves empty from the second, and says so", () => {
    const bare = DETAILS.reduce((row, at) => row.with(at, at === 8 ? "-" : ""), DAY_ONE);
    const { groups, repeated } = flightSheet(bare, DAY_ONE.with(8, "4h 15m"));
    expect(groups[0].segments).toMatchObject([
      {
        airline: "Test Air",
        arriveTime: "12:00",
        departTime: "10:00",
        duration: "2h",
        transit: "4h 15m",
      },
    ]);
    expect(repeated[0].message).toBe(
      "TA 101 on 12-Jan-27 is already in row 2, so it is added once. Taken from this row: airline Test Air, departure time 10:00, arrival time 12:00, duration 2h, transit 4h 15m."
    );
  });

  test.each(DETAILS)("Names both words when two rows of a flight differ in column %i", (at) => {
    const first = DAY_ONE.with(8, "1h");
    const { groups, repeated } = flightSheet(first, first.with(at, "Other 9"));
    expect(Object.values(groups[0].segments[0])).toContain(first[at]);
    const { message } = repeated[0];
    expect(message).toContain("The rows differ. Used: ");
    expect(message).toContain(` ${first[at]}. Left out: `);
    expect(message).toContain("Other 9. If this row is right, take row 2 out of the file.");
  });

  test("Loses no word of a repeated flight, whichever cells are filled", () => {
    for (let filled = 0; filled < 2 ** (2 * DETAILS.length); filled += 1) {
      const rowWith = (shift, word) =>
        DETAILS.reduce(
          (row, at, index) =>
            row.with(at, Math.floor(filled / 2 ** (shift + index)) % 2 ? `${word}${at}` : ""),
          DAY_ONE
        );
      const rows = [rowWith(0, "first"), rowWith(DETAILS.length, "second")];
      const { groups, repeated } = flightSheet(...rows);
      const shown = JSON.stringify([groups, repeated]);
      const lost = rows.flatMap((row) =>
        DETAILS.map((at) => row[at]).filter((w) => w && !shown.includes(w))
      );
      expect(lost).toEqual([]);
      expect(groups[0].segments).toHaveLength(1);
    }
  });

  test("Keeps two flights of one number: on two days, on two legs, in two groups, or without a day", () => {
    const [nextDay, nextLeg] = [
      DAY_ONE.with(0, "13-Jan-27"),
      DAY_ONE.with(4, "GOI").with(6, "BLR"),
    ];
    const undated = [DAY_ONE.with(0, ""), DAY_ONE.with(0, "").with(3, "18:00")];
    const result = flightSheet(
      DAY_ONE,
      nextDay,
      nextLeg,
      ...undated,
      [],
      [...FLIGHT_EXPORT_HEADER],
      DAY_ONE
    );
    expect(result.repeated).toEqual([]);
    expect(result.groups.map(({ segments }) => segments.length)).toEqual([5, 1]);
  });

  test("Keeps every other flight on its saved row, so an import again takes the double one away", () => {
    const [second, third] = [DAY_ONE.with(0, "13-Jan-27"), DAY_ONE.with(0, "14-Jan-27")];
    const { groups } = flightSheet(DAY_ONE, DAY_ONE, second, third);
    expect(groups[0].segments.map(({ segmentIndex }) => segmentIndex)).toEqual([0, 2, 3]);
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
        [
          "05-Jan-2031",
          "5-jan-2031",
          "31-DEC-2030",
          "05 Jan 2031",
          "05/Jan/2031",
          "05-January-2031",
          "5 January 2031",
          "January 5, 2031",
          "Jan 5, 2031",
          "05 January 2031",
        ].map(normalizeImportedDate)
      ).toEqual([
        "2031-01-05",
        "2031-01-05",
        "2030-12-31",
        "2031-01-05",
        "2031-01-05",
        "2031-01-05",
        "2031-01-05",
        "2031-01-05",
        "2031-01-05",
        "2031-01-05",
      ]);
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

  test("Rejects malformed calendar dates without rolling them over", () => {
    const malformed = [
      "31-Feb-2031",
      "32-Jan-2031",
      "00-Jan-2031",
      "29-Feb-2031",
      "31-Feb-31",
      "31-February-2031",
      "February 31, 2031",
      "31 February 2031",
      "29-February-2031",
      "February 29, 2031",
      "12-Jun-203",
      "June 12, 203",
      "12-Jun-2",
      "June 12, 2",
      "12-Jun-20311",
      "31/02/2031",
      "29/02/2031",
      "00/01/2031",
      "2031-02-31",
      "2031-01-32",
      "2031-02-29",
    ];
    for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = timeZone;
      expect(malformed.map(normalizeImportedDate)).toEqual(malformed);
    }
  });

  test("Accepts real leap days in every supported date format and time zone", () => {
    for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = timeZone;
      expect(
        [
          "29-Feb-2028",
          "29-Feb-2032",
          "29/02/2028",
          "2032-02-29",
          "29-Feb-28",
          "29-February-2028",
          "29 February 2028",
          "February 29, 2028",
          "Feb 29, 28",
        ].map(normalizeImportedDate)
      ).toEqual([
        "2028-02-29",
        "2032-02-29",
        "2028-02-29",
        "2032-02-29",
        "2028-02-29",
        "2028-02-29",
        "2028-02-29",
        "2028-02-29",
        "2028-02-29",
      ]);
    }
  });

  test("Leaves a malformed named expiry date as raw text on the parsed row", () => {
    const result = parsePassportWorkbook(
      workbookFromSheets({
        Passport: [
          ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
          ["ERIKSSON", "ANNA", "X0000001", "31-Feb-2031"],
        ],
      })
    );
    expect(result.rows[0]?.passport.expiryDate).toBe("31-Feb-2031");
  });

  test("Leaves impossible full-month dates and malformed named years as raw text on the parsed row", () => {
    for (const expiryDate of ["31-February-2031", "February 31, 2031", "12-Jun-203"]) {
      const result = parsePassportWorkbook(
        workbookFromSheets({
          Passport: [
            ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
            ["ERIKSSON", "ANNA", "X0000001", expiryDate],
          ],
        })
      );
      expect(result.rows[0]?.passport.expiryDate).toBe(expiryDate);
    }
  });

  test("Reads two-digit years of every date but a birth date: named months by century, numbers as 20xx", () => {
    for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = timeZone;
      const named = ["12-Jun-67", "12 Jun 67", "12 June 67", "June 12, 67", "Jun 12, 67"];
      expect(named.map(normalizeImportedDate)).toEqual([
        "1967-06-12",
        "1967-06-12",
        "1967-06-12",
        "1967-06-12",
        "1967-06-12",
      ]);
      expect(
        ["12-Jun-49", "12-Jun-50", "June 12, 49", "June 12, 50"].map(normalizeImportedDate)
      ).toEqual(["2049-06-12", "1950-06-12", "2049-06-12", "1950-06-12"]);
      expect(["12/06/67", "05-01-31"].map(normalizeImportedDate)).toEqual([
        "2067-06-12",
        "2031-01-05",
      ]);
    }
    process.env.TZ = "UTC";

    const result = parsePassportWorkbook(
      workbookFromSheets({
        Passport: [
          ["SURNAME", "GIVEN NAME", "Passport Number", "Date of Birth As per passport"],
          ["ERIKSSON", "ANNA", "", "12-Jun-67"],
        ],
      })
    );
    expect(result.rows[0]?.passport.dateOfBirth).toBe("1967-06-12");
    expect(result.rows[0]?.importKey).toContain("1967-06-12");
  });

  test("Reads an Excel date cell as the same day in New York and Kolkata", async () => {
    const buffer = await workbookArrayBufferFromSheets({
      Passport: [
        ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
        ["ERIKSSON", "ANNA", "X0000001", new Date("2031-01-05T00:00:00.000Z")],
      ],
    });
    const view = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer);
    const bytes = view.slice();
    const readExpiryIn = async (timeZone) => {
      process.env.TZ = timeZone;
      const workbook = await workbookRowsFromArrayBuffer(bytes.buffer);
      return parsePassportWorkbook(workbook).rows[0]?.passport.expiryDate;
    };
    const results = [await readExpiryIn("America/New_York"), await readExpiryIn("Asia/Kolkata")];
    expect(results).toEqual(["2031-01-05", "2031-01-05"]);
  });

  test("Rejects rollover, extra digits and malformed suffixes without falling back to Date", () => {
    const malformed = [
      "2031/02/31",
      "31 Feb 2031 00:00",
      "12/06/203",
      "2031-02-28Tgarbage",
      "2031-02-285",
      "2031/02/285",
      "2031-01-04 Typo",
      "15 Mar 2028 garbage",
    ];
    const valid = [
      "2031-6-12",
      "2031-02-28T10:30:00.000Z",
      "15 Mar 2028 00:00",
      "2031-02-28 10:30",
    ];
    for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = timeZone;
      expect(malformed.map(normalizeImportedDate)).toEqual(malformed);
      expect(valid.map(normalizeImportedDate)).toEqual([
        "2031-06-12",
        "2031-02-28",
        "2028-03-15",
        "2031-02-28",
      ]);
    }
  });

  test("Parses malformed and valid suffixed expiry dates the same way in every time zone", () => {
    const cases = [
      ["2031/02/31", "2031/02/31"],
      ["31 Feb 2031 00:00", "31 Feb 2031 00:00"],
      ["2031-02-28Tgarbage", "2031-02-28Tgarbage"],
      ["2031-6-12", "2031-06-12"],
      ["2031-02-28T10:30:00.000Z", "2031-02-28"],
      ["15 Mar 2028 00:00", "2028-03-15"],
    ];
    for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
      process.env.TZ = timeZone;
      for (const [input, expected] of cases) {
        const result = parsePassportWorkbook(
          workbookFromSheets({
            Passport: [
              ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
              ["ERIKSSON", "ANNA", "X0000001", input],
            ],
          })
        );
        expect(result.rows[0]?.passport.expiryDate).toBe(expected);
      }
    }
  });

  test("Keeps repeated or mixed timestamp delimiters as raw expiry text in every time zone", () => {
    const savedTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const expiryDate of [
          "2031-02-28TT10:30Z",
          "2031-02-28\u00A0T10:30Z",
          "2031-02-28  10:30Z",
          "2031-02-28\t10:30Z",
          "28\u00A0February 2031\u00A0T10:30Z",
          "28 February 2031TT10:30Z",
          "2031-02-28\u2003T10:30Z",
          "2031-02-28\r\n10:30Z",
          "28\nFebruary 2031",
        ]) {
          expect(normalizeImportedDate(expiryDate)).toBe(expiryDate);
          const result = parsePassportWorkbook(
            workbookFromSheets({
              Passport: [
                ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
                ["ERIKSSON", "ANNA", "X0000001", expiryDate],
              ],
            })
          );
          expect(result.rows[0]?.passport.expiryDate).toBe(expiryDate);
        }
      }
    } finally {
      process.env.TZ = savedTimeZone ?? "UTC";
    }
  });

  test("Reads horizontal whitespace inside named dates in every time zone", () => {
    const savedTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const expiryDate of [
          "28\u00A0February 2031",
          "February\u202F28, 2031",
          "28\tFebruary 2031",
          "28\u00A0February 2031 10:30Z",
          "February\u202F28, 2031 10:30Z",
          "28\tFebruary 2031 10:30Z",
        ]) {
          expect(normalizeImportedDate(expiryDate)).toBe("2031-02-28");
          const result = parsePassportWorkbook(
            workbookFromSheets({
              Passport: [
                ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
                ["ERIKSSON", "ANNA", "X0000001", expiryDate],
              ],
            })
          );
          expect(result.rows[0]?.passport.expiryDate).toBe("2031-02-28");
        }
      }
    } finally {
      process.env.TZ = savedTimeZone ?? "UTC";
    }
  });

  test("Normalizes one to nine fractional ISO second digits and rejects zero or ten in every time zone", () => {
    const savedTimeZone = process.env.TZ;
    try {
      for (const timeZone of ["Asia/Kolkata", "UTC", "America/New_York"]) {
        process.env.TZ = timeZone;
        for (const input of [
          "2031-02-28T10:30:00.1Z",
          "2031-02-28T10:30:00.1234Z",
          "2031-02-28T10:30:00.123456Z",
          "2031-02-28T10:30:00.123456789Z",
        ]) {
          expect(normalizeImportedDate(input)).toBe("2031-02-28");
          const result = parsePassportWorkbook(
            workbookFromSheets({
              Passport: [
                ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
                ["ERIKSSON", "ANNA", "X0000001", input],
              ],
            })
          );
          expect(result.rows[0]?.passport.expiryDate).toBe("2031-02-28");
        }
        for (const input of ["2031-02-28T10:30:00.Z", "2031-02-28T10:30:00.1234567890Z"]) {
          expect(normalizeImportedDate(input)).toBe(input);
          const result = parsePassportWorkbook(
            workbookFromSheets({
              Passport: [
                ["SURNAME", "GIVEN NAME", "Passport Number", "Passport expiry date"],
                ["ERIKSSON", "ANNA", "X0000001", input],
              ],
            })
          );
          expect(result.rows[0]?.passport.expiryDate).toBe(input);
        }
      }
    } finally {
      process.env.TZ = savedTimeZone ?? "UTC";
    }
  });
});

describe("Dates, times and words the sheet shows", () => {
  const ZONES = ["UTC", "Asia/Kolkata", "America/New_York"];
  const zone = process.env.TZ ?? "UTC";
  afterEach(() => {
    process.env.TZ = zone;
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

  test("Reads back every visa status the CRM writes", () => {
    const statuses = [
      "Not Required",
      "Visa on Arrival",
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
    expect(["No visa needed", "visa on arrival", "VOA"].map(normalizeVisaStatus)).toEqual([
      "Not Required",
      "Visa on Arrival",
      "Visa on Arrival",
    ]);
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

describe("Duplicate passenger rows keep the same identity in either order", () => {
  const HEADER = [
    "WILLING TO GO",
    "Name As per Govt. ID Proof",
    "Date of Birth",
    "Contact No.",
    "Passport no ",
  ];
  const BLANK = ["CONFIRMED", "RAVI SHAH", "12/06/1980", "9811100001", ""];
  const NUMBERED = ["CONFIRMED", "RAVI SHAH", "12/06/1980", "9811100001", "Z1234567"];

  const parseOrder = (cells) => {
    const parsed = parsePassengerWorkbook(
      workbookFromSheets({ Sheet1: [HEADER, ...cells.map((cell) => [...cell])] })
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.skipped).toEqual([]);
    expect(parsed.rows).toHaveLength(2);
    return parsed.rows.map(({ id: _id, sourceRowNumber: _sourceRowNumber, ...row }) => row);
  };

  test("Saves the same parsed rows and identities whether the blank or the passport row comes first", () => {
    const blankFirst = parseOrder([BLANK, NUMBERED]);
    const passportFirst = parseOrder([NUMBERED, BLANK]);
    const byKey = (rows) =>
      [...rows].sort((left, right) => left.importKey.localeCompare(right.importKey));
    expect(byKey(blankFirst)).toEqual(byKey(passportFirst));
    expect(byKey(blankFirst).map((row) => row.importKey)).toEqual([
      "passport:Z1234567",
      "ravi-shah|1980-06-12|9811100001",
    ]);
    expect(blankFirst.map((row) => row.importKey)).toEqual([
      "ravi-shah|1980-06-12|9811100001",
      "passport:Z1234567",
    ]);
    expect(passportFirst.map((row) => row.importKey)).toEqual([
      "passport:Z1234567",
      "ravi-shah|1980-06-12|9811100001",
    ]);
  });
});
