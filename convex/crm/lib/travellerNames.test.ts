import { describe, expect, test } from "bun:test";
import { sameTravellerName, sheetNameKeys, storedNameKeys } from "./travellerNames";

// Made-up names only.
const ANNA = { fullName: "ANNA MARIA ERIKSSON", givenName: "ANNA MARIA", surname: "ERIKSSON" };

describe("sameTravellerName", () => {
  test.each([
    ["another letter case and spacing", { ...ANNA, fullName: " Anna  Maria Eriksson " }],
    ["the surname first in the full name", { ...ANNA, fullName: "ERIKSSON ANNA MARIA" }],
  ])("%s is the same name", (_name, other) => {
    expect(sameTravellerName(ANNA, other)).toBe(true);
    expect(sameTravellerName(other, ANNA)).toBe(true);
  });

  test.each([
    ["another surname", { ...ANNA, surname: "ERIKSEN" }],
    ["a given name less", { ...ANNA, givenName: "ANNA" }],
    ["given names run together", { ...ANNA, givenName: "ANNAMARIA" }],
    ["surname and given names swapped", { ...ANNA, givenName: "ERIKSSON", surname: "ANNA MARIA" }],
    ["a full name the parts do not spell", { ...ANNA, fullName: "MARIA ANNA ERIKSSON" }],
    ["parts that were not known before", { fullName: ANNA.fullName }],
  ])("%s is another name", (_name, other) => {
    expect(sameTravellerName(ANNA, other)).toBe(false);
    expect(sameTravellerName(other, ANNA)).toBe(false);
  });

  test("given names that only repeat the full name are no part of it", () => {
    const unsplit = { fullName: ANNA.fullName };
    const repeated = { fullName: "Anna Maria Eriksson", givenName: "Anna Maria Eriksson" };
    expect(sameTravellerName(unsplit, repeated)).toBe(true);
    expect(sameTravellerName(repeated, unsplit)).toBe(true);
    expect(sameTravellerName(ANNA, repeated)).toBe(false);
    expect(sameTravellerName(unsplit, { ...unsplit, givenName: "ANNA MARIA" })).toBe(false);
  });

  test("without parts, the order of the full name counts", () => {
    expect(sameTravellerName({ fullName: "PAT LEE" }, { fullName: "Lee Pat" })).toBe(false);
  });
});

describe("the keys that find a guest", () => {
  const fits = (stored: Parameters<typeof storedNameKeys>[0], surname: string, givenName: string) =>
    sheetNameKeys({ fullName: "", givenName, surname }).some((key) =>
      storedNameKeys(stored).has(key)
    );

  test("agree in either order, whatever the case and spaces", () => {
    expect(fits(ANNA, "eriksson", "AnnaMaria")).toBe(true);
    expect(fits(ANNA, "Anna Maria", "Eriksson")).toBe(true);
    expect(fits({ fullName: "Eriksson Anna Maria" }, "ERIKSSON", "ANNA MARIA")).toBe(true);
  });

  test("the stored parts decide where the full name says something else", () => {
    const shortened = { ...ANNA, fullName: "ANNA ERIKSSON" };
    expect(fits(shortened, "ERIKSSON", "ANNA")).toBe(false);
    expect(fits(shortened, "ERIKSSON", "ANNA MARIA")).toBe(true);
  });

  test("a row without both parts has none", () => {
    expect(sheetNameKeys({ fullName: "ANNA ERIKSSON", givenName: "ANNA ERIKSSON" })).toEqual([]);
  });
});
