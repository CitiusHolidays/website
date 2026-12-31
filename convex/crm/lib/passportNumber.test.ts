import { describe, expect, test } from "bun:test";
import { canBePassportNumber } from "./passportFields";

describe("A text that can be a passport number", () => {
  test.each([
    // The made-up numbers of the test data, and the forms of other countries, spaces and case included.
    ..."Z1234567 AK429734 L898902C3 UT1234AB k1234567 P0000001 W8888888".split(" "),
    "L898 902C3",
    " y7654321 ",
    "Z-1234567",
    "Z\u20111234567",
    // India, United States, Germany, France, Netherlands, Japan, Nepal, Bangladesh, Bhutan, China.
    ..."M1234567 A12345678 C01X00T47 12AB34567 NX7H5B2K6 TR1234567 PA0123456 EB0123456".split(" "),
    // Few digits, and numbers that begin like a word of the list.
    ..."CZ6XKLMNP CFGHJKLM5 NA1234567 TBA123456 NIL12345".split(" "),
    ..."G123456 E12345678 123456789 08AZ12345".split(" "),
  ])("%p counts", (text) => {
    expect(canBePassportNumber(text)).toBe(true);
  });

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
    "N-A 12122026",
    "awaited 15 Jan",
    "pending 2",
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
