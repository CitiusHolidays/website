import { afterEach, expect, setSystemTime, test } from "bun:test";
import { parsePassengerWorkbook } from "./spreadsheetImports";
import { workbookFromSheets } from "./workbookAdapter";

afterEach(() => setSystemTime());

/** Half past one at night on 11 January 2027 in India, which is still 10 January in UTC. */
const NIGHT_IN_INDIA = new Date("2027-01-10T20:00:00Z");

function birthDate(typed: string) {
  setSystemTime(NIGHT_IN_INDIA);
  const sheet = parsePassengerWorkbook(
    workbookFromSheets({
      Guests: [
        ["Full Name", "Passport Number", "Date of Birth"],
        ["Asha Testguest", "Z4619953", typed],
      ],
    })
  );
  return sheet.rows[0]?.passport?.dateOfBirth;
}

test("A baby born today in India keeps this year, also before half past five in the morning", () => {
  expect(birthDate("11/01/27")).toBe("2027-01-11");
});

test("A birthday that has not come yet belongs to the last century", () => {
  expect(birthDate("12/01/27")).toBe("1927-01-12");
});
