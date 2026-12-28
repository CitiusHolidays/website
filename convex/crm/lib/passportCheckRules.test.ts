import { describe, expect, test } from "bun:test";
import {
  checkedPassportFields,
  nextPassportCheckRevision,
  passportCheckRevision,
  passportFieldsProblem,
  passportVerificationProblem,
  pendingPassportCheck,
} from "./passportCheckRules";
import { PASSPORT_DETAIL_FIELDS, type PassportFields } from "./passportFields";

// Synthetic data only: the made-up passport of a made-up person.
const FIELDS: PassportFields = {
  dateOfBirth: "1974-08-12",
  expiryDate: "2012-04-15",
  issueDate: "2002-04-16",
  nationality: "UTO",
  number: "L898902C3",
  placeOfBirth: "ZENITH",
  placeOfIssue: "ZENITH",
  sex: "F",
};
const MISSING_ONE = /^Add the [a-z ]+ before marking/;
const TODAY = "2026-12-26";
const problem = (change: PassportFields) => passportVerificationProblem({ ...FIELDS, ...change });

describe("what a passport needs to be verified", () => {
  test("a complete set passes, expired or not", () => {
    expect(problem({})).toBeNull();
    expect(problem({ expiryDate: "2099-04-15" })).toBeNull();
    expect(problem({ placeOfBirth: undefined })).toBeNull();
  });

  test("every other field is needed, by its name", () => {
    for (const field of PASSPORT_DETAIL_FIELDS.filter((name) => name !== "placeOfBirth")) {
      expect(problem({ [field]: undefined })).toMatch(MISSING_ONE);
    }
    expect(problem({ issueDate: undefined, number: undefined, sex: undefined })).toBe(
      "Add the passport number, sex and issue date before marking this passport verified."
    );
  });

  test("each value must be one a passport can print", () => {
    const number = "The passport number must be 5 to 20 letters and digits, with no spaces.";
    const words =
      "The nationality and the place of issue must be words, as the passport prints them.";
    const dates = "The date of birth, issue date and expiry date must all be real dates.";
    expect(problem({ number: "L898 902C3" })).toBe(number);
    expect(problem({ number: "L898" })).toBe(number);
    expect(problem({ sex: "FEMALE" })).toBe(
      "The sex must be F, M or X, as the passport prints it."
    );
    expect(problem({ nationality: "1" })).toBe(words);
    expect(problem({ placeOfIssue: "--" })).toBe(words);
    expect(problem({ dateOfBirth: "1974-02-30" })).toBe(dates);
    expect(problem({ expiryDate: "soon" })).toBe(dates);
  });

  test("birth comes before issue, and issue before expiry", () => {
    expect(problem({ dateOfBirth: FIELDS.issueDate })).toBe(
      "The issue date must be after the date of birth."
    );
    expect(problem({ expiryDate: FIELDS.issueDate })).toBe(
      "The expiry date must be after the issue date."
    );
  });
});

test("fields are stored as the passport prints them, with unknown ones absent", () => {
  expect(
    checkedPassportFields({
      nationality: " uto ",
      number: "l898902c3",
      placeOfBirth: "unknown",
      placeOfIssue: "New   Zenith",
      sex: "f",
    })
  ).toEqual({ nationality: "UTO", number: "L898902C3", placeOfIssue: "New Zenith", sex: "F" });
});

test("a field longer than 80 characters is refused", () => {
  expect(passportFieldsProblem({ placeOfBirth: "A".repeat(80) }, TODAY)).toBeNull();
  expect(passportFieldsProblem({ placeOfBirth: "A".repeat(81) }, TODAY)).toBe(
    "Keep each passport field to 80 characters."
  );
});

test("a birth or issue date after today is refused, and an expiry date is not", () => {
  const future = (change: PassportFields) => passportFieldsProblem({ ...FIELDS, ...change }, TODAY);
  expect(future({ dateOfBirth: TODAY, expiryDate: "2036-12-25", issueDate: TODAY })).toBeNull();
  expect(future({ dateOfBirth: "2026-12-27" })).toBe(
    "The date of birth cannot be in the future. Check the year."
  );
  expect(future({ issueDate: "2027-01-01" })).toBe(
    "The issue date cannot be in the future. Check the year."
  );
  // Other text is no date to compare; a correction may keep it.
  expect(future({ issueDate: "not legible" })).toBeNull();
});

describe("the revision", () => {
  test("a record from before revisions uses its last change, and none is 0", () => {
    expect(passportCheckRevision(null)).toBe(0);
    expect(passportCheckRevision({ updatedAt: 5 })).toBe(5);
    expect(passportCheckRevision({ checkRevision: 9, updatedAt: 5 })).toBe(9);
  });

  test("grows with every change, also within one millisecond or a clock set back", () => {
    expect(nextPassportCheckRevision(null, 100)).toBe(100);
    expect(nextPassportCheckRevision({ checkRevision: 100, updatedAt: 1 }, 100)).toBe(101);
    expect(nextPassportCheckRevision({ checkRevision: 100, updatedAt: 1 }, 50)).toBe(101);
    expect(pendingPassportCheck({ updatedAt: 100 }, 100).checkRevision).toBe(101);
  });
});
