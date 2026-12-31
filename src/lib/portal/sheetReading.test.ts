import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import type { SheetChoices } from "./sheetReading";
import {
  parseFlightWorkbookFile,
  parsePassengerWorkbookFile,
  parsePassportWorkbookFile,
  parseRoomingWorkbookFile,
  parseTravellerMasterWorkbookFile,
  parseVisaWorkbookFile,
} from "./spreadsheetImports";
import { type WorkbookRow, workbookArrayBufferFromSheets } from "./workbookAdapter";

/** Made-up people in the layouts companies send. Each sheet goes through a real .xlsx file. */

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const fileOf = (content: BlobPart, name = "guests.xlsx") => new File([content], name);
const sheetFile = async (sheets: Record<string, WorkbookRow[]>) =>
  fileOf(await workbookArrayBufferFromSheets(sheets));
async function builtFile(build: (workbook: ExcelJS.Workbook) => void) {
  const workbook = new ExcelJS.Workbook();
  build(workbook);
  return fileOf(await workbook.xlsx.writeBuffer());
}
const traveller = async (sheets: Record<string, WorkbookRow[]>) =>
  parseTravellerMasterWorkbookFile(await sheetFile(sheets));
const tabChoice = (tab: string, choice: { columns?: [number, string][]; read?: boolean }) =>
  ({
    tabs: new Map([[tab, { ...choice, columns: choice.columns && new Map(choice.columns) }]]),
  }) satisfies SheetChoices;
const nameOf = ({ fullName }: { fullName: string }) => fullName;

describe("The sheet that staff could not import", () => {
  const HEADINGS = [
    "Sr No",
    "Gender",
    "Surname",
    "Given Name",
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "Date of Birth As per passport",
    "Place of Issue",
    "Contact No",
    "Email Id",
    "HUB",
    "Visa Satus / Valid Visa",
    "Airlines",
  ];
  const VISAS = ["Issued", "Valid Visa", "Valid visa", "Self Visa", "Emcee"];
  const people = Array.from(
    { length: 608 },
    (_, index): WorkbookRow => [
      index + 1,
      index % 2 ? "MALE" : "FEMALE",
      index < 24 ? "" : `Synthetic${index}`,
      `Guest ${index}`,
      index >= 600 && index < 607 ? "" : `T${1_000_000 + index}`,
      day("2020-02-01"),
      day("2030-01-31"),
      day("1980-12-03"),
      "Mumbai",
      9_000_000_000 + index,
      `guest${index}@example.test`,
      "BOM",
      index < 84 ? VISAS[index % VISAS.length] : "",
      index % 3 ? "FIT" : "AirIndia Ex Mum",
    ]
  );
  const dropouts = Array.from(
    { length: 23 },
    (_, index): WorkbookRow =>
      index % 2
        ? [index + 1, "Drop Out", "Drop Out", "Drop Out", `Gone${index}`, "Drop Out", "Drop Out"]
        : [index + 1, "MALE", `P${index}`, "JB1", `Gone${index}`, "Guest", `D${2_000_000 + index}`]
  );
  const sheets = {
    "Hotel Artist": [
      ["Hotel", "Type", "Rooms", "Category", "Date", "Early Checkin"],
      ["Synthetic Palace", "Artist", 12, "Deluxe", day("2027-02-01"), "Yes"],
    ],
    "Late Dropouts": [
      ["Sr No", "Gender", "PoornataID", "JB", "Surname", "Given Name", "Passport Number"],
      ...dropouts,
    ],
    "Master List": [HEADINGS, ...people],
  };

  test("Goes into the traveller import as it is", async () => {
    const { errors, reading, rows, skipped } = await traveller(sheets);
    expect([rows.length, errors.length, skipped.length]).toEqual([608, 0, 0]);
    expect(reading.problem).toBe("");
    expect(rows[0]).toMatchObject({ fullName: "Guest 0", givenName: "Guest 0", surname: "" });
    expect(rows[100]).toMatchObject({
      contactNo: "9000000100",
      email: "guest100@example.test",
      fullName: "Synthetic100 Guest 100",
      gender: "Female",
      passport: {
        dateOfBirth: "1980-12-03",
        expiryDate: "2030-01-31",
        issueDate: "2020-02-01",
        number: "T1000100",
        placeOfIssue: "Mumbai",
      },
      sourceDealerName: "",
      sourceRsoName: "",
      travelHub: "BOM",
    });
    const [list] = reading.tabs;
    expect(list).toMatchObject({ isRead: true, name: "Master List", rowCount: 608 });
    expect(list?.columns.filter(({ field }) => !field).map(({ heading }) => heading)).toEqual([
      "Sr No",
      "Airlines",
    ]);
    expect(reading.notes).toEqual(["Visa status, not understood and left out: “Emcee” (16 rows)."]);
    const visas = rows.slice(0, 5).map(({ visaStatus }) => visaStatus);
    expect(visas).toEqual(["Approved", "Approved", "Approved", "Not Required", undefined]);
  });

  test("Names the other tabs with their counts and reads neither of them", async () => {
    const { reading } = await traveller(sheets);
    expect(reading.tabs.map(({ isRead, name, rowCount }) => [name, isRead, rowCount])).toEqual([
      ["Master List", true, 608],
      ["Hotel Artist", false, 1],
      ["Late Dropouts", false, 23],
    ]);
  });

  const KINDS = {
    passenger: parsePassengerWorkbookFile,
    passport: parsePassportWorkbookFile,
    rooming: parseRoomingWorkbookFile,
    traveller: parseTravellerMasterWorkbookFile,
    visa: parseVisaWorkbookFile,
  };
  for (const [kind, parse] of Object.entries(KINDS)) {
    test(`People who dropped out never come in by themselves: ${kind}`, async () => {
      const { reread, rows } = await parse(await sheetFile(sheets));
      expect(rows.length).toBe(608);
      expect(rows.some(({ sourceSheet }) => sourceSheet === "Late Dropouts")).toBe(false);
      // Added on purpose, the rows that say "Drop Out" themselves still stay out.
      const added = reread(tabChoice("Late Dropouts", { read: true }));
      expect(added.rows.length).toBe(608 + 12);
      expect(added.skipped.map(({ reason }) => reason)).toContain("The row says “Drop Out”.");
    });
  }

  test("A tab of cancelled people stays out though its rows say CONFIRMED", async () => {
    const headings = ["Name As per Govt. ID Proof", "WILLING TO GO"];
    const { rows } = await parsePassengerWorkbookFile(
      await sheetFile({
        Cancelled: [headings, ["GONE GUEST", "CONFIRMED"]],
        G1: [headings, ["ASHA VERMA", "CONFIRMED"]],
        G2: [headings, ["RAVI SHAH", "CONFIRMED"]],
      })
    );
    expect(rows.map(nameOf)).toEqual(["ASHA VERMA", "RAVI SHAH"]);
  });
});

describe("Sheets as companies send them", () => {
  test("First and last name, with a heading in capitals over two lines", async () => {
    const { rows } = await traveller({
      Sheet1: [
        ["FIRST\nNAME", "LAST\nNAME", "PASSPORT\nNO.", "MOBILE\nNO.", "D.O.B.", "SEX"],
        ["Asha", "Verma", "K1234567", 9_876_500_001, "05/03/1988", "F"],
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      contactNo: "9876500001",
      fullName: "Verma Asha",
      gender: "Female",
      givenName: "Asha",
      passport: { dateOfBirth: "1988-03-05", number: "K1234567" },
      surname: "Verma",
    });
  });

  test("One full name is kept whole, with a word about the passport", async () => {
    const { reading, rows } = await traveller({
      Guests: [["Full Name"], ["Asha Devi Verma"], ["Ravi Shah"]],
    });
    expect(rows.map(({ fullName, givenName, surname }) => [fullName, givenName, surname])).toEqual([
      ["Asha Devi Verma", "Asha Devi Verma", ""],
      ["Ravi Shah", "Ravi Shah", ""],
    ]);
    expect(reading.notes[0]).toContain("check each name against the passport");
  });

  test("A surname beside a full name or beside a given name", async () => {
    const { rows } = await traveller({
      Guests: [
        ["Surname", "Passenger Name", "Passport No"],
        ["Verma", "Asha Verma", "K1"],
        ["Shah", "Ravi", "K2"],
      ],
    });
    expect(rows.map(({ fullName, givenName, surname }) => [fullName, givenName, surname])).toEqual([
      ["Asha Verma", "Asha", "Verma"],
      ["Shah Ravi", "Ravi", "Shah"],
    ]);
  });

  test("Titles above, a total below, and rows without a person", async () => {
    const { errors, reading, rows, skipped } = await traveller({
      Guests: [
        ["SYNTHETIC CEMENT LTD"],
        ["Guest list for Bali, February 2027"],
        [],
        ["S.No", "Passenger Name", "Passport No", "Food Pref"],
        [1, "Asha Verma", "K1234567", "NV"],
        ["", "Bus 2"],
        ["S.No", "Passenger Name", "Passport No", "Food Pref"],
        [2, "Ravi Shah", "K1234568", "Jain"],
        [3],
        ["Total", "", "", 2],
      ],
    });
    expect(
      rows.map(({ foodPreference, fullName, sourceRowNumber }) => [
        fullName,
        foodPreference,
        sourceRowNumber,
      ])
    ).toEqual([
      ["Asha Verma", "Non-Veg", 5],
      ["Ravi Shah", "Jain", 8],
    ]);
    expect(errors.map(({ sourceRowNumber }) => sourceRowNumber)).toEqual([6]);
    expect(skipped.map(({ status }) => status)).toEqual(["Heading", "Total"]);
    expect(reading.tabs[0]?.sourceHeadingRow).toBe(4);
  });

  test("Headings on two rows with merged groups", async () => {
    const file = await builtFile((workbook) => {
      const sheet = workbook.addWorksheet("Guests");
      sheet.addRow(["S.No", "Passenger Name", "", "Passport", "", "", "Emergency Contact", ""]);
      sheet.addRow([
        "",
        "Surname",
        "Given Name",
        "No",
        "Issue Date",
        "Expiry Date",
        "Name",
        "Phone",
      ]);
      sheet.addRow([1, "Verma", "Asha", "K1234567", "01/02/2020", "31/01/2030", "Meera", "98765"]);
      for (const cells of ["A1:A2", "B1:C1", "D1:F1", "G1:H1"]) {
        sheet.mergeCells(cells);
      }
    });
    const { reading, rows } = await parseTravellerMasterWorkbookFile(file);
    expect(rows[0]).toMatchObject({
      contactNo: "",
      fullName: "Verma Asha",
      passport: { expiryDate: "2030-01-31", issueDate: "2020-02-01", number: "K1234567" },
    });
    expect(
      reading.tabs[0]?.columns.filter(({ field }) => !field).map(({ heading }) => heading)
    ).toEqual(["S.No", "Emergency Contact Name", "Emergency Contact Phone"]);
  });

  test("The list on another tab beside an empty one with the usual name", async () => {
    const { rows } = await traveller({
      "Master list": [["SURNAME", "GIVEN NAME", "Dealer Name"]],
      Sheet2: [
        ["Surname", "Given Name"],
        ["Verma", "Asha"],
      ],
    });
    expect(rows.map(nameOf)).toEqual(["Verma Asha"]);
  });

  test("A person on two tabs is read once, also when only one tab has the passport", async () => {
    const { reread } = await traveller({
      Delhi: [
        ["Surname", "Given Name", "Passport No"],
        ["Verma", "Asha", "K1"],
        ["Shah", "Ravi", "K2"],
      ],
      Rooms: [
        ["Full Name", "Room Type"],
        ["Asha Verma", "Twin"],
      ],
    });
    const { rows, skipped } = reread(tabChoice("Rooms", { read: true }));
    expect(rows).toHaveLength(2);
    expect(skipped.map(({ reason }) => reason)).toEqual([
      "This name is read already from Delhi row 2.",
    ]);
  });

  test("Dates as text, two-figure years and words for a missing passport", async () => {
    const { reading, rows } = await traveller({
      Guests: [
        ["Name as per passport", "DOB (DD/MM/YYYY)", "Passport Number", "Date of Expiry"],
        ["Asha Verma", "12/06/67", "Applied", "05-Jan-2031"],
        ["Ravi Shah", "25.12.1990", "N/A", "31/02/2030"],
      ],
    });
    expect(
      rows.map(({ passport }) => [passport.dateOfBirth, passport.number, passport.expiryDate])
    ).toEqual([
      ["1967-06-12", "", "2031-01-05"],
      ["1990-12-25", "", ""],
    ]);
    expect(reading.notes).toContain(
      "Passport expiry date, not understood and left out: “31/02/2030” (Guests row 3)."
    );
  });

  test("Asks before it reads dates that put the month first", async () => {
    const { reading, reread, rows } = await traveller({
      Guests: [
        ["Full Name", "DOB"],
        ["Asha Verma", "03/25/1988"],
        ["Ravi Shah", "04/05/1981"],
      ],
    });
    expect(rows).toHaveLength(0);
    expect(reading.dayOrderExample).toBe("03/25/1988");
    const dates = reread({ dayOrder: "month" }).rows.map(({ passport }) => passport.dateOfBirth);
    expect(dates).toEqual(["1988-03-25", "1981-04-05"]);
  });

  test("Ticketing takes a plain list and only the people who are going", async () => {
    const plain = await parsePassengerWorkbookFile(
      await sheetFile({
        A: [
          ["First Name", "Last Name", "International PNR", "Domestic PNR"],
          ["Asha", "Verma", "AB12CD", "XY34ZW"],
        ],
      })
    );
    expect(plain.rows[0]).toMatchObject({
      fullName: "Asha Verma",
      ticketing: { domesticPnr: "XY34ZW", internationalPnr: "AB12CD", internationalVendor: "" },
    });
    const answered = await parsePassengerWorkbookFile(
      await sheetFile({
        A: [
          ["Passenger Name", "Going"],
          ["Asha Verma", "Yes"],
          ["Ravi Shah", "No"],
        ],
      })
    );
    expect(answered.rows.map(nameOf)).toEqual(["Asha Verma"]);
    expect(answered.skipped.map(nameOf)).toEqual(["Ravi Shah"]);
  });

  test("Flights under other headings, with the route in one column", async () => {
    const { groups, reading } = await parseFlightWorkbookFile(
      await sheetFile({
        Group: [
          ["Travel Date", "Carrier", "Flight Number", "Sector", "Departure", "Arrival"],
          ["12-Feb-27", "Test Air", "TA 101", "BOM-DXB", "10:00", "12:15"],
        ],
      })
    );
    expect(reading.problem).toBe("");
    expect(groups[0]?.segments[0]).toMatchObject({
      arriveTime: "12:15",
      departTime: "10:00",
      destination: "DXB",
      flightNumber: "TA 101",
      origin: "BOM",
    });
  });
});

describe("Headings that need no question", () => {
  const PEOPLE = [
    ["Asha Verma", "A1000001"],
    ["Ravi K. Shah", "A1000002"],
  ];
  test.each(["Name (as per passport)", "Name", "Guest", "Passenger", "Traveller", "Pax"])(
    "%s beside a passport number is the person",
    async (heading) => {
      const { reading, rows } = await traveller({
        Sheet1: [[heading, "Passport No"], ...PEOPLE],
      });
      expect(rows.map(nameOf)).toEqual(["Asha Verma", "Ravi K. Shah"]);
      expect(reading.tabs[0]?.questions).toEqual([]);
    }
  );

  test("Still asks when the cells are companies, repeat, or stand beside no passport", async () => {
    const asked = async (rows: string[][]) =>
      (await traveller({ Sheet1: rows })).reading.tabs[0]?.questions.length;
    expect(
      await asked([
        ["Name", "Passport No"],
        ["Verma Traders", "A1"],
        ["Shah & Sons", "A2"],
      ])
    ).toBe(1);
    expect(
      await asked([
        ["Name", "Passport No"],
        ["Asha Verma", "A1"],
        ["Asha Verma", "A2"],
      ])
    ).toBe(1);
    expect(
      await asked([
        ["Name", "City"],
        ["Asha Verma", "Pune"],
        ["Ravi Shah", "Pune"],
      ])
    ).toBe(1);
  });

  test("Group and Batch are the trip's groups; both at once are a question", async () => {
    const sheet = (...groups: string[]) =>
      traveller({
        Sheet1: [
          ["Full Name", ...groups],
          ["Asha Verma", ...groups.map((_, at) => `B${at + 1}`)],
        ],
      });
    const read = await Promise.all(["Group", "Group No", "Batch"].map((heading) => sheet(heading)));
    expect(read.map(({ rows }) => rows[0]?.travelBatchReference)).toEqual(["B1", "B1", "B1"]);
    expect((await sheet("Group", "Batch")).reading.tabs[0]?.questions.join()).toContain(
      "could both be"
    );
  });

  test("1st Name, Employee Passport, TWN and Done are known", async () => {
    const { rows } = await traveller({
      Sheet1: [
        ["1st Name", "Last Name", "Employee Passport", "Room", "Visa Status"],
        ["Asha", "Verma", "A1000001", "TWN", "Done"],
      ],
    });
    expect(rows[0]).toMatchObject({
      givenName: "Asha",
      roomType: "Twin",
      surname: "Verma",
      visaStatus: "Approved",
    });
    expect(rows[0]?.passport.number).toBe("A1000001");
  });
});

describe("Faults that staff met on the live site", () => {
  const TEMPLATE = ["SURNAME", "GIVEN NAME", "Dealer Name", "Gender", "Passport Number"];

  test("One odd gender does not stop the upload, and its row is named", async () => {
    const { reading, rows } = await traveller({
      "Master list": [
        TEMPLATE,
        ["Verma", "Asha", "D", "FEMLAE", "K1"],
        ["Shah", "Ravi", "D", "Male", "K2"],
      ],
    });
    expect(rows.map(({ gender }) => gender)).toEqual(["", "Male"]);
    expect(reading.notes).toEqual([
      "Gender, not understood and left out: “FEMLAE” (Master list row 2).",
    ]);
  });

  test("People without a passport yet are not taken for one person", async () => {
    const words = ["NA", "N/A", "-", "TBA", "applied", "Applied for"];
    const { rows, skipped } = await traveller({
      "Master list": [
        TEMPLATE,
        ...words.flatMap((word, index) => [
          ["Verma", `A${index}`, "D", "", word],
          ["Shah", `B${index}`, "D", "", word],
        ]),
      ],
    });
    expect([rows.length, skipped.length]).toEqual([12, 0]);
    // "NA" says no more than a blank cell; a word is kept as staff wrote it, and is nobody's number.
    expect(new Set(rows.map(({ passport }) => passport.number))).toEqual(
      new Set(["", "TBA", "applied", "Applied for"])
    );
    expect(new Set(rows.map(({ passportStatus }) => passportStatus))).toEqual(new Set([undefined]));
    expect(rows.filter(({ importKey }) => importKey.startsWith("passport:"))).toEqual([]);
  });

  test("“NA” in any column says nothing", async () => {
    const words = ["NA", "N/A", "n.a.", "-", "nil", ""];
    const headings = [
      ...TEMPLATE,
      "Contact Number",
      "Date of Birth",
      "Passport Expiry",
      "Meal",
      "Hub",
    ];
    const wide = [...headings, "Travel Batch", "Parent/Guardian", "Remarks", "Visa Status"];
    const people = words.map((word, at) => ["Verma", `A${at}`, ...wide.slice(2).map(() => word)]);
    const { rows } = await traveller({ "Master list": [wide, ...people] });
    expect(rows).toHaveLength(words.length);
    for (const said of rows) {
      expect(said).toMatchObject({
        contactNo: "",
        foodPreference: undefined,
        guardians: [],
        passport: { dateOfBirth: "", expiryDate: "", number: "" },
        sourceDealerName: "",
        specialRequests: "",
        travelHub: "",
        visaStatus: undefined,
      });
    }
    // Only a blank cell takes a guest out of their batch.
    expect(rows.map(({ travelBatchReference }) => travelBatchReference)).toEqual([
      ...words.slice(1).map(() => undefined),
      "",
    ]);
  });

  test("A small block of names above the list is not taken for its headings", async () => {
    const { rows } = await traveller({
      Guests: [
        ["Surname", "Given Name"],
        ["Contact", "Person"],
        ["Sr", "Surname", "Given Name", "Passport Number", "Contact No"],
        [1, "Verma", "Asha", "K1234567", "98765"],
      ],
    });
    expect(rows.map(({ fullName, passport }) => [fullName, passport.number])).toEqual([
      ["Verma Asha", "K1234567"],
    ]);
  });

  test("Tells a tab of dropouts from a list without them", async () => {
    const list = (name: string): WorkbookRow[] => [
      ["Surname", "Given Name"],
      ["Guest", name],
    ];
    const readTab = async (name: string) =>
      (await traveller({ [name]: list("A") })).rows.length === 1;
    const names = ["Final excl dropouts", "After cancellation", "Cancelled visas", "Sheet1"];
    expect(await Promise.all(names.map(readTab))).toEqual([true, true, true, true]);
    const gone = [
      "Drop Out",
      "Late Dropouts",
      "Dropouts after 5 Feb",
      "CANCELLED",
      "Not travelling",
    ];
    expect(await Promise.all(gone.map(readTab))).toEqual([false, false, false, false, false]);
    const { reading } = await traveller({
      Delhi: list("A"),
      "Drop Out": list("B"),
      Mumbai: list("C"),
    });
    expect(reading.tabs.map(({ isRead, name, why }) => [name, isRead, why])).toEqual([
      ["Delhi", true, ""],
      ["Drop Out", false, "Its name says these are not going."],
      ["Mumbai", false, "Another tab has the list."],
    ]);
  });

  test("Every spelling of a meal is read the same under any headings", async () => {
    const meals: [string, string | undefined][] = [
      ["NV", "Non-Veg"],
      ["N.V.", "Non-Veg"],
      ["n/v", "Non-Veg"],
      ["N-Veg", "Non-Veg"],
      ["NON VEG", "Non-Veg"],
      ["Non Vegetarian", "Non-Veg"],
      ["Non-Vegeterian", "Non-Veg"],
      ["V", "Veg"],
      ["Pure Veg", "Veg"],
      ["Vegetarian", "Veg"],
      ["Jain Veg", "Jain"],
      ["Vegan", "Vegan"],
      ["Chicken", undefined],
      ["", undefined],
    ];
    const people = meals.map(([word], index) => ["Guest", `G${index}`, "D", `K${index}1`, word]);
    const own = ["SURNAME", "GIVEN NAME", "Dealer Name", "Passport Number", "Food Preference"];
    const other = ["Last Name", "First Name", "Dealer", "PP No", "Food"];
    const ticketing = [
      "SURNAME",
      "Name As per Govt. ID Proof",
      "Code",
      "Passport no",
      "Meal Preference",
    ];
    const passengerSheet = await sheetFile({ A: [ticketing, ...people] });
    const read = await Promise.all([
      traveller({ "Master list": [own, ...people] }),
      traveller({ "Master list": [other, ...people] }),
      parsePassengerWorkbookFile(passengerSheet),
    ]);
    for (const { reading, rows } of read) {
      expect(rows.map(({ foodPreference }) => foodPreference)).toEqual(
        meals.map(([, meal]) => meal)
      );
      expect(reading.notes.filter((note) => note.startsWith("Food"))).toHaveLength(1);
      expect(reading.notes.join(" ")).toContain("“Chicken”");
      expect(reading.notes.join(" ")).toContain("is saved as Veg. Correct the word");
    }
  });

  test("An issued visa is an approved one", async () => {
    const { rows } = await traveller({
      Guests: [
        ["Surname", "Given Name", "Visa Satus / Valid Visa"],
        ["Verma", "Asha", "Issued"],
        ["Shah", "Ravi", "Self Visa"],
      ],
    });
    expect(rows.map(({ visaStatus }) => visaStatus)).toEqual(["Approved", "Not Required"]);
  });
});

describe("Whose value a column holds", () => {
  const born = day("1988-03-05");
  const date = day("2030-01-31");

  test("Dates beside the passport number are the passport's, also in a sheet with a visa", async () => {
    const { reading, rows } = await traveller({
      A: [
        ["Full Name", "Passport No", "Date of Issue", "Date of Expiry", "Visa Status"],
        ["Asha Verma", "K1", day("2020-02-01"), date, "Issued"],
      ],
    });
    expect(reading.problem).toBe("");
    expect(rows[0]?.passport).toMatchObject({ expiryDate: "2030-01-31", issueDate: "2020-02-01" });
  });

  test("Dates after a visa number are a question", async () => {
    const { reading, reread, rows } = await traveller({
      A: [
        ["Full Name", "Passport No", "Visa No", "Expiry Date"],
        ["Asha Verma", "K1", "V1", date],
      ],
    });
    expect(rows).toHaveLength(0);
    expect(reading.problem).toContain("“Expiry Date” can be the passport's or another document's");
    const leftOut = reread(tabChoice("A", { columns: [[0, "fullName"]] }));
    expect(leftOut.rows[0]?.passport.expiryDate).toBe("");
  });

  test("Brackets with a format change nothing; brackets with somebody else are a question", async () => {
    const formats = await traveller({
      A: [
        [
          "Full Name (as in passport)",
          "DOB (DD/MM/YYYY)",
          "Mobile (with country code)",
          "Gender (M/F)",
        ],
        ["Asha Verma", born, "+91 98765 00001", "F"],
      ],
    });
    expect(formats.rows[0]).toMatchObject({
      contactNo: "+91 98765 00001",
      gender: "Female",
      passport: { dateOfBirth: "1988-03-05" },
    });
    for (const heading of ["Email (Manager)", "Email [HR]", "Email ID (Dealer)"]) {
      // biome-ignore lint/performance/noAwaitInLoops: one workbook after the other reads clearer.
      const { reading, rows } = await traveller({
        A: [
          ["Full Name", heading],
          ["Asha Verma", "boss@example.test"],
        ],
      });
      expect(rows).toHaveLength(0);
      expect(reading.problem).toContain(heading);
    }
    const beside = await traveller({
      A: [
        ["Full Name", "Email", "Email (Manager)"],
        ["Asha Verma", "asha@example.test", "boss@example.test"],
      ],
    });
    expect(beside.rows[0]?.email).toBe("asha@example.test");
  });

  test("The CRM's own headings never take a manager's email or a visa's dates either", async () => {
    const { rows } = await traveller({
      "Master list": [
        ["SURNAME", "GIVEN NAME", "Dealer Name", "Email (Manager)", "Visa No", "Expiry Date"],
        ["Verma", "Asha", "D", "boss@example.test", "V1", date],
      ],
    });
    expect(rows[0]?.email).toBeUndefined();
    expect(rows[0]?.passport.expiryDate).toBe("");
  });

  test("A year alone under the CRM's own headings is pointed out", async () => {
    const { reading, rows } = await traveller({
      "Master list": [
        ["SURNAME", "GIVEN NAME", "Dealer Name", "Date of Birth"],
        ["Verma", "Asha", "D", 1985],
      ],
    });
    expect(rows[0]?.passport.dateOfBirth).toBe("1985");
    expect(reading.notes).toContain(
      "Date of birth, not a full date, so check it after the upload: “1985” (Master list row 2)."
    );
  });
});

describe("What staff are asked and told", () => {
  test("“Name” alone can be a dealer, so staff say what it is", async () => {
    const { reading, reread, rows } = await traveller({
      Guests: [
        ["Name", "City"],
        ["Asha Verma", "Pune"],
      ],
    });
    expect(rows).toHaveLength(0);
    expect(reading.problem).toContain("It is not clear whether “Name” is the person's name");
    const chosen = reread(tabChoice("Guests", { columns: [[0, "fullName"]] }));
    expect(chosen.rows.map(nameOf)).toEqual(["Asha Verma"]);
    expect(chosen.reading.problem).toBe("");
  });

  test("Unknown headings are shown with samples, and the choice is used", async () => {
    const { reading, reread } = await traveller({
      Guests: [
        ["Naam", "Upnaam", "Doc"],
        ["Asha", "Verma", "K1234567"],
      ],
    });
    expect(reading.problem).toContain("No column with the person's name was recognised");
    expect(reading.tabs[0]?.columns).toEqual([
      { field: "", heading: "Naam", index: 0, samples: ["Asha"] },
      { field: "", heading: "Upnaam", index: 1, samples: ["Verma"] },
      { field: "", heading: "Doc", index: 2, samples: ["K1234567"] },
    ]);
    const columns: [number, string][] = [
      [0, "givenName"],
      [1, "surname"],
      [2, "passportNumber"],
    ];
    expect(reread(tabChoice("Guests", { columns })).rows[0]).toMatchObject({
      fullName: "Verma Asha",
      passport: { number: "K1234567" },
    });
  });

  test("Two columns that both fit are a question, unless they say the same", async () => {
    const headings = ["Full Name", "Mobile", "Phone No"];
    const different = await traveller({ A: [headings, ["Asha Verma", "98765", "02212345"]] });
    expect(different.reading.problem).toBe(
      "“Mobile” and “Phone No” could both be “Phone”. Say which one to use."
    );
    const same = await traveller({ A: [headings, ["Asha Verma", "98765", "98765"]] });
    expect(same.rows[0]?.contactNo).toBe("98765");
  });

  test("Every empty result has its own reason", async () => {
    const problemOf = async (sheets: Record<string, WorkbookRow[]>) =>
      (await traveller(sheets)).reading.problem;
    expect(await problemOf({ Sheet1: [] })).toContain("This workbook is empty");
    expect(await problemOf({ Sheet1: [["Surname", "Given Name"]] })).toContain(
      "no rows under them"
    );
    expect(
      await problemOf({
        Sheet1: [
          ["Surname", "Given Name", "Hub"],
          ["", "", "BOM"],
        ],
      })
    ).toContain("None of the 1 rows can be uploaded");
    expect(await problemOf({ "Cancelled list": [["Full Name"], ["Asha Verma"]] })).toContain(
      "No tab is chosen"
    );
  });

  test("A file that cannot be opened says why", async () => {
    const problemOf = (content: BlobPart, name: string) =>
      parseTravellerMasterWorkbookFile(fileOf(content, name)).then(
        () => "",
        (error: Error) => error.message
      );
    const old = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const mark = [..."EncryptedPackage"].flatMap((letter) => [letter.charCodeAt(0), 0]);
    expect(await problemOf(new Uint8Array([...old, ...mark]), "a.xlsx")).toContain(
      "has a password"
    );
    expect(await problemOf(new Uint8Array(old), "a.xlsx")).toContain("older Excel file");
    expect(await problemOf("", "a.xlsx")).toContain("is an empty file");
    expect(await problemOf("x", "a.xls")).toContain("is not an Excel workbook (.xlsx)");
    expect(await problemOf(new Uint8Array(26 * 1024 * 1024), "a.xlsx")).toContain("is too big");
  });
});
