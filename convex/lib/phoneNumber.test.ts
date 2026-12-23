import { describe, expect, test } from "bun:test";
import { phoneChannel, readPhoneNumber } from "./phoneNumber";

// Numbers reserved for fiction (UK Ofcom, US 555-01xx) and the synthetic Indian ones used here.
describe("reading a phone number", () => {
  test.each([
    ["+91 99999 00001", "+919999900001"],
    ["  +91-99999-00001 ", "+919999900001"],
    ["0091 99999 00001", "+919999900001"],
    ["+44 (0)20 7946 0018", "+442079460018"],
    ["+1 (202) 555-0143", "+12025550143"],
  ])("%s has its country code", (raw, number) => {
    expect(readPhoneNumber(raw)).toEqual({ kind: "international", number });
  });

  test.each([
    ["ten bare digits are not assumed to be Indian", "9999900001"],
    ["a bare 91 may be the start of a number", "91 99999 00001"],
    ["a trunk zero is not a country code", "099999 00001"],
    ["no country code starts with zero", "+0 99999 00001"],
    ["too short", "+91 999"],
    ["too long", "+91 99999 00001 99999"],
    ["two numbers", "+91 99999 00001 / +91 99999 00002"],
    ["words", "N/A from legacy import"],
    ["empty", ""],
  ])("%s", (_why, raw) => {
    expect(readPhoneNumber(raw)).toEqual({ kind: "country_code_missing" });
  });
});

test("India is reached by WhatsApp, every other country by RCS", () => {
  expect(phoneChannel("+919999900001")).toBe("whatsapp");
  expect(phoneChannel("+442079460018")).toBe("rcs");
  expect(phoneChannel("+12025550143")).toBe("rcs");
  // Pakistan is +92 and Sri Lanka +94: only +91 is India.
  expect(phoneChannel("+94112345678")).toBe("rcs");
});
