import { afterEach, describe, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { getFunctionName } from "convex/server";
import ExcelJS from "exceljs";
import type { ActionCtx } from "../_generated/server";
import { encryptPassportDetails } from "../lib/encryption";
import {
  PASSENGER_EXPORT_MAX_ROW_BYTES,
  PASSENGER_EXPORT_MERGE_FAN_IN,
  PASSENGER_EXPORT_WORKER_MEMORY_BUDGET_BYTES,
} from "./passengerExportPolicy";
import type {
  PassengerExportSortableRow,
  PassengerExportSourceRow,
} from "./passengerExportSourceContract";
import {
  continuePassengerExportAction,
  mapPassengerExportRow,
  mergePassengerExportChunkFiles,
  type PassengerExportWorkerArgs,
  passengerExportSourceOrder,
  serializePassengerExportChunk,
} from "./passengerExportWorker";

const directories: string[] = [];
const execFileAsync = promisify(execFile);

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "passenger-export-test-"));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true }))
  );
});

function sortableRow(createdAt: number): PassengerExportSortableRow {
  return { createdAt, fullName: `Traveller ${String(createdAt).padStart(6, "0")}` };
}

const PASSENGER_EXPORT_MEMORY_PROBE = `
  import { writePassengerExportFile } from "./passengerExportWorkbook.ts";

  const outputPath = process.env.PASSENGER_EXPORT_TEST_OUTPUT;
  if (!outputPath) throw new Error("PASSENGER_EXPORT_TEST_OUTPUT is required");
  const baselineRss = process.memoryUsage().rss;
  let peakRss = baselineRss;
  async function* rows() {
    for (let index = 0; index < 20_000; index += 1) {
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      yield {
        createdAt: index,
        exception: { numberHash: String(index).padStart(64, "0"), problems: ["Details not checked"], status: "Not checked" },
        fullName: "Traveller " + String(index).padStart(6, "0"),
      };
      if (index % 250 === 0) await Promise.resolve();
    }
  }
  const result = await writePassengerExportFile(process.env.PASSENGER_EXPORT_TEST_KIND, "JC-0042-NS", rows(), outputPath, "2026-12-26");
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
  process.stdout.write(JSON.stringify({ memoryDelta: peakRss - baselineRss, result }));
`;

async function runPassengerExportMemoryProbe(outputPath: string, kind = "passenger") {
  const { stdout } = await execFileAsync(
    process.execPath,
    ["--eval", PASSENGER_EXPORT_MEMORY_PROBE],
    {
      cwd: import.meta.dir,
      env: {
        ...process.env,
        PASSENGER_EXPORT_TEST_KIND: kind,
        PASSENGER_EXPORT_TEST_OUTPUT: outputPath,
      },
      maxBuffer: 1024 * 1024,
      timeout: 30_000,
    }
  );
  // SAFETY: This test controls the asserted value at the framework boundary below.
  return fromPartial<{
    memoryDelta: number;
    result: { fileName: string; rowCount: number };
  }>(JSON.parse(stdout));
}

describe("Bounded passenger export worker", () => {
  test("Externally merges more than one fan-in of sorted chunks without gaps or duplicates", async () => {
    const directory = await temporaryDirectory();
    const chunkCount = PASSENGER_EXPORT_MERGE_FAN_IN + 4;
    const paths: string[] = [];
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
      const rows = Array.from({ length: 10 }, (_, offset) =>
        sortableRow(offset * chunkCount + chunkIndex)
      ).sort(passengerExportSourceOrder);
      const path = join(directory, `chunk-${chunkIndex}.jsonl`);
      // biome-ignore lint/performance/noAwaitInLoops: fixtures are written in deterministic page order.
      await writeFile(path, serializePassengerExportChunk(rows));
      paths.push(path);
    }

    const mergedPath = await mergePassengerExportChunkFiles(paths, directory);
    // SAFETY: every merged JSON line was serialized from PassengerExportSortableRow fixtures in this test.
    const merged = (await readFile(mergedPath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => fromPartial<PassengerExportSortableRow>(JSON.parse(line)));

    expect(merged).toHaveLength(chunkCount * 10);
    expect(merged.map((row) => row.createdAt)).toEqual(
      Array.from({ length: chunkCount * 10 }, (_, index) => index)
    );
  });

  test("Rejects a source row above the explicit per-row byte budget", () => {
    expect(() =>
      serializePassengerExportChunk([
        {
          createdAt: 1,
          fullName: "x".repeat(PASSENGER_EXPORT_MAX_ROW_BYTES + 1),
        },
      ])
    ).toThrow("The details of one traveller are too long for the sheet");
  });

  test("Streams a representative 20,000-row workbook within the worker memory budget", async () => {
    const directory = await temporaryDirectory();
    const outputPath = join(directory, "large-passenger-export.xlsx");
    // RSS is process-wide. Run the measurement in an isolated process so other
    // concurrently loaded test files cannot inflate the worker's memory delta.
    const { memoryDelta, result } = await runPassengerExportMemoryProbe(outputPath);

    expect(result).toEqual({
      fileName: "JC-0042-NS-ticketing-passengers.xlsx",
      listedCount: 20_000,
      rowCount: 20_000,
    });
    expect(memoryDelta).toBeLessThan(PASSENGER_EXPORT_WORKER_MEMORY_BUDGET_BYTES);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(outputPath);
    expect(workbook.worksheets[0]?.rowCount).toBe(20_001);
    expect(workbook.worksheets[0]?.getRow(20_001).getCell(3).value).toBe("019999");
  }, 30_000);
});

test("Streams 20,000 guests to the exceptions sheet within the worker memory budget", async () => {
  const directory = await temporaryDirectory();
  const { memoryDelta, result } = await runPassengerExportMemoryProbe(
    join(directory, "large-exceptions.xlsx"),
    "exceptions"
  );
  expect(result).toMatchObject({ listedCount: 20_000, rowCount: 20_000 });
  expect(memoryDelta).toBeLessThan(PASSENGER_EXPORT_WORKER_MEMORY_BUDGET_BYTES);
}, 30_000);

describe("MapPassengerExportRow", () => {
  const previousKey = process.env.ENCRYPTION_KEY;
  afterEach(() => {
    if (previousKey === undefined) {
      delete process.env.ENCRYPTION_KEY;
    } else {
      process.env.ENCRYPTION_KEY = previousKey;
    }
  });

  function sourceRow(encryptedPassportPayload: string) {
    return fromPartial<PassengerExportSourceRow>({
      createdAt: 1,
      encryptedPassportPayload,
      fullName: "Traveller",
      tickets: [],
    });
  }

  test("Exports blank passport cells for one unreadable payload", () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

    expect(mapPassengerExportRow(sourceRow("not:a:payload")).passport).toEqual({});
  });

  test("Carries the guest's travel date to the workbook row", () => {
    const row = fromPartial<PassengerExportSourceRow>({
      ...sourceRow(""),
      travelDate: "2027-03-01",
    });
    expect(mapPassengerExportRow(row).travelDate).toBe("2027-03-01");
  });

  test("Fails the export instead of blanking every passport when the key is missing", () => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const payload = encryptPassportDetails({
      dateOfBirth: "1990-01-01",
      expiryDate: "2034-01-01",
      nationality: "INDIAN",
      number: "Z1234567",
    });
    delete process.env.ENCRYPTION_KEY;

    expect(() => mapPassengerExportRow(sourceRow(payload))).toThrow("ENCRYPTION_KEY");
  });
});

describe("Finishing an export from stored source chunks", () => {
  // The storage and the operation table are the worker's edges; the merge and the workbook are real.
  async function exportedValidity(chunk: string, rowCount: number) {
    const operation = {
      jobCode: "JC-0001",
      leaseId: "lease",
      rowsProcessed: rowCount,
      sourceChunkCount: 1,
      sourceDone: true,
      status: "running",
    };
    const stored: Blob[] = [];
    const mutations: string[] = [];
    const ctx = fromPartial<ActionCtx>({
      runMutation: (reference: Parameters<typeof getFunctionName>[0]) => {
        mutations.push(getFunctionName(reference));
        return Promise.resolve(null);
      },
      runQuery: (reference: Parameters<typeof getFunctionName>[0]) =>
        Promise.resolve(
          getFunctionName(reference).endsWith("listPassengerExportSourceChunks")
            ? [{ continueCursor: "", isDone: true, pageIndex: 0, rowCount, storageId: "chunk" }]
            : operation
        ),
      storage: {
        getUrl: () => Promise.resolve(`data:application/x-ndjson,${encodeURIComponent(chunk)}`),
        store: async (blob: Blob) => {
          // The worker deletes its temporary directory, so read the file before it returns.
          stored.push(new Blob([await blob.arrayBuffer()]));
          return "artifact";
        },
      },
    });
    await continuePassengerExportAction(
      ctx,
      fromPartial<PassengerExportWorkerArgs>({ exportKind: "passport", leaseId: "lease" })
    );
    expect(mutations).toContain("crm/imports:completePassengerExportOperation");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(fromAny<never, unknown>(await stored[0]?.arrayBuffer()));
    const sheet = workbook.getWorksheet("Passport");
    return Array.from({ length: rowCount }, (_, index) => {
      const row = sheet?.getRow(index + 2);
      return [row?.getCell(8).value, row?.getCell(9).value ?? ""];
    });
  }

  const passport = { dateOfBirth: "", issueDate: "", number: "L898902C3" };
  const today = Date.now();
  const dayFromNow = (days: number) =>
    new Date(today + days * 86_400_000).toISOString().slice(0, 10);

  test("Decides each streamed row from its own travel date", async () => {
    const chunk = serializePassengerExportChunk([
      {
        createdAt: 1,
        fullName: "Valid",
        passport: { ...passport, expiryDate: "2099-01-05" },
        travelDate: dayFromNow(30),
      },
      {
        createdAt: 2,
        fullName: "Too short",
        passport: { ...passport, expiryDate: "2099-01-05" },
        travelDate: "2098-12-01",
      },
    ]);
    expect(await exportedValidity(chunk, 2)).toEqual([
      ["05-Jan-2099", "Yes"],
      ["05-Jan-2099", "No"],
    ]);
  });

  test("Never says Yes for a chunk stored before rows carried a travel date", async () => {
    const chunk = `${[
      { createdAt: 1, fullName: "Unknown", passport: { ...passport, expiryDate: "2099-01-05" } },
      { createdAt: 2, fullName: "Expired", passport: { ...passport, expiryDate: "2020-01-05" } },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n")}\n`;
    expect(await exportedValidity(chunk, 2)).toEqual([
      ["05-Jan-2099", ""],
      ["05-Jan-2020", "No"],
    ]);
  });
});
