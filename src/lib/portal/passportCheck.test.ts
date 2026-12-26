import { describe, expect, test } from "bun:test";
import { filterByPassportCheck, PASSPORT_CHECKS, shownPassportCheck } from "./passportCheck";

const waiting = { hasPassportScan: true, passportCheckStatus: "pending" };
const onPaper = { passportCheckStatus: "pending", passportStatus: "Received" };
const nothingYet = { passportCheckStatus: "pending", passportStatus: "Pending" };
const closed = { hasPassportScan: true, passportCheckStatus: "", passportStatus: "Received" };
const verified = { ...waiting, passportCheckStatus: "verified" };

describe("The passport check of a row", () => {
  test("Shows only where something came in and the viewer may open it", () => {
    expect([waiting, onPaper, nothingYet, closed, verified, {}].map(shownPassportCheck)).toEqual([
      "pending",
      "pending",
      null,
      null,
      "verified",
      null,
    ]);
  });

  test("Only a correction is amber", () => {
    const amber = Object.values(PASSPORT_CHECKS).filter(({ tone }) => tone === "amber");
    expect(amber.map(({ label }) => label)).toEqual(["Correction required"]);
  });

  test("The filter keeps the rows that show the check", () => {
    const rows = [waiting, nothingYet, closed, verified];
    expect(filterByPassportCheck(rows, "pending")).toEqual([waiting]);
    expect(filterByPassportCheck(rows, "verified")).toEqual([verified]);
    expect(filterByPassportCheck(rows, "")).toEqual(rows);
  });
});
