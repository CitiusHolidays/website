import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  type Harness,
  setup,
  sheetRow,
  travellersOf,
} from "../../test-helpers/passengerImportHarness";
import { api, internal } from "../_generated/api";
import { IMPORT_PAUSED_MESSAGE, IMPORT_PAUSED_PART_WAY_MESSAGE } from "./travellerImportPause";

/** A traveller import and the rebuild of `personalHashRebuild` never save at the same time. */

const secret = "synthetic-migration-secret";
beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("MIGRATION_SECRET", secret);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Two made-up old guests, so that the rebuild has more than one page at one row each. */
const withOldGuests = () =>
  setup(
    { fullName: "SAMPLE ONE", importKey: "sample one|1990-01-02" },
    { fullName: "SAMPLE TWO", importKey: "sample two|1990-01-02" }
  );
const step = (f: Harness) =>
  f.t.mutation(internal.crm.personalHashRebuild.rebuild, { limit: 1, secret });
async function finish(f: Harness) {
  const { next } = await step(f);
  if (next) {
    await finish(f);
  }
}
const marksOf = (f: Harness) => f.t.run((ctx) => ctx.db.query("travellerImportMarks").collect());

/** Batch `batchIndex` of a sheet of 51 rows: fifty in the first, one in the last. */
function send(f: Harness, batchIndex: 0 | 1) {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    ...sheetRow("SHEET", `GUEST${String.fromCharCode(65 + (index % 26)).repeat(1 + index / 26)}`),
    id: `Passport:${index + 2}`,
    importKey: `sheet-${index}`,
    sourceRowNumber: index + 2,
  }));
  return f.ops.action(api.crm.importActions.commitPassengerImport, {
    jobCardId: f.jobCardId,
    operation: {
      batchIndex,
      batchTotal: 2,
      complete: batchIndex === 1,
      importKinds: ["passport"],
      sourceDigest: "a".repeat(64),
      total: rows.length,
    },
    rows: batchIndex === 0 ? rows.slice(0, 50) : rows.slice(50),
  });
}

test("An import is refused from the first page of the rebuild to the last, and saves nothing", async () => {
  const f = await withOldGuests();
  expect(await step(f)).toMatchObject({ importsRunning: 0 });
  await expect(send(f, 0)).rejects.toThrow(IMPORT_PAUSED_MESSAGE);
  const stored = await f.t.run(async (ctx) => [
    await ctx.db.query("passengerImportOperations").collect(),
    await ctx.db.query("passengerImportOperationBatches").collect(),
    await ctx.db.query("crmImportBatches").collect(),
  ]);
  expect(stored).toEqual([[], [], []]);
  expect(await travellersOf(f)).toHaveLength(2);

  await finish(f);
  expect(await marksOf(f)).toEqual([]);
  expect(await send(f, 0)).toMatchObject({ created: 50, failed: 0 });
});

test("A rebuild that stopped half way lets imports in again, and goes on where it stopped", async () => {
  const f = await withOldGuests();
  const { next } = await step(f);
  const [mark] = await marksOf(f);
  expect(mark).toMatchObject({ kind: "rebuild", next });
  expect((mark?.until ?? 0) - Date.now()).toBeLessThanOrEqual(120_000);
  await f.t.run(async (ctx) => {
    if (mark) {
      await ctx.db.patch("travellerImportMarks", mark._id, { until: Date.now() - 1 });
    }
  });
  expect(await send(f, 0)).toMatchObject({ created: 50, failed: 0 });
  expect(await marksOf(f)).toMatchObject([{ kind: "rebuild", next }]);
  await finish(f);
  expect((await travellersOf(f)).filter(({ importKey }) => !importKey?.startsWith("k1:"))).toEqual(
    []
  );
});

test("The rebuild changes nothing while an import runs, and not for good when that one died", async () => {
  const f = await withOldGuests();
  const markId = await f.t.mutation(internal.crm.travellerImportPause.startTravellerImport, {
    batches: 1,
  });
  const waiting = { changed: 0, importsRunning: 1, next: { cursor: null, stage: "passports" } };
  expect(await step(f)).toMatchObject(waiting);
  expect(await step(f)).toMatchObject(waiting);
  // No other import starts meanwhile, so the wait has an end.
  await expect(send(f, 0)).rejects.toThrow(IMPORT_PAUSED_MESSAGE);
  await f.t.run(async (ctx) => {
    if (markId) {
      await ctx.db.patch("travellerImportMarks", markId, { until: Date.now() - 1 });
    }
  });
  await finish(f);
  expect(await marksOf(f)).toEqual([]);
});

test("The later rows of an upload wait for the rebuild, and the same press goes on", async () => {
  const f = await withOldGuests();
  expect(await send(f, 0)).toMatchObject({ created: 50, failed: 0 });
  await step(f);
  const rest = send(f, 1);
  await finish(f);
  expect(await rest).toMatchObject({ created: 1, failed: 0 });
  expect(await travellersOf(f)).toHaveLength(53);
  expect(await marksOf(f)).toEqual([]);
});

test("The later rows are not left out without a word when the rebuild takes too long", async () => {
  const f = await withOldGuests();
  await send(f, 0);
  await step(f);
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let isRefused = false;
  const refused = expect(send(f, 1))
    .rejects.toThrow(IMPORT_PAUSED_PART_WAY_MESSAGE)
    .finally(() => {
      isRefused = true;
    });
  while (!isRefused) {
    await vi.advanceTimersByTimeAsync(1000);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  await refused;
  vi.useRealTimers();
  await finish(f);
  // The same sheet again: the saved rows are found, and the rest is added.
  await send(f, 0);
  expect(await send(f, 1)).toMatchObject({ created: 1, failed: 0 });
  expect(await travellersOf(f)).toHaveLength(53);
});

test("An import that fails leaves no mark behind", async () => {
  const f = await withOldGuests();
  await expect(
    f.ops.action(api.crm.importActions.commitPassengerImport, { jobCardId: f.jobCardId, rows: [] })
  ).rejects.toThrow();
  expect(await marksOf(f)).toEqual([]);
});
