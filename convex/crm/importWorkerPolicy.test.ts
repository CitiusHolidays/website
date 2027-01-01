import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import { preparePassengerRows } from "./importRows";
import {
  classifyImportError,
  earlierImportBatchId,
  IMPORT_CONFLICT_MESSAGE,
  IMPORT_PROVENANCE_INCOMPLETE_MESSAGE,
  IMPORT_WORKER_CONCURRENCY,
  isImportConflict,
  LONGER_NAME_MESSAGE,
  mapWithConcurrency,
  publicImportErrorMessage,
  ROW_OUTSIDE_GROUP_MESSAGE,
  reopenFailedRows,
  resumeImportBatch,
  SAME_NAME_GUESTS_MESSAGE,
  stableImportBatchId,
  summarizeImportBatchResults,
} from "./importWorkerPolicy";

describe("Bounded import worker policy", () => {
  test("Never exceeds the worker ceiling and preserves batch order at workbook scale", async () => {
    const batches = Array.from({ length: 41 }, (_, index) => index);
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency(batches, IMPORT_WORKER_CONCURRENCY, async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return item * 2;
    });

    expect(peak).toBe(IMPORT_WORKER_CONCURRENCY);
    expect(results).toEqual(batches.map((item) => item * 2));
  });

  test("Shows a refused row in the words it was refused with, and tries it again", () => {
    const refusal = new ConvexError("Uncaught ConvexError: at crm/imports.ts");
    refusal.data = ROW_OUTSIDE_GROUP_MESSAGE;
    expect(publicImportErrorMessage(refusal)).toBe(ROW_OUTSIDE_GROUP_MESSAGE);
    expect(classifyImportError(refusal)).toBe("retryable");
    refusal.data = SAME_NAME_GUESTS_MESSAGE;
    expect(classifyImportError(refusal)).toBe("retryable");
  });

  test("Goes on with the rows that failed for a passing reason, and with no others", () => {
    const failure = (row: number | string, kind: "retryable" | "terminal") => ({
      id: `batch:row:${row}`,
      kind,
      message: "x",
    });
    const earlier = {
      accepted: 4,
      batchId: "batch",
      created: 1,
      errors: [failure(1, "terminal"), failure(3, "retryable")],
      failed: 2,
      processed: 3,
      remaining: 1,
      roomSummary: { Twin: 2 },
      rowResults: [],
      status: "retryable",
      updated: 1,
    };
    const resumed = resumeImportBatch(earlier, 4);
    expect([...(resumed?.rowIndexes ?? [])]).toEqual([3]);
    expect(resumed?.result).toMatchObject({ created: 1, failed: 1, processed: 3, updated: 1 });
    // A receipt that does not add up is not trusted: every row is tried.
    expect(resumeImportBatch({ ...earlier, remaining: 2 }, 4)).toBeNull();
    expect(resumeImportBatch(earlier, 5)).toBeNull();
    for (const row of ["", "x", 9]) {
      expect(resumeImportBatch({ ...earlier, errors: [failure(row, "retryable")] }, 4)).toBeNull();
    }
  });

  test("Uses stable content identities while excluding randomized encrypted payloads", () => {
    const first = stableImportBatchId("jobCards_1", 0, [
      { encryptedPassportPayload: "cipher-one", fullName: "A", importKey: "row-1" },
    ]);
    const retry = stableImportBatchId("jobCards_1", 0, [
      { encryptedPassportPayload: "cipher-two", fullName: "A", importKey: "row-1" },
    ]);
    const corrected = stableImportBatchId("jobCards_1", 0, [
      { encryptedPassportPayload: "cipher-three", fullName: "A corrected", importKey: "row-1" },
    ]);

    expect(retry).toBe(first);
    expect(corrected).not.toBe(first);
  });

  test("Changes batch identity when only protected passport content is corrected", () => {
    const previousKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 11).toString("base64");
    try {
      const baseRow = {
        fullName: "Anshika Agarwal",
        id: "Sheet1:2",
        importKey: "row-1",
        sourceRowNumber: 2,
        sourceSheet: "Sheet1",
      };
      const [first] = preparePassengerRows([
        {
          ...baseRow,
          passport: {
            dateOfBirth: "1987-07-26",
            expiryDate: "2036-02-11",
            issueDate: "2026-02-12",
            nationality: "INDIAN",
            number: "AK429734",
          },
        },
      ]);
      const [retry] = preparePassengerRows([
        {
          ...baseRow,
          passport: {
            dateOfBirth: "1987-07-26",
            expiryDate: "2036-02-11",
            issueDate: "2026-02-12",
            nationality: "INDIAN",
            number: "AK429734",
          },
        },
      ]);
      const [corrected] = preparePassengerRows([
        {
          ...baseRow,
          passport: {
            dateOfBirth: "1987-07-27",
            expiryDate: "2036-02-11",
            issueDate: "2026-02-12",
            nationality: "INDIAN",
            number: "AK429734",
          },
        },
      ]);

      const firstId = stableImportBatchId("jobCards_1", 0, [first]);
      expect(stableImportBatchId("jobCards_1", 0, [retry])).toBe(firstId);
      expect(stableImportBatchId("jobCards_1", 0, [corrected])).not.toBe(firstId);
      expect(retry.encryptedPassportPayload).not.toBe(first.encryptedPassportPayload);
    } finally {
      if (previousKey === undefined) {
        delete process.env.ENCRYPTION_KEY;
      } else {
        process.env.ENCRYPTION_KEY = previousKey;
      }
    }
  });

  test("Keeps partial retry work visible instead of marking the batch set complete", () => {
    const summary = summarizeImportBatchResults([
      {
        accepted: 50,
        batchId: "batch-1",
        created: 50,
        errors: [],
        failed: 0,
        processed: 50,
        remaining: 0,
        roomSummary: { Twin: 50 },
        status: "completed",
        updated: 0,
      },
      {
        accepted: 50,
        batchId: "batch-2",
        created: 20,
        errors: [{ id: "row-80", kind: "retryable", message: "temporarily unavailable" }],
        failed: 30,
        processed: 20,
        remaining: 30,
        roomSummary: { Single: 20 },
        status: "retryable",
        updated: 0,
      },
    ]);

    expect(summary).toMatchObject({
      accepted: 100,
      completed: false,
      failed: 30,
      processed: 70,
      remaining: 30,
    });
    expect(summary.roomSummary).toEqual({ Single: 20, Twin: 50 });
  });

  test("Separates retryable infrastructure failures from terminal row failures", () => {
    expect(classifyImportError(new Error("network temporarily unavailable"))).toBe("retryable");
    expect(
      classifyImportError(new Error("Travel Batch must belong to the selected Job Card"))
    ).toBe("terminal");
  });

  test("Calls only known refusals final, so that no lost guest is", () => {
    const lost = ["fetch failed", "Your request couldn't be completed. Try again later.", ""];
    for (const words of lost) {
      expect(classifyImportError(new Error(words))).toBe("retryable");
    }
    expect(classifyImportError(new ConvexError("FORBIDDEN"))).toBe("terminal");
    expect(classifyImportError(new Error("Travel Batch not found for B09"))).toBe("terminal");
    expect(classifyImportError(new ConvexError(LONGER_NAME_MESSAGE))).toBe("retryable");
  });

  test("Opens the rows of a finished batch that were never saved, and only those", () => {
    const finished = {
      accepted: 3,
      batchId: "batch",
      created: 1,
      errors: [{ id: "batch:row:1", kind: "terminal" as const, message: "FORBIDDEN" }],
      failed: 1,
      processed: 3,
      remaining: 0,
      roomSummary: {},
      status: "completed",
      updated: 1,
    };
    const resumed = resumeImportBatch(reopenFailedRows(finished), 3);
    expect(resumed?.rowIndexes).toEqual(new Set([1]));
    expect(resumed?.result).toMatchObject({ created: 1, failed: 0, processed: 2, remaining: 1 });
  });

  test("Counts guests that an earlier upload created as updated", () => {
    const batch = {
      accepted: 1,
      batchId: "batch",
      created: 1,
      errors: [],
      failed: 0,
      processed: 1,
      remaining: 0,
      roomSummary: {},
      status: "completed",
      updated: 0,
    };
    const repeated = { ...batch, createdBefore: 1 };
    expect(summarizeImportBatchResults([repeated, repeated, batch])).toMatchObject({
      created: 1,
      updated: 2,
    });
  });

  test("Explains create conflicts and incomplete provenance with current guidance", () => {
    expect(classifyImportError(new ConvexError(IMPORT_CONFLICT_MESSAGE))).toBe("retryable");
    expect(classifyImportError(new ConvexError(IMPORT_PROVENANCE_INCOMPLETE_MESSAGE))).toBe(
      "retryable"
    );
    expect(IMPORT_CONFLICT_MESSAGE).toContain("passport number");
    expect(IMPORT_CONFLICT_MESSAGE).toContain("the same details");
    expect(IMPORT_CONFLICT_MESSAGE).toContain("Job Card");
    expect(IMPORT_CONFLICT_MESSAGE).not.toContain("Re-preview");
    expect(IMPORT_CONFLICT_MESSAGE).not.toContain("retry the import");
    expect(IMPORT_PROVENANCE_INCOMPLETE_MESSAGE).toContain("earlier upload of this sheet");
    expect(IMPORT_PROVENANCE_INCOMPLETE_MESSAGE).toContain("Job Card");
    expect(IMPORT_PROVENANCE_INCOMPLETE_MESSAGE).not.toContain("start a fresh import");
  });
});

const BATCH_ID = /^passenger:jobCards_1:0:k1:[0-9a-f]{16}$/;

test("The id of a batch from before numbers were hashed is still known, and no id tells a plain value", () => {
  const row = {
    encryptedPassportPayload: "x",
    fullName: "RAO MEERA",
    id: "Passport:2",
    importKey: "passport:Q1112223",
  };
  // Made by the code of then for this row.
  expect(earlierImportBatchId("jobCards_1", 0, [row])).toEqual({
    checkValue: "6a8a2f1277efca76",
    place: "passenger:jobCards_1:0:",
  });
  const keyed = { ...row, importKey: "k1:synthetic" };
  const id = stableImportBatchId("jobCards_1", 0, [keyed]);
  expect(id).toMatch(BATCH_ID);
  const carrying = { ...keyed, earlier: { importKey: row.importKey } };
  expect(stableImportBatchId("jobCards_1", 0, [carrying])).toBe(id);
});

test("Knows a clash by the words of today and by those a saved receipt can hold", () => {
  expect(isImportConflict({ message: IMPORT_CONFLICT_MESSAGE })).toBe(true);
  expect(
    isImportConflict({
      message:
        "Another guest on this Job Card now matches this row by passport number or import identity. Resolve the conflict on the Job Card before retrying, or update the guest directly.",
    })
  ).toBe(true);
  expect(isImportConflict({ message: "Something else" })).toBe(false);
});
