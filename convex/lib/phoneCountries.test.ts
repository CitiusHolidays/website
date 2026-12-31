import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  blockedPhonePlace,
  PHONE_COUNTRIES,
  type PhoneCountryCode,
  phoneCountry,
  READS_AS,
} from "./phoneCountries";
import { phoneRoute } from "./phoneNumber";

const [header, ...lines] = readFileSync(
  new URL("./phoneCountries.fixture.csv", import.meta.url),
  "utf8"
)
  .trim()
  .split("\n");
const isCountryCode = (code: string): code is PhoneCountryCode => code in PHONE_COUNTRIES;
const rows = lines.map((line) => {
  const [country, dialCode, channel, confidence] = line.split(",");
  if (!isCountryCode(country)) {
    throw new Error(`${country} is in the CSV but not in the table`);
  }
  return { channel, confidence, country, dialCode };
});

/** A number each country that shares a dial code really has. The others need only their code. */
const SHARED_CODE_NUMBERS = new Map<PhoneCountryCode, string>([
  ["AG", "+12685550143"],
  ["AI", "+12645550143"],
  ["AS", "+16845550143"],
  ["AX", "+35818123456"],
  ["BB", "+12465550143"],
  ["BM", "+14415550143"],
  ["BQ", "+5997171234"],
  ["BS", "+12425550143"],
  ["CA", "+16045550143"],
  ["CC", "+61891621234"],
  ["CW", "+59995181234"],
  ["CX", "+61891641234"],
  ["DM", "+17675550143"],
  ["DO", "+18095550143"],
  ["EH", "+212528812345"],
  ["GD", "+14735550143"],
  ["GG", "+441481256789"],
  ["GU", "+16715550143"],
  ["IM", "+441624756789"],
  ["JE", "+441534456789"],
  ["JM", "+18765550143"],
  ["KN", "+18695550143"],
  ["KY", "+13455550143"],
  ["KZ", "+77710009998"],
  ["LC", "+17585550143"],
  ["MP", "+16705550143"],
  ["MS", "+16645550143"],
  ["NF", "+672322123"],
  ["PR", "+17875550143"],
  ["RU", "+79123456789"],
  ["SJ", "+4779123456"],
  ["SX", "+17215550143"],
  ["TC", "+16495550143"],
  ["TT", "+18685550143"],
  ["US", "+12125550143"],
  ["VA", "+390669812345"],
  ["VC", "+17845550143"],
  ["VG", "+12845550143"],
  ["VI", "+13405550143"],
  ["YT", "+262639012345"],
]);

const sampleNumber = (country: PhoneCountryCode, dialCode: string) =>
  SHARED_CODE_NUMBERS.get(READS_AS.get(country) ?? country) ?? `${dialCode}212345678`;

describe("the country table", () => {
  test("is the researched list, row for row", () => {
    expect(header).toBe("iso2,dial code,channel,confidence");
    expect(rows).toHaveLength(248);
    expect(Object.entries(PHONE_COUNTRIES).map(([country, row]) => ({ country, ...row }))).toEqual(
      rows
    );
  });

  test.each(rows)("$country $dialCode goes by $channel", ({ channel, country, dialCode }) => {
    const number = sampleNumber(country, dialCode);
    const readsAs = READS_AS.get(country) ?? country;
    expect(phoneCountry(number)).toBe(readsAs);
    const place = blockedPhonePlace(number, readsAs);
    if (place) {
      expect(phoneRoute(number)).toEqual({ kind: "blocked", place });
      expect(["CU", "IR", "KP", "SY", "VE"]).toContain(place);
    } else {
      expect<unknown>(phoneRoute(number)).toEqual({
        channel: readsAs === country ? channel : PHONE_COUNTRIES[readsAs].channel,
        country: readsAs,
        kind: "channel",
      });
    }
  });
});
