import { describe, expect, test } from "bun:test";
import { canBePassportNumber, normalizePassportNumber, storedLastFours } from "./passportFields";

const NUMBERS = [
  // The made-up numbers of the test data, and the forms of other countries.
  ..."Z1234567 AK429734 L898902C3 UT1234AB k1234567 P0000001 W8888888".split(" "),
  // India, United States, Germany, France, Netherlands, Japan, Nepal, Bangladesh, Bhutan, China, Pakistan.
  ..."M1234567 A12345678 C01X00T47 12AB34567 NX7H5B2K6 TR1234567 PA0123456 EB0123456".split(" "),
  ..."G123456 E12345678 123456789 08AZ12345 NA1234567 NA987654 AB1234567".split(" "),
  // Few digits.
  ..."CZ6XKLMNP CFGHJKLM5".split(" "),
];
const LETTERS_FIRST = /^([A-Z]+)(?=\d)/i;

describe("A text that can be a passport number", () => {
  test.each([
    ...NUMBERS,
    "L898 902C3",
    "IND Z1234567",
    "NWEABC123",
    " y7654321 ",
    "Z\u20111234567",
  ])("%p counts", (text) => {
    expect(canBePassportNumber(text)).toBe(true);
  });

  test.each(NUMBERS)(
    "%p counts with a space or a dash after its letters, in any case",
    (number) => {
      for (const gap of [" ", "-", " - ", "\u2013"]) {
        const spaced = number.replace(LETTERS_FIRST, `$1${gap}`);
        expect({ is: canBePassportNumber(spaced), spaced }).toEqual({ is: true, spaced });
        expect(canBePassportNumber(spaced.toLowerCase())).toBe(true);
      }
    }
  );

  test.each([
    ..."N/A NA - -- PENDING TBA nil Applied x 0 UNKNOWN 1234 A12 TBC none same AWAITED2".split(" "),
    "",
    "To be shared",
    "To follow",
    "applied 12/12/2026",
    "applied 12-12-2026",
    "Applied 121226",
    "applied12122026",
    "TBA 12-12-26",
    "TBC 2027",
    "NA 12122026",
    "NA 12-12-2026",
    "NA 2026-12-12",
    "NA 121226",
    "NA 2027",
    "NA 15 Jan 2027",
    "N/A 1234567",
    "N-A 12122026",
    "awaited 15 Jan",
    "pending 2",
    "in process 2",
    "In Process 2026",
    "renewal 2026",
    "renewal/2026",
    "renewal2026",
    "will send 123",
    "sent, 12345",
    "with agent 12",
    "same 12345",
    "none 12345",
    "ABCDEFGH",
    "NOT AVAILABLE",
    "applied on 12/12/2026",
    "Z1234567 (old)",
    "1234567890123456",
  ])("%p does not", (text) => {
    expect(canBePassportNumber(text)).toBe(false);
  });
});

describe("A passport number as compared", () => {
  test.each([
    ..."Z-1234567 z1234567 Z\u20101234567 Z\u20111234567 Z\u20131234567 Z\u20141234567".split(" "),
    ..."Z\u22121234567 Z\u00AD1234567 -Z12-345-67-".split(" "),
    " Z - 123 4567 ",
  ])("%p is Z1234567", (text) => {
    expect(normalizePassportNumber(text)).toBe("Z1234567");
  });

  test("Its last four are found however an older record cut them", () => {
    expect(storedLastFours("4567")).toEqual(
      expect.arrayContaining(["4567", "-567", "5-67", "56-7", " 567", "5 67", "56 7"])
    );
  });
});
