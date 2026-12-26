import { describe, expect, test } from "bun:test";
import {
  filterByPassportCheck,
  mayOpenPassportCheck,
  PASSPORT_CHECKS,
  shownPassportCheck,
} from "./passportCheck";

const waiting = { passportCheckStatus: "pending", passportStatus: "Received" };
const markedByHand = { passportCheckStatus: "none", passportStatus: "Received" };
const nothingYet = { passportCheckStatus: "none", passportStatus: "Pending" };
const closed = { passportCheckStatus: "", passportStatus: "Received" };
const verified = { ...waiting, passportCheckStatus: "verified" };

describe("The passport check of a row", () => {
  test("Shows what the server says of it, and nothing where there is none to show", () => {
    const rows = [waiting, markedByHand, nothingYet, closed, verified, {}];
    expect(rows.map(shownPassportCheck)).toEqual(["pending", null, null, null, "verified", null]);
    // A passport that came in on paper can be opened, and typed in there.
    expect(rows.map(mayOpenPassportCheck)).toEqual([true, true, false, false, true, false]);
  });

  test("Only a correction is amber", () => {
    const amber = Object.values(PASSPORT_CHECKS).filter(({ tone }) => tone === "amber");
    expect(amber.map(({ label }) => label)).toEqual(["Correction required"]);
  });

  test("The filter keeps the rows that show the check", () => {
    const rows = [waiting, markedByHand, nothingYet, closed, verified];
    expect(filterByPassportCheck(rows, "pending")).toEqual([waiting]);
    expect(filterByPassportCheck(rows, "verified")).toEqual([verified]);
    expect(filterByPassportCheck(rows, "")).toEqual(rows);
  });
});
