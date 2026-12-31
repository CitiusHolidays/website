import { describe, expect, test } from "bun:test";
import {
  decidePassport,
  hasSameNumber,
  namesComeClose,
  type PassportReading,
  passportConflicts,
  type TripTraveller,
  unclearReading,
} from "./passportDecision";
import { nameTokens } from "./passportNameMatching";

const DETAILS = {
  dateOfBirth: "1984-05-15",
  expiryDate: "2033-06-01",
  nationality: "IND",
  number: "Z1234567",
};

const CLEAR: PassportReading = {
  details: DETAILS,
  detailsWarnings: [],
  givenNames: "ASHA RANI",
  mrzChecksumValid: true,
  nameWarnings: [],
  possiblyTruncated: false,
  surname: "MEHTA",
};

/** The same person as `CLEAR`, listed by staff with nothing but the name. */
const LISTED: TripTraveller<string> = {
  details: {},
  fullName: "Asha Rani Mehta",
  hasPicture: false,
  id: "listed",
  source: "other",
  verified: false,
};

const listed = (more: Partial<TripTraveller<string>>) => ({ ...LISTED, ...more });

/** What happens to `CLEAR` on a trip with these travellers, in one word or with its reason. */
function outcome(...travellers: TripTraveller<string>[]) {
  const decision = decidePassport(CLEAR, travellers);
  return decision.kind === "wait" ? decision.reason : decision.kind;
}

describe("no conflict is not the same number", () => {
  test.each([
    ["Z1234567", "Z1234567", true, ""],
    ["z-123 4567", "Z1234567", true, ""],
    ["Z7654321", "Z1234567", false, "number"],
    // Neither the same number nor another one: nobody's.
    ["TBA", "Z1234567", false, ""],
    ["TBA", "TBA", false, ""],
    ["", "", false, ""],
    ["", "Z1234567", false, ""],
    // A known number is another one than a text that is none.
    ["Z1234567", "ABCDEFGH", false, "number"],
  ])("saved %p, read %p", (saved, read, isSame, conflicts) => {
    expect(hasSameNumber({ number: saved }, { number: read })).toBe(isSame);
    expect(passportConflicts({ number: saved }, { number: read }).join()).toBe(conflicts);
  });

  test("a word in the place of a number: the listed person gets the passport like one without", () => {
    expect(outcome(listed({ details: { number: "TBA" } }))).toBe("complete");
    // It is not the passport they have a picture of, whatever else agrees.
    expect(outcome(listed({ details: { ...DETAILS, number: "TBA" }, hasPicture: true }))).toBe(
      "complete"
    );
    expect(outcome(listed({ details: { number: "TBA" } }), listed({ id: "other" }))).toBe(
      "several_same_name"
    );
  });
});

describe("what counts as clear", () => {
  test("whole lines, right check digits and a page that agrees", () => {
    expect(unclearReading(CLEAR)).toBeNull();
  });

  test.each([
    ["a wrong check digit", { mrzChecksumValid: false }, "check_digits_wrong"],
    ["no number", { details: { ...DETAILS, number: undefined } }, "check_digits_wrong"],
    ["a word for a number", { details: { ...DETAILS, number: "ABCDEFGH" } }, "check_digits_wrong"],
    ["no nationality", { details: { ...DETAILS, nationality: undefined } }, "check_digits_wrong"],
    ["no birth date", { details: { ...DETAILS, dateOfBirth: undefined } }, "check_digits_wrong"],
    ["no expiry date", { details: { ...DETAILS, expiryDate: undefined } }, "check_digits_wrong"],
    ["a name cut short", { possiblyTruncated: true }, "name_cut_short"],
    ["one name only", { givenNames: "" }, "one_name_only"],
    ["two passports", { detailsWarnings: ["several_passports"] }, "several_passports"],
    ["another number in print", { detailsWarnings: ["number_mismatch"] }, "details_differ"],
    ["two centuries", { detailsWarnings: ["dateOfBirth_century"] }, "birth_year_unclear"],
    ["another name in print", { nameWarnings: ["mrz_visual_mismatch"] }, "names_disagree"],
    [
      "no machine-readable lines",
      { nameWarnings: ["no_machine_readable_zone"] },
      "no_machine_readable_lines",
    ],
  ] satisfies [string, Partial<PassportReading>, string][])(
    "%s waits, whoever is on the list",
    (_, change, reason) => {
      const reading = { ...CLEAR, ...change };
      expect(decidePassport(reading, [])).toMatchObject({ kind: "wait", reason });
      expect(decidePassport(reading, [LISTED])).toMatchObject({ kind: "wait", reason });
    }
  );
});

describe("whose passport it is", () => {
  test("nobody on the list comes close: a new traveller", () => {
    expect(outcome()).toBe("create");
    expect(outcome(listed({ fullName: "Vikram Bose" }))).toBe("create");
  });

  test("the one listed traveller of that name gets it, in either order of the name", () => {
    expect(outcome(LISTED)).toBe("complete");
    expect(outcome(listed({ fullName: "MEHTA ASHA RANI" }))).toBe("complete");
    expect(outcome(listed({ details: { number: "z 1234567" } }))).toBe("complete");
  });

  test.each([
    ["another birth date", { details: { dateOfBirth: "1985-05-15" } }, "birth_date_differs"],
    ["another number", { details: { number: "Z7654321" } }, "number_differs"],
    ["another expiry date", { details: { expiryDate: "2030-01-01" } }, "details_differ"],
    ["details nobody can open", { details: null }, "details_unreadable"],
    ["a missing middle name", { fullName: "Asha Mehta" }, "similar_name"],
    ["an initial", { fullName: "A R Mehta" }, "similar_name"],
    ["a check by hand", { details: { number: "Z1234567" }, verified: true }, "already_verified"],
  ] satisfies [string, Partial<TripTraveller<string>>, string][])(
    "%s waits",
    (_, change, reason) => {
      expect(outcome(listed(change))).toBe(reason);
    }
  );

  test("the number finds its traveller, and waits when the name is another one", () => {
    const holder = { details: DETAILS, hasPicture: true, source: "made_from_passport" } as const;
    expect(outcome(listed(holder))).toBe("same");
    expect(outcome(listed({ ...holder, fullName: "Vikram Bose" }))).toBe("number_on_other_name");
    expect(outcome(listed(holder), listed({ ...holder, id: "other" }))).toBe("number_on_several");
  });

  test("two of that name wait, and both are named", () => {
    expect(decidePassport(CLEAR, [LISTED, listed({ id: "other" })])).toMatchObject({
      candidates: ["listed", "other"],
      reason: "several_same_name",
    });
  });

  test("another clear passport of that name is another person; typed details prove nothing", () => {
    const other = { dateOfBirth: "1950-01-01", number: "Z7654321" };
    expect(outcome(listed({ details: other, source: "made_from_passport" }))).toBe("create");
    expect(outcome(listed({ details: other }))).toBe("birth_date_differs");
    expect(outcome(listed({ details: other, source: "completed_from_passport" }))).toBe(
      "same_name_two_passports"
    );
    // One field apart may be a renewed passport, or one that was misread.
    expect(
      outcome(listed({ details: { ...DETAILS, number: "Z7654321" }, source: "made_from_passport" }))
    ).toBe("number_differs");
  });
});

test("names come close whichever is compared with which", () => {
  const names = [
    "Asha Mehta",
    "A Mehta",
    "Asha Rani Mehta",
    "Ashok Mehta",
    "Vikram Bose",
    "Moh Ali",
  ];
  for (const left of names) {
    for (const right of names) {
      expect(namesComeClose(nameTokens(left), nameTokens(right))).toBe(
        namesComeClose(nameTokens(right), nameTokens(left))
      );
    }
  }
});

describe("what staff recorded of the person", () => {
  const man = { ...CLEAR, details: { ...DETAILS, sex: "M" } } satisfies PassportReading;
  const reasonFor = (more: Partial<TripTraveller<string>>) => {
    const decision = decidePassport(man, [listed(more)]);
    return decision.kind === "wait" ? decision.reason : decision.kind;
  };

  test.each([
    ["a woman", { gender: "Female" }, "gender_differs"],
    ["a woman, in one letter", { gender: " f " }, "gender_differs"],
    ["a man", { gender: "Male" }, "complete"],
    ["no gender", { gender: "" }, "complete"],
    ["another word", { gender: "Prefer not to say" }, "complete"],
    [
      "an adult, and the holder is a child",
      { isMinor: false, wouldBeMinor: true },
      "adult_child_differs",
    ],
    [
      "a child, and the holder is an adult",
      { isMinor: true, wouldBeMinor: false },
      "adult_child_differs",
    ],
    ["a child, as the holder is", { isMinor: true, wouldBeMinor: true }, "complete"],
    ["nothing about the age", { wouldBeMinor: true }, "complete"],
  ] satisfies [string, Partial<TripTraveller<string>>, string][])(
    "listed as %s",
    (_, more, expected) => {
      expect(reasonFor(more)).toBe(expected);
    }
  );

  test("it counts too when the number is on the list, unless the details already said so", () => {
    const { number } = DETAILS;
    expect(reasonFor({ details: { number }, gender: "Female" })).toBe("gender_differs");
    expect(reasonFor({ details: { number, sex: "M" }, gender: "Female" })).toBe("complete");
  });
});
