import { describe, expect, test } from "bun:test";
import { extractPassportName } from "@convex/crm/lib/passportNameExtraction";
import { PASSPORT_NAME_SCAN_STALL_MS } from "@convex/crm/passportNameScanValidators";
import {
  APPLY_BATCH_SIZE,
  type ApplyItem,
  applyItems,
  applyRefusalMessage,
  CONNECTION_MESSAGES,
  confirmableRefusals,
  confirmationMessage,
  detailsReadLines,
  driveFileUrl,
  effectiveReviewRow,
  fileFailureMessage,
  mergeApplyResults,
  passportLabel,
  planApplyBatches,
  runFailureMessage,
  SCAN_STALL_MS,
  type ScanResultRow,
  type ScanReviewDraft,
  type ScanReviewDraftPatch,
  updateDraft,
  warningMessage,
  withConfirmation,
} from "./passportNameScanPresentation";

const named: ScanResultRow = {
  detailsRead: [],
  detailsWarnings: [],
  driveFileId: "drive-file-asha",
  givenNames: "ASHA KIRAN",
  id: "result-asha",
  mrzChecksumValid: true,
  ocrStatus: "done",
  ordinal: 1,
  reviewRevision: 2,
  reviewStatus: "pending",
  source: "mrz",
  suggestedTravellerId: "traveller-asha",
  surname: "VERMA",
  warnings: [],
};

const draft = (patch: ScanReviewDraftPatch = {}): ScanReviewDraft => ({
  reviewRevision: 2,
  ...patch,
});

test("an issue date that does not fit is said to, and not to be shown twice", () => {
  const lines = (detailsWarnings: ScanResultRow["detailsWarnings"]) =>
    detailsReadLines({ detailsRead: [], detailsWarnings }).at(-1);
  expect(lines(["issueDate_mismatch"])).toBe(
    "In doubt: issue date (does not fit the other dates)."
  );
  expect(lines(["expiryDate_mismatch"])).toBe("In doubt: expiry date (shown twice and different).");
});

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

  test("a row is labelled by its place in the folder and opens from its Drive id", () => {
    expect(passportLabel({ ordinal: 12 }, 42)).toBe("Passport 12 of 42");
    // A count still loading never shows a place past the total.
    expect(passportLabel({ ordinal: 12 }, 3)).toBe("Passport 12 of 12");
    expect(driveFileUrl("abc/def?x")).toBe("https://drive.google.com/file/d/abc%2Fdef%3Fx/view");
  });

  test("the modal's stall threshold matches the server's", () => {
    expect(SCAN_STALL_MS).toBe(PASSPORT_NAME_SCAN_STALL_MS);
  });

  test("a row with no match starts unticked and cannot be ticked until a traveller is chosen", () => {
    const unmatched = { ...named, suggestedTravellerId: undefined };
    expect(effectiveReviewRow(unmatched, draft({ selected: true })).selected).toBe(false);
    expect(
      effectiveReviewRow(unmatched, draft({ selected: true, travellerId: "traveller-rohit" }))
        .selected
    ).toBe(true);
  });

  test("failed, applied and dismissed rows are never selectable", () => {
    for (const row of [
      { ...named, failureCode: "too_large_for_drive_ocr", ocrStatus: "failed" as const },
      { ...named, reviewStatus: "applied" as const },
      { ...named, reviewStatus: "dismissed" as const },
    ]) {
      expect(effectiveReviewRow(row, draft({ selected: true }))).toMatchObject({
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
      expect(effectiveReviewRow(row, draft({ selected: true })).selected).toBe(true);
    }
  });

  test("degenerate TD3 line two never passes check digits or auto-preselects a row", () => {
    const lineOne = "P<INDVERMA<<ASHA<KIRAN<<<<<<<<<<<<<<<<<<<<<<";
    for (const lineTwo of ["<".repeat(44), "0".repeat(44)]) {
      const extracted = extractPassportName(`${lineOne}\n${lineTwo}`);
      expect(extracted.ok).toBe(true);
      if (!extracted.ok) {
        continue;
      }
      expect(extracted.mrzChecksumValid).toBe(false);
      const row = effectiveReviewRow(
        {
          ...named,
          givenNames: extracted.givenNames,
          mrzChecksumValid: extracted.mrzChecksumValid,
          possiblyTruncated: extracted.possiblyTruncated,
          source: extracted.source,
          surname: extracted.surname,
          warnings: extracted.warnings,
        },
        undefined
      );
      expect(row).toMatchObject({
        incomplete: true,
        selectable: true,
        selected: false,
      });
    }
  });

  test("edits made against an earlier revision are dropped once the file is read again", () => {
    const edited = updateDraft(named, undefined, { givenNames: "Asha", selected: false });
    expect(edited.reviewRevision).toBe(2);
    expect(effectiveReviewRow(named, edited)).toMatchObject({
      givenNames: "Asha",
      selected: false,
    });
    const reread = { ...named, reviewRevision: 3 };
    expect(effectiveReviewRow(reread, edited)).toMatchObject({
      givenNames: "ASHA KIRAN",
      selected: true,
    });
    expect(applyItems([reread], { "result-asha": edited })).toEqual([
      {
        givenNames: "ASHA KIRAN",
        resultId: "result-asha",
        reviewRevision: 3,
        surname: "VERMA",
        travellerId: "traveller-asha",
      },
    ]);
    // A later edit starts from the new revision, not the stale draft.
    expect(updateDraft(reread, edited, { surname: "Verma" })).toEqual({
      reviewRevision: 3,
      surname: "Verma",
    });
  });

  test("apply carries the confirmations staff gave for these exact values, and only those", () => {
    const confirmed = withConfirmation(
      named,
      withConfirmation(named, undefined, { reconfirm: true }),
      { confirmClear: true }
    );
    expect(applyItems([named], { "result-asha": confirmed })).toEqual([
      {
        confirmClear: true,
        givenNames: "ASHA KIRAN",
        reconfirm: true,
        resultId: "result-asha",
        reviewRevision: 2,
        surname: "VERMA",
        travellerId: "traveller-asha",
      },
    ]);
    expect(applyItems([named], {})[0]).not.toHaveProperty("reconfirm");
    expect(applyItems([named], {})[0]).not.toHaveProperty("confirmClear");
  });

  test("changing the traveller or a name after confirming voids the confirmation", () => {
    const confirmed = withConfirmation(named, undefined, { reconfirm: true });
    for (const patch of [
      { travellerId: "traveller-rohit" },
      { givenNames: "Asha" },
      { surname: "Varma" },
    ]) {
      const [sent] = applyItems([named], { "result-asha": updateDraft(named, confirmed, patch) });
      expect(sent).not.toHaveProperty("reconfirm");
    }
    // A re-read of the file voids it too.
    const [reread] = applyItems([{ ...named, reviewRevision: 3 }], { "result-asha": confirmed });
    expect(reread).not.toHaveProperty("reconfirm");
    // The confirmation stays tied to the values it was given for: editing back to exactly those
    // values, at the same revision, is what staff confirmed.
    const restored = updateDraft(named, updateDraft(named, confirmed, { givenNames: "Asha" }), {
      givenNames: "ASHA KIRAN",
    });
    expect(applyItems([named], { "result-asha": restored })[0]).toHaveProperty("reconfirm", true);
  });

  test("apply sends staff edits for ticked rows only, with the revision reviewed", () => {
    const other = { ...named, id: "result-other", suggestedTravellerId: undefined };
    expect(
      applyItems([named, other], {
        "result-asha": draft({ givenNames: "Asha", travellerId: "traveller-rohit" }),
      })
    ).toEqual([
      {
        givenNames: "Asha",
        resultId: "result-asha",
        reviewRevision: 2,
        surname: "VERMA",
        travellerId: "traveller-rohit",
      },
    ]);
    expect(applyItems([named], { "result-asha": draft({ selected: false }) })).toEqual([]);
  });

  test("speaks plainly about failures and warnings, with a safe fallback", () => {
    expect(fileFailureMessage("too_large_for_drive_ocr")).toContain("smaller scan");
    expect(fileFailureMessage("something_new")).toBe("Drive could not read this file.");
    expect(fileFailureMessage("read_interrupted")).toContain("Replace it in Drive");
    expect(runFailureMessage("folder_not_found")).toContain("Share the folder");
    expect(runFailureMessage(undefined)).toBe("The scan stopped unexpectedly. Scan again.");
    expect(warningMessage("possibly_truncated")).toContain("cut short");
    expect(applyRefusalMessage("review_changed")).toBe("This passport was re-read; review again.");
    expect(applyRefusalMessage("invalid_name")).toContain("letters, spaces, hyphens");
  });
});

const item = (index: number, travellerId = `traveller-${index}`): ApplyItem => ({
  givenNames: "SYNTHETIC",
  resultId: `result-${index}`,
  reviewRevision: 1,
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
    expect(runFailureMessage("listing_incomplete")).toContain("only in part");
    expect(runFailureMessage("access_changed")).toContain("Start the scan again");
    expect(runFailureMessage("revoke_pending")).toBe(CONNECTION_MESSAGES.revoke_pending);
    expect(fileFailureMessage("too_large_for_drive_ocr")).toContain("10 MB");
  });
});
