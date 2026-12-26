import { expect, test } from "bun:test";
import { coverDates, coverTag, listLine } from "./coverWords";

const TRIP = { end: "2027-01-18", start: "2027-01-14" };
const ONE_DAY = { end: "2027-01-14", start: "2027-01-14" };
const NONE = { end: "", start: "" };

test("The cover's dates", () => {
  expect(coverDates(TRIP)).toBe("14 Jan 2027 – 18 Jan 2027 · 4 nights");
  expect(coverDates({ ...TRIP, end: "2027-01-15" })).toBe("14 Jan 2027 – 15 Jan 2027 · 1 night");
  expect(coverDates(ONE_DAY)).toBe("14 Jan 2027");
  expect(coverDates(NONE)).toBe("Dates to be confirmed");
});

test.each([
  ["2026-12-22", "In 23 days"],
  ["2027-01-13", "Tomorrow"],
  ["2027-01-14", "Day 1 of 5"],
  ["2027-01-18", "Day 5 of 5"],
  ["2027-01-19", "Completed"],
])("On %s the cover says %s", (today, words) => {
  expect(coverTag(TRIP, today)).toBe(words);
});

test("The line in the list of trips", () => {
  expect(listLine(TRIP, "2026-12-22")).toBe("14 to 18 Jan 2027 · In 23 days");
  expect(listLine({ end: "2027-02-02", start: "2027-01-30" }, "2027-01-29")).toBe(
    "30 Jan to 2 Feb 2027 · Tomorrow"
  );
  expect(listLine({ end: "2027-01-02", start: "2026-12-30" }, "2026-12-22")).toBe(
    "30 Dec 2026 to 2 Jan 2027 · In 8 days"
  );
  expect(listLine(NONE, "2026-12-22")).toBe("Dates to be confirmed");
});
