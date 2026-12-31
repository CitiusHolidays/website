import { describe, expect, test } from "bun:test";
import { phoneRoute, readPhoneNumber } from "./phoneNumber";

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

describe("the channel for a number", () => {
  test.each([
    ["India", "+919999900001", "IN", "whatsapp"],
    ["the UK", "+442079460018", "GB", "whatsapp"],
    ["Sri Lanka, +94 beside India's +91", "+94112345678", "LK", "whatsapp"],
    ["the US", "+12025550143", "US", "rcs"],
    ["Canada, by its area code", "+14165550143", "CA", "rcs"],
    ["Jamaica, by its area code", "+18765550143", "JM", "whatsapp"],
    ["Kazakhstan, +7 then 7", "+77015550143", "KZ", "whatsapp"],
    ["Russia, +7 then 9", "+79165550143", "RU", "rcs"],
  ] as const)("%s", (_why, number, country, channel) => {
    expect(phoneRoute(number)).toEqual({ channel, country, kind: "channel" });
  });

  test.each([
    ["Cuba", "+5351234567", "CU"],
    ["Iran", "+989121234567", "IR"],
    ["North Korea", "+8501921234567", "KP"],
    ["Syria", "+963944567890", "SY"],
    ["Venezuela", "+584121234567", "VE"],
    ["Crimea, Ukrainian code", "+380652123456", "crimea"],
    ["Sevastopol, Ukrainian code", "+380692123456", "crimea"],
    ["Crimea, Russian code", "+79781234567", "crimea"],
    ["Donetsk", "+380622123456", "donetsk"],
    ["Donetsk, Russian code", "+79491234567", "donetsk"],
    ["Luhansk", "+380642123456", "luhansk"],
    ["Luhansk, Russian code", "+79591234567", "luhansk"],
  ])("%s is blocked", (_why, number, place) => {
    expect(phoneRoute(number)).toEqual({ kind: "blocked", place });
  });

  test("a Ukrainian mobile cannot say where its owner lives, so it is not blocked", () => {
    expect(phoneRoute("+380501234567")).toEqual({ channel: "rcs", country: "UA", kind: "channel" });
  });

  test.each([
    ["an unassigned dial code", "+9991234567"],
    ["an area code nobody has", "+12115550143"],
    ["a toll-free number", "+18005550143"],
    ["a US number one digit short", "+1202555014"],
    ["+7 then a digit no country uses", "+75015550143"],
    ["an Antarctic base", "+672123456"],
    ["the Vatican's unused code", "+3791234567"],
  ])("%s gets no channel", (_why, number) => {
    expect(phoneRoute(number)).toEqual({ kind: "country_unknown" });
  });
});
