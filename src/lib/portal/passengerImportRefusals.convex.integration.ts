import { expect, test } from "vitest";
import { api } from "../../../convex/_generated/api";
import { FAULT_MESSAGE, publicImportErrorMessage } from "../../../convex/crm/importWorkerPolicy";
import { installImportEncryptionKey, setup } from "../../../test-helpers/passengerImportHarness";
import { rowsOfSheet } from "../../../test-helpers/passengerImportSheets";

installImportEncryptionKey();

test("A refused row says what to do, and never the text of a fault", async () => {
  const f = await setup();
  const [row] = rowsOfSheet(
    "passenger",
    ["WILLING TO GO", "Name As per Govt. ID Proof"],
    ["CONFIRMED", "SAMPLE ONE"]
  );
  const result = await f.ops.action(api.crm.importActions.commitPassengerImport, {
    jobCardId: f.jobCardId,
    rows: [{ ...row, travelBatchReference: "Nowhere" }],
  });
  expect(result.rowResults.map(({ message }) => message)).toEqual([
    "Travel Batch not found for Nowhere. Add it to the Job Card or correct the sheet, then import again.",
  ]);
  expect(publicImportErrorMessage(new Error("Uncaught Error: x at importProcessor.ts:373"))).toBe(
    FAULT_MESSAGE
  );
});
