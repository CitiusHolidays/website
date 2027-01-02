import { getFunctionAddress } from "convex/server";
import { expect, test } from "vitest";
import { stuckRow } from "@/components/portal/recovery/recoveryWords";
import { api } from "../../../convex/_generated/api";
import type { ActionCtx } from "../../../convex/_generated/server";
import { FAULT_MESSAGE, OTHER_NUMBER_MESSAGE } from "../../../convex/crm/importWorkerPolicy";
import { commitPassengerImportAction } from "../../../convex/crm/passengerImportCommit";
import {
  type Harness,
  installImportEncryptionKey,
  KNOWN_NUMBER,
  previewRows,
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

const ADVICE =
  "Import the same sheet again where you first did: in Operations, under Sheets on the trip's page, or on the Ticket Dashboard under More, Import Passengers. If a row is not saved again, the reason is beside it, in the check before the upload or in the report after it. Put that right, then import once more. Saved rows are not saved twice.";
/** The reasons in the report after the upload. */
const reasonsOf = (results: Pick<Awaited<ReturnType<typeof upload>>[number], "rowResults">[]) =>
  results.flatMap(({ rowResults = [] }) =>
    rowResults.flatMap(({ disposition, message }) => (disposition === "failed" ? [message] : []))
  );
/** The reasons in the check before it. */
const checkBefore = async (f: Harness, rows = SHEET) =>
  (await previewRows(f, rows)).flatMap(({ message }) => message ?? []);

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
  expect(row.words).toBe("1 of 2 rows not saved yet. 1 row was tried and could not be saved.");
  expect(row.advice).toBe(ADVICE);

  // Followed word for word: again, then the reason beside the row, here in both places.
  expect(reasonsOf(await upload(f))).toEqual([OTHER_NUMBER_MESSAGE]);
  expect(await checkBefore(f)).toEqual([OTHER_NUMBER_MESSAGE]);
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

test("a row for a Travel Batch the Job Card lacks has its reason in the report, as the words say", async () => {
  const f = await setup();
  const sheet = rowsOfSheet(
    "visa",
    ["SURNAME", "GIVEN NAME", "Travel Batch"],
    ["RAO", "MEERA", "North"],
    ["SHAH", "KIRAN", ""]
  );
  await upload(f, sheet);
  const [row] = await recovery(f);
  expect(row.words).toBe("1 of 2 rows not saved yet. 1 row was tried and could not be saved.");
  expect(row.advice).toBe(ADVICE);
  expect(await checkBefore(f, sheet)).toEqual([]);
  expect(reasonsOf(await upload(f, sheet))).toEqual([
    "Travel Batch not found for North. Add it to the Job Card or correct the sheet, then import again.",
  ]);
  await f.t.run((ctx) =>
    ctx.db.insert("travelBatches", {
      batchCode: "NORTH",
      batchReference: "North",
      confirmedPax: 1,
      createdAt: 1,
      createdBy: "synthetic-ops",
      jobCardId: f.jobCardId,
      status: "Open",
      updatedAt: 1,
    })
  );
  await upload(f, sheet);
  expect(await recovery(f)).toEqual([]);
});

test("a row that failed for a passing fault is simply imported again, which the words say first", async () => {
  const f = await setup();
  const [access, [request]] = await Promise.all([
    f.ops.query(api.crm.staff.getMyPortalAccess, {}),
    passengerImportCommitRequests(f.jobCardId, SHEET),
  ]);
  if (!(access && request)) {
    throw new Error("expected access and a request");
  }
  const result = await f.ops.action((ctx) => {
    let isFirst = true;
    const lossy: ActionCtx = {
      ...ctx,
      runMutation: (reference, ...rest) => {
        const isSave =
          getFunctionAddress(reference).name === "crm/imports:commitPassengerImportRow";
        if (isSave && isFirst) {
          isFirst = false;
          return Promise.reject(new Error("fetch failed"));
        }
        return ctx.runMutation(reference, ...rest);
      },
    };
    return commitPassengerImportAction(lossy, access, request);
  });
  expect(reasonsOf([result])).toEqual([FAULT_MESSAGE]);
  const [row] = await recovery(f);
  expect(row.advice).toBe(ADVICE);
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
    "Import the same sheet again where you first did: in Operations, under Sheets on the trip's page, or on the Ticket Dashboard under More, Import Passengers. Saved rows are not saved twice."
  );
});
