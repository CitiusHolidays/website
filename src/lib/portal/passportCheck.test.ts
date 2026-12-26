import { describe, expect, test } from "bun:test";
import {
  filterByPassportCheck,
  mayOpenPassportCheck,
  PASSPORT_CHECKS,
  shownPassportCheck,
} from "./passportCheck";

const waiting = { hasPassportScan: true, passportCheckStatus: "pending" };
const markedByHand = { passportCheckStatus: "pending", passportStatus: "Received" };
const fromDrive = { ...markedByHand, hasPassportScan: false, passportExpiryDate: "2034-04-15" };
const nothingYet = { passportCheckStatus: "pending", passportStatus: "Pending" };
const closed = { hasPassportScan: true, passportCheckStatus: "", passportStatus: "Received" };
const verified = { ...waiting, passportCheckStatus: "verified" };

describe("The passport check of a row", () => {
  test("Shows only where there is something to check and the viewer may open it", () => {
    const rows = [waiting, fromDrive, markedByHand, nothingYet, closed, verified, {}];
    expect(rows.map(shownPassportCheck)).toEqual([
      "pending",
      "pending",
      null,
      null,
      null,
      "verified",
      null,
    ]);
    // Details read without an expiry date look like a passport marked by hand, so both can be opened.
    expect(rows.map(mayOpenPassportCheck)).toEqual([true, true, true, false, false, true, false]);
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
