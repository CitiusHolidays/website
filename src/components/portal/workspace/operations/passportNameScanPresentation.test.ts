import { describe, expect, test } from "bun:test";
import {
  applyItems,
  effectiveReviewRow,
  fileFailureMessage,
  runFailureMessage,
  type ScanResultRow,
  warningMessage,
} from "./passportNameScanPresentation";

const named: ScanResultRow = {
  driveFileName: "asha.jpg",
  givenNames: "ASHA KIRAN",
  id: "result-asha",
  ocrStatus: "done",
  reviewStatus: "pending",
  source: "mrz",
  suggestedTravellerId: "traveller-asha",
  surname: "VERMA",
  warnings: [],
};

describe("Passport Name Scan review rows", () => {
  test("a suggested match starts ticked with the read name", () => {
    expect(effectiveReviewRow(named, undefined)).toEqual({
      givenNames: "ASHA KIRAN",
      selectable: true,
      selected: true,
      surname: "VERMA",
      travellerId: "traveller-asha",
    });
  });

  test("a row with no match starts unticked and cannot be ticked until a traveller is chosen", () => {
    const unmatched = { ...named, suggestedTravellerId: undefined };
    expect(effectiveReviewRow(unmatched, { selected: true }).selected).toBe(false);
    expect(
      effectiveReviewRow(unmatched, { selected: true, travellerId: "traveller-rohit" }).selected
    ).toBe(true);
  });

  test("failed, applied and dismissed rows are never selectable", () => {
    for (const row of [
      { ...named, failureCode: "too_large_for_drive_ocr", ocrStatus: "failed" as const },
      { ...named, reviewStatus: "applied" as const },
      { ...named, reviewStatus: "dismissed" as const },
    ]) {
      expect(effectiveReviewRow(row, { selected: true })).toMatchObject({
        selectable: false,
        selected: false,
      });
    }
  });

  test("apply sends staff edits for ticked rows only", () => {
    const other = { ...named, id: "result-other", suggestedTravellerId: undefined };
    expect(
      applyItems([named, other], {
        "result-asha": { givenNames: "Asha", travellerId: "traveller-rohit" },
      })
    ).toEqual([
      {
        givenNames: "Asha",
        resultId: "result-asha",
        surname: "VERMA",
        travellerId: "traveller-rohit",
      },
    ]);
    expect(applyItems([named], { "result-asha": { selected: false } })).toEqual([]);
  });

  test("speaks plainly about failures and warnings, with a safe fallback", () => {
    expect(fileFailureMessage("too_large_for_drive_ocr")).toContain("smaller scan");
    expect(fileFailureMessage("something_new")).toBe("Drive could not read this file.");
    expect(runFailureMessage("folder_not_found")).toContain("Share the folder");
    expect(runFailureMessage(undefined)).toBe("The scan stopped unexpectedly. Scan again.");
    expect(warningMessage("possibly_truncated")).toContain("cut short");
  });
});
