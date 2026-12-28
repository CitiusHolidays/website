// @vitest-environment node
import ExcelJS from "exceljs";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { NOW, outcome, type World, world } from "./groupWrites.fixture";

// Synthetic data only. A download of the traveller list, from the button to the file.

const COMMAND_ID = "00000000-0000-4000-8000-000000000001";
const DAY = 86_400_000;
const { getPassengerExportDownload, startPassengerExport } = api.crm.importActions;

const addStaff = async (w: World, key: string, roles: Doc<"staffUsers">["roles"]) => {
  const issuer = "https://passenger-export.test";
  const email = `${key}@passenger-export.test`;
  const authUserId = `${issuer}|${key}`;
  await w.t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name: `Synthetic ${key}`,
      roles,
      updatedAt: NOW,
    })
  );
  return w.t.withIdentity({ email, issuer, subject: key, tokenIdentifier: authUserId });
};

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", btoa("0".repeat(32)));
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const start = (w: World, commandId = COMMAND_ID) =>
  w.actor.action(startPassengerExport, {
    commandId,
    exportKind: "traveller",
    jobCardId: w.jobCardId,
  });

/** The export reads its own pages back by their web address, which the test storage has none of. */
const serveStoredFiles = (w: World) =>
  vi.stubGlobal("fetch", async (address: string) => {
    const bytes = await w.t.run(async (ctx) => {
      const files = await ctx.db.system.query("_storage").collect();
      const file = files.find(({ sha256 }) => address.endsWith(sha256));
      const blob = file && (await ctx.storage.get(file._id));
      return blob ? await blob.arrayBuffer() : null;
    });
    return bytes ? new Response(bytes) : new Response(null, { status: 404 });
  });
const finish = (w: World) => w.t.finishAllScheduledFunctions(() => vi.runAllTimers());

/**
 * Keeps what the export saves. The test storage holds on to the file on disk, which the export
 * deletes once it is saved, so the saved bytes are taken as they are read.
 */
const watchSavedFiles = () => vi.spyOn(Blob.prototype, "arrayBuffer");

async function namesInFile(saved: ReturnType<typeof watchSavedFiles>) {
  const index = saved.mock.contexts.findIndex(
    (blob) => blob instanceof Blob && blob.type.includes("spreadsheet")
  );
  const bytes = await saved.mock.results[index]?.value;
  if (!bytes) {
    throw new Error("no file");
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  const [sheet] = workbook.worksheets;
  const [heading, ...people] = (sheet?.getSheetValues() ?? []).flatMap((row) =>
    Array.isArray(row) ? [row.map(String)] : []
  );
  const surname = heading?.indexOf("SURNAME") ?? -1;
  const givenName = heading?.indexOf("GIVEN NAME") ?? -1;
  return people.map((row) => `${row[surname]} ${row[givenName]}`).sort();
}

describe("downloading the traveller list", () => {
  test("the file has everyone on this Job Card once and nobody from another", async () => {
    const w = await world("admin");
    serveStoredFiles(w);
    const saved = watchSavedFiles();
    const { operationId } = await start(w);
    expect(await outcome(w.actor.action(getPassengerExportDownload, { operationId }))).toBe(
      "Export file is not ready"
    );
    await finish(w);
    const download = await w.actor.action(getPassengerExportDownload, { operationId });
    expect(download.fileName).toContain("JC-1");
    expect(download.url).toBe(`/api/portal/exports/${operationId}`);
    expect(await namesInFile(saved)).toEqual([
      "Newcomer A",
      "Newcomer B",
      "Newcomer Nobody",
      "Traveller A",
      "Traveller B",
      "Traveller Nobody",
    ]);
  });
  test("pressing twice makes one file", async () => {
    const w = await world("admin");
    serveStoredFiles(w);
    const first = await start(w);
    expect(await start(w)).toEqual(first);
    expect(await outcome(start(w, "not-a-uuid"))).toBe("Command ID must be a UUID");
    await finish(w);
    expect(
      await w.t.run((ctx) => ctx.db.query("passengerExportOperations").collect())
    ).toHaveLength(1);
  });
  test("the file can no longer be downloaded after it expires", async () => {
    const w = await world("admin");
    serveStoredFiles(w);
    const { operationId } = await start(w);
    await finish(w);
    expect(await outcome(w.actor.action(getPassengerExportDownload, { operationId }))).toBe(
      "saved"
    );
    vi.setSystemTime(NOW + 30 * DAY);
    expect(await outcome(w.actor.action(getPassengerExportDownload, { operationId }))).toBe(
      "Export file is not ready"
    );
  });
  test("a role that cannot view passenger exports cannot start one", async () => {
    const w = await world("admin");
    serveStoredFiles(w);
    const seller = await addStaff(w, "seller", ["Sales"]);
    expect(
      await outcome(
        seller.action(startPassengerExport, {
          commandId: COMMAND_ID,
          exportKind: "traveller",
          jobCardId: w.jobCardId,
        })
      )
    ).toBe("FORBIDDEN");
    expect(await w.t.run((ctx) => ctx.db.query("passengerExportOperations").collect())).toEqual([]);
  });
  test("another Admin cannot download an export they did not start", async () => {
    const w = await world("admin");
    serveStoredFiles(w);
    const otherAdmin = await addStaff(w, "other-admin", ["Admin"]);
    const { operationId } = await start(w);
    await finish(w);
    expect(await outcome(otherAdmin.action(getPassengerExportDownload, { operationId }))).toBe(
      "FORBIDDEN"
    );
  });
});
