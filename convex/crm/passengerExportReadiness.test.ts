import { describe, expect, test } from "bun:test";
import { passportVerificationProblem } from "./lib/passportCheckRules";
import type { PassportFields } from "./lib/passportFields";
import {
  type GuestPassportFacts,
  passportProblems,
  passportReadiness,
  passportTravelState,
} from "./passengerExportReadiness";

const TODAY = "2026-12-26";
// The ICAO specimen: no real traveller.
const FIELDS: PassportFields = {
  dateOfBirth: "1974-08-12",
  expiryDate: "2032-04-15",
  issueDate: "2022-04-16",
  nationality: "UTOPIA",
  number: "L898902C3",
  placeOfIssue: "ZENITH CITY",
  sex: "F",
};
const READY: GuestPassportFacts = {
  checkStatus: "verified",
  fields: FIELDS,
  hasNameParts: true,
  hasScan: true,
  travelDate: "2027-03-01",
  unreadable: false,
};
const problems = (facts: Partial<GuestPassportFacts>) =>
  passportProblems({ ...READY, ...facts }, TODAY);

describe("What a guest's passport still needs", () => {
  test("is nothing for a verified passport that is good for the trip", () => {
    expect(problems({})).toEqual([]);
  });

  test("is said in plain words, one reason for each thing to do", () => {
    const cases: [Partial<GuestPassportFacts>, string[]][] = [
      [{ hasScan: false }, ["No passport scan"]],
      [{ hasNameParts: false }, ["Surname and given names not recorded"]],
      [{ checkStatus: "pending" }, ["Details not checked"]],
      [
        { checkReason: "scan_unclear", checkStatus: "correction_required" },
        ["Correction required: the scan is unclear"],
      ],
      [{ checkStatus: "correction_required" }, ["Correction required"]],
      [
        { fields: { ...FIELDS, placeOfIssue: undefined, sex: undefined } },
        ["Passport is missing: sex, place of issue"],
      ],
      [{ checkStatus: "pending", fields: {} }, ["No passport details", "Details not checked"]],
      [
        { checkStatus: "pending", fields: {}, unreadable: true },
        ["Passport details can't be read", "Details not checked"],
      ],
      [{ fields: { ...FIELDS, expiryDate: "2026-12-25" } }, ["Passport expired"]],
      [
        { fields: { ...FIELDS, expiryDate: "2027-08-30" } },
        ["Passport expires less than six months after travel"],
      ],
      [{ travelDate: "" }, ["Travel date not known"]],
      [{ travelDate: "March 2027" }, ["Travel date not known"]],
      [
        { checkStatus: "pending", fields: {}, hasScan: false, travelDate: "" },
        ["No passport scan", "No passport details", "Travel date not known"],
      ],
    ];
    for (const [facts, expected] of cases) {
      expect(problems(facts)).toEqual(expected);
    }
  });

  test("never repeats a passport value", () => {
    const everything = problems({
      checkReason: "duplicate_number",
      checkStatus: "correction_required",
      fields: { ...FIELDS, expiryDate: "2020-01-01", sex: undefined },
      hasScan: false,
      travelDate: "",
    }).join(" ");
    for (const value of [FIELDS.number, FIELDS.dateOfBirth, "2020-01-01", "1974", "UTOPIA"]) {
      expect(everything).not.toContain(String(value));
    }
  });

  test("misses exactly the fields staff must have before they can verify", () => {
    // The check's own sentence, with every field missing and with each one missing in turn.
    for (const field of Object.keys(FIELDS)) {
      const [missing] = problems({ fields: { ...FIELDS, [field]: undefined } });
      const words = missing?.replace("Passport is missing: ", "");
      expect(passportVerificationProblem({ ...FIELDS, [field]: undefined })).toBe(
        `Add the ${words} before marking this passport verified.`
      );
    }
    expect(passportVerificationProblem(FIELDS)).toBeNull();
  });
});

describe("The group a guest is counted in", () => {
  test("follows the staff check, and is no passport only when nothing is stored", () => {
    const readiness = (facts: Partial<GuestPassportFacts>) =>
      passportReadiness({ ...READY, ...facts });
    const pending = { checkStatus: "pending" } as const;
    expect(readiness({})).toBe("verified");
    expect(readiness({ checkStatus: "correction_required", fields: {}, hasScan: false })).toBe(
      "correctionRequired"
    );
    expect(readiness(pending)).toBe("notChecked");
    expect(readiness({ ...pending, fields: {} })).toBe("notChecked");
    expect(readiness({ ...pending, hasScan: false })).toBe("notChecked");
    expect(readiness({ ...pending, fields: {}, hasScan: false, unreadable: true })).toBe(
      "notChecked"
    );
    expect(readiness({ ...pending, fields: {}, hasScan: false })).toBe("noPassport");
  });
});

test("Travel state needs a travel date for everything but an expired passport", () => {
  const state = (expiryDate?: string, travelDate?: string) =>
    passportTravelState({ expiryDate, travelDate }, TODAY);
  expect(state("2026-12-25")).toBe("expired");
  expect(state("2026-12-26")).toBe("unknown");
  expect(state("2027-08-30", "2027-03-01")).toBe("tooClose");
  expect(state("2027-08-31", "2027-03-01")).toBe("ok");
  expect(state(undefined, "2027-03-01")).toBe("unknown");
});
