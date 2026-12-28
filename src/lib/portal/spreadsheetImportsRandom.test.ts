import { expect, test } from "bun:test";
import { forRandomCases, type RandomCase } from "../../../test-helpers/randomCases";
import { PASSENGER_EXPORT_HEADERS, ROOMING_EXPORT_HEADERS } from "./passengerSpreadsheetHeaders";
import { buildFlightWorkbook } from "./spreadsheetExports";
import {
  FLIGHT_EXPORT_HEADER,
  parseFlightWorkbook,
  parseFlightWorkbookFile,
  parsePassengerWorkbook,
  parsePassportWorkbookFile,
  parseRoomingWorkbook,
} from "./spreadsheetImports";
import {
  type WorkbookCellValue,
  type WorkbookRow,
  workbookArrayBufferFromSheets,
  workbookFromSheets,
} from "./workbookAdapter";

// The dates here are read on the clock of whoever runs them, as the upload window does. Some zones
// (Pacific/Apia, Pacific/Kiritimati) changed offset sign, so probe every year the tests generate.
const CLOCKS = Array.from({ length: 2060 - 1930 + 1 }, (_, index) =>
  new Date(1930 + index, 5, 12).getTimezoneOffset()
);
const AHEAD_OF_UTC = CLOCKS.some((clock) => clock < 0);
const BEHIND_UTC = CLOCKS.some((clock) => clock > 0);
const OFF_UTC = CLOCKS.some((clock) => clock !== 0);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const two = (value: number) => String(value).padStart(2, "0");

async function sheetFile(name: string, rows: WorkbookRow[]) {
  return new File([await workbookArrayBufferFromSheets({ [name]: rows })], "synthetic.xlsx");
}

function randomDay(random: RandomCase) {
  const year = random.int(1930, 2060);
  const month = random.int(1, 12);
  const day = random.int(1, new Date(year, month, 0).getDate());
  return { day, iso: `${year}-${two(month)}-${two(day)}`, month, year };
}

type Day = ReturnType<typeof randomDay>;

/** Uploads a passport sheet with these birth dates in it and answers the dates it read. */
async function birthDates(cells: WorkbookCellValue[]) {
  const headers = ["SURNAME", "GIVEN NAME", "Passport Number", "Date of Birth As per passport"];
  const rows = cells.map((cell, index) => ["Person", String(index), `P${index}`, cell]);
  const parsed = await parsePassportWorkbookFile(await sheetFile("Passport", [headers, ...rows]));
  return parsed.rows.map((row) => row.passport.dateOfBirth);
}

const NUMBER_FORMATS = [
  ({ iso }: Day) => iso,
  ({ day, month, year }: Day) => `${day}/${month}/${year}`,
  ({ day, month, year }: Day) => `${two(day)}/${two(month)}/${year}`,
  ({ day, month, year }: Day) => `${two(day)}-${two(month)}-${year}`,
  ({ day, month, year }: Day) => `${two(day)}.${two(month)}.${year}`,
  ({ day, month, year }: Day) => ` ${day}.${month}.${year} `,
];
const NAMED_MONTH_FORMATS = [
  ({ day, month, year }: Day) => `${day}-${MONTHS[month - 1]}-${year}`,
  ({ day, month, year }: Day) => `${two(day)} ${MONTHS[month - 1]} ${year}`,
  ({ day, month, year }: Day) => `${MONTHS[month - 1]} ${day}, ${year}`,
];

test("A date in numbers is read as the day it shows", async () => {
  await forRandomCases(20, async (random) => {
    const days = Array.from({ length: 20 }, () => randomDay(random));
    const cells = days.map((day) => random.pick(NUMBER_FORMATS)(day));
    expect(await birthDates(cells)).toEqual(days.map((day) => day.iso));
  });
});

// Known bug 2: behind UTC, an Excel date cell is read a day early. A date cell holds its day in UTC.
(BEHIND_UTC ? test.failing : test)("An Excel date cell is read as the day it shows", async () => {
  await forRandomCases(20, async (random) => {
    const days = Array.from({ length: 20 }, () => randomDay(random));
    const cells = days.map(({ day, month, year }) => new Date(Date.UTC(year, month - 1, day)));
    expect(await birthDates(cells)).toEqual(days.map((day) => day.iso));
  });
});

// Known bug 2: ahead of UTC, as in India, a day typed with its month's name is saved a day early.
// Whoever fixes it drops the marker.
(AHEAD_OF_UTC ? test.failing : test)(
  "A date with its month's name is read as that day",
  async () => {
    await forRandomCases(20, async (random) => {
      const days = Array.from({ length: 20 }, () => randomDay(random));
      const cells = days.map((day) => random.pick(NAMED_MONTH_FORMATS)(day));
      expect(await birthDates(cells)).toEqual(days.map((day) => day.iso));
    });
  }
);

// Known bug 2: off UTC, a time in an Excel time cell is read hours wrong.
(OFF_UTC ? test.failing : test)("A flight time in a time cell is the time it shows", async () => {
  await forRandomCases(20, async (random) => {
    const times = Array.from({ length: 10 }, () => [random.int(0, 23), random.int(0, 59)]);
    const rows = times.map(([hour, minute], index) => [
      "12 FEB",
      "AI",
      `AI ${index + 1}`,
      new Date(Date.UTC(1899, 11, 30, hour, minute)),
      "DEL",
      "13:15",
      "DXB",
      "3h",
      "-",
    ]);
    const { groups } = await parseFlightWorkbookFile(
      await sheetFile("Flights", [FLIGHT_EXPORT_HEADER, ...rows])
    );
    expect(groups[0]?.segments.map((segment) => segment.departTime)).toEqual(
      times.map(([hour, minute]) => `${two(hour)}:${two(minute)}`)
    );
  });
});

const maybe = (random: RandomCase, value: string) => (random.chance(4) ? "" : value);

test("Every row of a sheet is imported, named as a duplicate or named as a problem", async () => {
  await forRandomCases(100, (random) => {
    const passports = ["", "P1000001", "p1000001", "P1000002", "P1000003"];
    const rows = Array.from({ length: random.int(1, 12) }, () => {
      const cells = new Map([
        ["GIVEN NAME", maybe(random, random.pick(["Amit", "Meera", "Ravi"]))],
        ["ROOMING Category", maybe(random, random.pick(["Single", "Twin", "TRIPLE"]))],
        ["REMARKS", maybe(random, "Near the lift")],
        ["Passport Number", random.pick(passports)],
        ["SURNAME", maybe(random, random.pick(["Iyer", "Shah"]))],
      ]);
      return random.chance(8) ? [] : ROOMING_EXPORT_HEADERS.map((name) => cells.get(name) ?? "");
    });
    const filled = rows.flatMap((row, index) => (row.some(Boolean) ? [index + 2] : []));
    random.note(JSON.stringify(rows.map((row) => row.filter(Boolean))));

    const parsed = parseRoomingWorkbook(
      workbookFromSheets({ Rooming: [ROOMING_EXPORT_HEADERS, ...rows] })
    );
    const reported = [...parsed.rows, ...parsed.skipped, ...parsed.errors];
    expect(reported.map((row) => row.sourceRowNumber).sort((a, b) => a - b)).toEqual(filled);
    expect(new Set(parsed.rows.map((row) => row.importKey)).size).toBe(parsed.rows.length);
  });
});

function shuffled<Value>(random: RandomCase, values: Value[]) {
  const left = [...values];
  return values.flatMap(() => left.splice(random.int(0, left.length - 1), 1));
}

test("Moving a sheet's columns around changes nothing that is read from it", async () => {
  // Each VENDOR column belongs to the PNR column before it, so the two move together.
  const columns = PASSENGER_EXPORT_HEADERS.map((name, index) => ({ index, name }));
  const groups = columns
    .filter(({ name }) => name !== "VENDOR")
    .map((column) => [
      column,
      ...columns.filter(({ index, name }) => name === "VENDOR" && index === column.index + 1),
    ]);
  await forRandomCases(100, (random) => {
    const row = PASSENGER_EXPORT_HEADERS.map((name, index) =>
      name.startsWith("Passport") || name === "Date of Birth"
        ? maybe(random, "12/06/2031")
        : maybe(random, `Value ${index}`)
    );
    const moved = shuffled(random, groups).flat();
    random.note(moved.map((column) => column.name).join(", "));
    const read = (order: typeof columns) =>
      parsePassengerWorkbook(
        workbookFromSheets({
          Ticketing: [order.map(({ name }) => name), order.map(({ index }) => row[index])],
        })
      );
    expect(read(moved)).toEqual(read(columns));
  });
});

test("A flight sheet the portal exports is read back as the same flights", async () => {
  await forRandomCases(100, (random) => {
    const flights = Array.from({ length: random.int(1, 5) }, () => ({
      segments: Array.from({ length: random.int(1, 4) }, () => ({
        airline: maybe(random, "Synthetic Air"),
        arriveTime: maybe(random, `${two(random.int(0, 23))}:${two(random.int(0, 59))}`),
        dateLabel: maybe(random, `${random.int(1, 28)} ${random.pick(MONTHS)}`),
        departTime: maybe(random, `${two(random.int(0, 23))}${two(random.int(0, 59))}`),
        destination: maybe(random, "Dubai (DXB)"),
        duration: maybe(random, "3h 30m") || "-",
        flightNumber: `SY ${random.int(100, 999)}`,
        origin: maybe(random, "Mumbai (BOM)"),
        transit: maybe(random, "1h") || "-",
      })),
      sourceSheet: random.pick(["Flights", "Group A", "Group B"]),
      travelBatchReference: random.chance(2) ? `Series ${random.int(1, 3)}` : undefined,
    }));
    random.note(JSON.stringify(flights));

    const { errors, groups } = parseFlightWorkbook(buildFlightWorkbook(flights));
    expect(errors).toEqual([]);
    const names = [...new Set(flights.map((flight) => flight.sourceSheet))];
    const expected = names.flatMap((name) => flights.filter((row) => row.sourceSheet === name));
    expect(groups).toMatchObject(expected);
    expect(groups).toHaveLength(flights.length);
  });
});
