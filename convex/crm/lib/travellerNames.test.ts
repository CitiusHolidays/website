import { describe, expect, test } from "bun:test";
import { sameTravellerName } from "./travellerNames";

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

  test("without parts, the order of the full name counts", () => {
    expect(sameTravellerName({ fullName: "PAT LEE" }, { fullName: "Lee Pat" })).toBe(false);
  });
});
