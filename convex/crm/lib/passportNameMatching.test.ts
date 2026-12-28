import { describe, expect, test } from "bun:test";
import {
  nameTokens,
  PASSPORT_NAME_MATCH_THRESHOLD,
  passportNameScore,
  suggestTravellerForPassportName,
} from "./passportNameMatching";

const travellers = [
  { fullName: "Asha Verma", id: "t1" },
  { fullName: "Rohit Verma", id: "t2" },
  { fullName: "Deepak Naik", givenName: "Deepak", id: "t3", surname: "Naik" },
  { fullName: "Mohammed Iqbal", id: "t4" },
  { fullName: "José Fernandes", id: "t5" },
];

describe("nameTokens", () => {
  test("uppercases, strips accents and punctuation, and de-duplicates", () => {
    expect([...nameTokens("José  d'Souza-Fernandes", "JOSE")]).toEqual([
      "JOSE",
      "D",
      "SOUZA",
      "FERNANDES",
    ]);
  });
});

describe("suggestTravellerForPassportName", () => {
  test("matches a passport name that adds a middle name", () => {
    expect(
      suggestTravellerForPassportName({ givenNames: "ASHA KIRAN", surname: "VERMA" }, travellers)
    ).toBe("t1");
  });

  test("matches regardless of case and order", () => {
    expect(
      suggestTravellerForPassportName({ givenNames: "deepak", surname: "naik" }, travellers)
    ).toBe("t3");
  });

  test("matches a one-letter spelling variant in a long token", () => {
    expect(
      suggestTravellerForPassportName({ givenNames: "MOHAMMAD", surname: "IQBAL" }, travellers)
    ).toBe("t4");
  });

  test("matches an accented CRM name", () => {
    expect(
      suggestTravellerForPassportName({ givenNames: "JOSE", surname: "FERNANDES" }, travellers)
    ).toBe("t5");
  });

  test("does not suggest on a shared surname alone", () => {
    expect(
      suggestTravellerForPassportName({ givenNames: "NISHA", surname: "VERMA" }, travellers)
    ).toBeNull();
  });

  test("does not suggest when two travellers match equally", () => {
    const twins = [
      { fullName: "Asha Verma", id: "a" },
      { fullName: "Asha Verma", id: "b" },
    ];
    expect(
      suggestTravellerForPassportName({ givenNames: "ASHA", surname: "VERMA" }, twins)
    ).toBeNull();
  });

  test("does not suggest for an empty name or an empty Job Card", () => {
    expect(suggestTravellerForPassportName({ givenNames: "", surname: "" }, travellers)).toBeNull();
    expect(
      suggestTravellerForPassportName({ givenNames: "ASHA", surname: "VERMA" }, [])
    ).toBeNull();
  });

  test("keeps short tokens exact so one misread letter does not match another person", () => {
    expect(passportNameScore(nameTokens("ASHA VERMA"), nameTokens("USHA VERMA"))).toBeLessThan(
      PASSPORT_NAME_MATCH_THRESHOLD
    );
  });
});
