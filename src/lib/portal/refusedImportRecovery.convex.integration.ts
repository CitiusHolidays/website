import { expect, test } from "vitest";
import { stuckRow } from "@/components/portal/recovery/recoveryWords";
import { api } from "../../../convex/_generated/api";
import {
  type Harness,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  setup,
} from "../../../test-helpers/passengerImportHarness";
import { rowsOfSheet } from "../../../test-helpers/passengerImportSheets";
import {
  passengerImportCommitRequests,
  runPassengerImportBatchSequence,
} from "./passengerImportClient";

installImportEncryptionKey();

const NEW_NUMBER = "T8888888";
const SHEET = rowsOfSheet(
  "traveller",
  ["SURNAME", "GIVEN NAME", "Passport Number"],
  ["RAO", "MEERA", NEW_NUMBER],
  ["SHAH", "KIRAN", "P2222222"]
);
let uploads = 0;

async function upload(f: Harness, rows = SHEET) {
  uploads += 1;
  const requests = await passengerImportCommitRequests(
    f.jobCardId,
    rows,
    `00000000-0000-4000-8000-${String(uploads).padStart(12, "0")}`
  );
  return await runPassengerImportBatchSequence(requests, (request) =>
    f.ops.action(api.crm.importActions.commitPassengerImport, request)
  );
}

/** What this person reads of their imports on the Recovery page. */
async function recovery(f: Harness) {
  const { page } = await f.ops.query(api.crm.recovery.list, {
    kind: "imports",
    paginationOpts: { cursor: null, numItems: 20 },
    referenceNow: Date.now(),
  });
  return page.map((item) => stuckRow("imports", item));
}

test("a row refused for another passport number says what helps, and doing that helps", async () => {
  const f = await setup({
    fullName: "MEERA RAO",
    givenName: "MEERA",
    number: KNOWN_NUMBER,
    surname: "RAO",
  });
  await upload(f);
  const [row] = await recovery(f);
  expect(row.words).toBe("1 of 2 rows not saved yet. 1 row was refused.");
  expect(row.advice).toContain("Put that right first, or it is refused again.");
  expect(row.advice).toContain("another passport number there, change it on the guest");

  // The advice of before: the same sheet again. It is refused again.
  await upload(f);
  expect(await recovery(f)).toHaveLength(1);

  // As staff do it: the new passport goes on the guest.
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const scan = new Blob([png], { type: "image/png" });
  await f.ops.action(api.crm.passportActions.encryptAndStorePassport, {
    fileName: "synthetic.png",
    mimeType: scan.type,
    number: NEW_NUMBER,
    tempStorageId: await f.t.run((ctx) => ctx.storage.store(scan)),
    travellerId: f.ids[0],
  });
  await upload(f);
  expect(await recovery(f)).toEqual([]);
});

test("an import that was only cut off is still just imported again", async () => {
  const f = await setup();
  await upload(f);
  await f.t.run(async (ctx) => {
    const [operation] = await ctx.db.query("passengerImportOperations").collect();
    await ctx.db.patch("passengerImportOperations", operation._id, {
      processed: 1,
      remaining: 1,
      status: "partial",
    });
  });
  const [row] = await recovery(f);
  expect(row.words).toBe("1 of 2 rows not saved yet.");
  expect(row.advice).toBe(
    "Import the same sheet again on the Job Card. Saved rows are not saved twice."
  );
});
