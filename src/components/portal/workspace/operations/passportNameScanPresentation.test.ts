import { describe, expect, test } from "bun:test";
import {
  APPLY_BATCH_SIZE,
  type ApplyItem,
  applyItems,
  applyRefusalMessage,
  CONNECTION_MESSAGES,
  confirmableRefusals,
  confirmationMessage,
  effectiveReviewRow,
  fileFailureMessage,
  mergeApplyResults,
  planApplyBatches,
  runFailureMessage,
  type ScanResultRow,
  warningMessage,
} from "./passportNameScanPresentation";

const named: ScanResultRow = {
  fileLabel: "asha.jpg",
  givenNames: "ASHA KIRAN",
  id: "result-asha",
  mrzChecksumValid: true,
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
      incomplete: false,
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

  test("an incomplete read is never preselected, even with a suggested match", () => {
    for (const row of [
      { ...named, surname: undefined },
      { ...named, givenNames: "" },
      { ...named, possiblyTruncated: true },
      { ...named, mrzChecksumValid: false },
      { ...named, mrzChecksumValid: undefined, source: "visual" as const },
    ]) {
      expect(effectiveReviewRow(row, undefined)).toMatchObject({
        incomplete: true,
        selectable: true,
        selected: false,
        travellerId: "traveller-asha",
      });
      // Staff can still tick it deliberately.
      expect(effectiveReviewRow(row, { selected: true }).selected).toBe(true);
    }
  });

  test("apply carries the confirmations staff gave, and only those", () => {
    expect(applyItems([named], { "result-asha": { confirmClear: true, reconfirm: true } })).toEqual(
      [
        {
          confirmClear: true,
          givenNames: "ASHA KIRAN",
          reconfirm: true,
          resultId: "result-asha",
          surname: "VERMA",
          travellerId: "traveller-asha",
        },
      ]
    );
    expect(applyItems([named], {})[0]).not.toHaveProperty("reconfirm");
    expect(applyItems([named], {})[0]).not.toHaveProperty("confirmClear");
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

const item = (index: number, travellerId = `traveller-${index}`): ApplyItem => ({
  givenNames: "SYNTHETIC",
  resultId: `result-${index}`,
  surname: "TRAVELLER",
  travellerId,
});

describe("Applying names in batches", () => {
  test("never sends more rows in one request than the server accepts", () => {
    const items = Array.from({ length: 130 }, (_, index) => item(index));
    const { batches, localRefusals } = planApplyBatches(items);
    expect(APPLY_BATCH_SIZE).toBeLessThanOrEqual(100);
    expect(batches.map((batch) => batch.length)).toEqual([25, 25, 25, 25, 25, 5]);
    expect(batches.flat()).toEqual(items);
    expect(localRefusals).toEqual([]);
  });

  test("refuses rows naming the same traveller before sending, whichever batch they fall in", () => {
    const items = [item(0, "traveller-same"), ...Array.from({ length: 30 }, (_, i) => item(i + 1))];
    items.push(item(31, "traveller-same"));
    const { batches, localRefusals } = planApplyBatches(items);
    expect(localRefusals).toEqual([
      { outcome: "refused", reason: "duplicate_traveller", resultId: "result-0" },
      { outcome: "refused", reason: "duplicate_traveller", resultId: "result-31" },
    ]);
    expect(batches.flat().some((sent) => sent.travellerId === "traveller-same")).toBe(false);
  });

  test("a failed batch marks only its own rows not applied and keeps the others' outcomes", () => {
    const batches = [[item(0), item(1)], [item(2)]];
    const outcomes = mergeApplyResults(batches, [
      { reason: new Error("offline"), status: "rejected" },
      {
        status: "fulfilled",
        value: { outcomes: [{ outcome: "applied", resultId: "result-2" }] },
      },
    ]);
    expect(outcomes).toEqual([
      { outcome: "refused", reason: "not_applied", resultId: "result-0" },
      { outcome: "refused", reason: "not_applied", resultId: "result-1" },
      { outcome: "applied", resultId: "result-2" },
    ]);
    expect(applyRefusalMessage("not_applied")).toBe("Not applied. Try again.");
  });

  test("only an already-named traveller or a cleared name can be confirmed and resent", () => {
    expect(
      confirmableRefusals([
        { outcome: "refused", reason: "traveller_already_named", resultId: "result-0" },
        { outcome: "refused", reason: "would_clear_name", resultId: "result-1" },
        { outcome: "refused", reason: "not_pending", resultId: "result-2" },
        { outcome: "applied", resultId: "result-3" },
      ])
    ).toEqual([
      { patch: { reconfirm: true }, resultId: "result-0" },
      { patch: { confirmClear: true }, resultId: "result-1" },
    ]);
    expect(
      confirmationMessage([
        { patch: { reconfirm: true }, resultId: "result-0" },
        { patch: { confirmClear: true }, resultId: "result-1" },
      ])
    ).toBe(
      "1 row names a traveller another row already named, and 1 row would clear a name a traveller already has. Apply them anyway?"
    );
  });

  test("speaks plainly about the new refusals and connection states", () => {
    expect(applyRefusalMessage("duplicate_traveller")).toContain("same traveller");
    expect(applyRefusalMessage("would_clear_name")).toContain("clear a name");
    expect(applyRefusalMessage("traveller_already_named")).toContain("already named");
    expect(runFailureMessage("folder_bound_elsewhere")).toContain("another Job Card");
    expect(runFailureMessage("revoke_pending")).toBe(CONNECTION_MESSAGES.revoke_pending);
    expect(fileFailureMessage("too_large_for_drive_ocr")).toContain("10 MB");
  });
});
