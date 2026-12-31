import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Glob } from "bun";
import { getPublicOffices } from "@/data/publicContacts";
import { POLICY_VIEW_HREFS, resolvePolicyView } from "./(public)/policies/policyView";

const DIAL_PHONE_PATTERN = /^\+[1-9]\d{7,14}$/;
const NON_DIGIT_PATTERN = /\D/g;
const SOURCE = resolve(import.meta.dir, "..");
const TEST_FILE = /\.(?:test|flow|fixture)\.|__snapshots__/;
const OLD_CITY_NAME = /bangalore/i;
/** The institute's own name, and picture files named after the city. */
const NOT_THE_CITY = /\bIIM Bangalore\b|\/bangalore\.webp/g;

describe("Public destinations", () => {
  test("General offices preserve each surface order and expose independently valid dial values", () => {
    const contactOffices = getPublicOffices("contact");
    const footerOffices = getPublicOffices("footer");

    expect(contactOffices.map(({ city }) => city)).toEqual(["Kolkata", "Mumbai", "Bengaluru"]);
    expect(footerOffices.map(({ city }) => city)).toEqual(["Mumbai", "Bengaluru", "Kolkata"]);
    expect(contactOffices.map(({ displayPhone }) => displayPhone)).toEqual([
      "+91 98310 82929",
      "+91 9920993259",
      "+91 99008 14292",
    ]);

    for (const office of contactOffices) {
      expect(office.dialPhone).toMatch(DIAL_PHONE_PATTERN);
      expect(office.dialPhone).toBe(`+${office.displayPhone.replace(NON_DIGIT_PATTERN, "")}`);
      expect(office.address.contact.length).toBeGreaterThan(0);
      expect(office.address.footer.length).toBeGreaterThan(0);
    }
  });
  test("The city is Bengaluru in every text of the site, share cards and Concierge included", () => {
    const files = [...new Glob("**/*.{js,jsx,ts,tsx,json,css}").scanSync(SOURCE)].filter(
      (file) => !TEST_FILE.test(file)
    );
    expect(files).toContain("data/socialCards.js");
    expect(files).toContain("lib/ai/citiusTravelAssistant.js");
    const naming = files.filter((file) =>
      OLD_CITY_NAME.test(readFileSync(resolve(SOURCE, file), "utf8").replace(NOT_THE_CITY, ""))
    );
    expect(naming).toEqual([]);
  });
  test("Policy URL values resolve billing and privacy explicitly and default every other state to Terms", () => {
    expect(POLICY_VIEW_HREFS).toEqual({
      billing: "/policies?view=billing",
      privacy: "/policies?view=privacy",
      terms: "/policies?view=terms",
    });
    expect(resolvePolicyView("billing")).toBe("billing");
    expect(resolvePolicyView("privacy")).toBe("privacy");
    expect(resolvePolicyView("terms")).toBe("terms");
    expect(resolvePolicyView(undefined)).toBe("terms");
    expect(resolvePolicyView("")).toBe("terms");
    expect(resolvePolicyView("cookies")).toBe("terms");
  });
});
