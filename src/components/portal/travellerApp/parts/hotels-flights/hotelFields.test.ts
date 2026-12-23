import { describe, expect, test } from "bun:test";
import { hotelProblems } from "./hotelFields";

const problemWith = (phone: string) => hotelProblems({ name: "Dal View", phone }).phone;
/** What the traveller's app hands to the phone's dialler (its `trip/actions.tsx`). */
const dialled = (phone: string) => phone.replace(/[^\d+]/g, "");

describe("A hotel's phone number", () => {
  test.each([
    ["+91 194 000 0000", "+911940000000"],
    ["+91.194.000.0000", "+911940000000"],
    ["(+91) 194-000-0000", "+911940000000"],
    ["+91 194 000–0000", "+911940000000"],
    ["0091 194 000 0000", "00911940000000"],
    ["+91 (194) 000 0000", "+911940000000"],
    ["+33 1 00 00 00 00", "+33100000000"],
    ["(0194) 000 0000", "01940000000"],
    ["Reception: +91 194 000 0000", "+911940000000"],
    ["+91 194 000 0000 (front desk)", "+911940000000"],
    ["112", "112"],
  ])("takes %s, which the app dials as %s", (phone, tel) => {
    expect(problemWith(phone)).toBe("");
    expect(dialled(phone)).toBe(tel);
  });

  test.each([
    ["ask the desk", "in digits"],
    ["9", "in digits"],
    ["०१९४ ००० ००००", "in digits"],
    ["+91 194 000 0000 ext. 12", "without an extension"],
    ["+91 194 000 0000 (24 hours)", "one number"],
    ["+91 194 000 0000 - 24 hours", "one number"],
    ["+91 194 000 0000 (12)", "one number"],
    ["+91 194 000 0000, +91 194 000 0001", "one number"],
    ["194 000 0000 / 01", "one number"],
    ["0194 000 0000 0194 000 0001", "one number"],
    ["+91 (0)194 000 0000", "Leave out the (0)"],
  ])("refuses %s, which the app would dial wrong, and says how to write it", (phone, words) => {
    expect(problemWith(phone)).toContain(words);
  });

  test("may be left out", () => {
    expect(problemWith(" ")).toBe("");
  });
});

test("Text the server finds too long is named under its own field, with how long it is", () => {
  const problems = hotelProblems({
    address: "a".repeat(500),
    name: "x",
    travellerNote: "b".repeat(501),
  });
  expect(problems.address).toBe("");
  expect(problems.travellerNote).toBe("Keep this to 500 characters. It has 501");
});
