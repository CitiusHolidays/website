import { fromAny } from "@total-typescript/shoehorn";
import type { FunctionReference } from "convex/server";
import { convexTest } from "convex-test";
import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { ActionCtx } from "../convex/_generated/server";
import type { PassportFields } from "../convex/crm/lib/passportFields";
import type { continuePassengerExportRef } from "../convex/crm/passengerExportFunctionReferences";
import {
  continuePassengerExportAction,
  type PassengerExportWorkerArgs,
} from "../convex/crm/passengerExportWorker";
import { encryptPassportFields, keyedHash as hash } from "../convex/lib/encryption";
import schema from "../convex/schema";
import { modules } from "../convex/test.setup";
import type { PassengerExportKind } from "../src/lib/portal/passengerExportContract";

// Synthetic data only: made-up names and the ICAO specimen's document number and issuing state.
export const ISSUER = "https://export-sheets.test";
export const NOW = Date.UTC(2026, 11, 26, 6);
export const SPECIMEN: PassportFields = {
  dateOfBirth: "1974-08-12",
  expiryDate: "2032-04-15",
  issueDate: "2022-04-16",
  nationality: "UTOPIA",
  number: "L898902C3",
  placeOfBirth: "ZENITH",
  placeOfIssue: "ZENITH CITY",
  sex: "F",
};

type ExportMutation = FunctionReference<"mutation", "internal">;

/** The encryption key and the clock every test of an export needs; call it once in a test file. */
export function installExportEnvironment() {
  const previousKey = process.env.ENCRYPTION_KEY;
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
  });
  afterAll(() => {
    if (previousKey === undefined) {
      Reflect.deleteProperty(process.env, "ENCRYPTION_KEY");
    } else {
      process.env.ENCRYPTION_KEY = previousKey;
    }
  });
  beforeEach(() => {
    // Reading a workbook waits on setImmediate, so only the scheduler's own timers are fake.
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
}

export const OTHER_STAFF = {
  sales: ["Sales"],
  ticketing: ["Ticketing"],
  tm: ["Tour Manager"],
  "tm-operations": ["Tour Manager", "Operations"],
  "tm-ticketing": ["Tour Manager", "Ticketing"],
  visa: ["Operations"],
} as const;

export type CheckStatus = Doc<"passportDetails">["checkStatus"];

export async function setup() {
  const t = convexTest({ modules, schema });
  const jobCardId = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|ops`,
      createdAt: NOW,
      email: "ops@export-sheets.test",
      emailNormalized: "ops@export-sheets.test",
      name: "Synthetic Ops Lead",
      roles: ["Operations Head"],
      updatedAt: NOW,
    });
    const collaboratorStaffIds = await Promise.all(
      Object.entries(OTHER_STAFF).map(([key, roles]) =>
        ctx.db.insert("staffUsers", {
          active: true,
          authUserId: `${ISSUER}|${key}`,
          createdAt: NOW,
          email: `${key}@export-sheets.test`,
          emailNormalized: `${key}@export-sheets.test`,
          name: `Synthetic ${key}`,
          roles: [...roles],
          updatedAt: NOW,
        })
      )
    );
    return await ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
      // Everyone reaches the Job Card itself, so only their permissions decide.
      collaboratorStaffIds,
      confirmedPax: 4,
      createdAt: NOW,
      createdBy: `${ISSUER}|ops`,
      jobCode: "JC-SHEETS",
      operationsOwnerId: staffId,
      status: "Open",
      travelEndDate: "2027-03-08",
      travelStartDate: "2027-03-01",
      updatedAt: NOW,
    });
  });
  const actor = (key: string) =>
    t.withIdentity({
      email: `${key}@export-sheets.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  // The worker reads its own chunks over their storage URL, which the harness only names.
  vi.stubGlobal("fetch", async (url: string) => {
    const [, sha256] = url.split("/api/storage/");
    const bytes = await t.run(async (ctx) => {
      const files = await ctx.db.system.query("_storage").collect();
      const file = files.find((candidate) => candidate.sha256 === sha256);
      const blob = file ? await ctx.storage.get(file._id) : null;
      return blob ? await blob.arrayBuffer() : null;
    });
    return bytes ? new Response(bytes) : new Response(null, { status: 404 });
  });
  return { actor, jobCardId, ops: actor("ops"), t };
}

export type Harness = Awaited<ReturnType<typeof setup>>;

export interface Guest {
  checkReason?: Doc<"passportDetails">["checkReason"];
  checkStatus?: CheckStatus;
  fields?: PassportFields;
  scan?: boolean;
  traveller?: Partial<Doc<"travellers">>;
}

export const addGuests = (f: Harness, guests: Record<string, Guest>) =>
  f.t.run(async (ctx) => {
    const added = Object.entries(guests).map(async ([fullName, guest], index) => {
      const [surname, ...given] = fullName.split(" ");
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        contactNo: "9000000001",
        // The sheet follows the order guests were added in.
        createdAt: NOW + index,
        createdBy: `${ISSUER}|ops`,
        foodPreference: "Veg",
        fullName,
        givenName: given.join(" "),
        guestType: "Client",
        jobCardId: f.jobCardId,
        paymentType: "Company Paid",
        roomType: "Twin",
        surname,
        ticketStatus: "Pending Issue",
        updatedAt: NOW,
        visaRequired: false,
        visaStatus: "Not Required",
        ...guest.traveller,
      });
      if (guest.fields || guest.scan) {
        await ctx.db.insert("passportDetails", {
          checkReason: guest.checkReason,
          checkStatus: guest.checkStatus,
          createdAt: NOW,
          createdBy: `${ISSUER}|ops`,
          encryptedPayload: guest.fields ? encryptPassportFields(guest.fields) : "",
          expiryDate: guest.fields?.expiryDate,
          lastFour: guest.fields?.number?.slice(-4),
          passportNumberHash: guest.fields?.number ? hash(guest.fields.number) : undefined,
          storageId: guest.scan ? await ctx.storage.store(new Blob([fullName])) : undefined,
          travellerId,
          updatedAt: NOW,
        });
      }
      return [fullName, travellerId] as const;
    });
    return Object.fromEntries(await Promise.all(added));
  });

export const setCheck = (f: Harness, travellerId: Id<"travellers">, checkStatus: CheckStatus) =>
  f.t.run(async (ctx) => {
    const record = await ctx.db
      .query("passportDetails")
      .withIndex("by_travellerId", (q) => q.eq("travellerId", travellerId))
      .unique();
    if (record) {
      await ctx.db.patch("passportDetails", record._id, { checkStatus });
    }
  });

let commandNumber = 0;
export function newCommandId() {
  commandNumber += 1;
  return `00000000-0000-4000-8000-${String(commandNumber).padStart(12, "0")}`;
}

export async function sheetOf(f: Harness, operationId: Id<"passengerExportOperations">) {
  const { bytes, operation } = await f.t.run(async (ctx) => {
    const stored = await ctx.db.get("passengerExportOperations", operationId);
    const blob = stored?.storageId ? await ctx.storage.get(stored.storageId) : null;
    return { bytes: await blob?.arrayBuffer(), operation: stored };
  });
  if (!bytes) {
    throw new Error(`The export did not finish: ${operation?.status} ${operation?.errorCode}`);
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  const [sheet] = workbook.worksheets;
  const rows = Array.from({ length: sheet.rowCount }, (_, index) =>
    Array.from({ length: sheet.columnCount }, (__, column) =>
      String(sheet.getRow(index + 1).getCell(column + 1).value ?? "")
    )
  );
  const [headers, ...body] = rows;
  return {
    /** As a browser reads the file when staff import it. */
    asWorkbook: { SheetNames: [sheet.name], Sheets: { [sheet.name]: rows } },
    headers,
    operation,
    rows: body.map((cells) =>
      Object.fromEntries(headers.map((header, index) => [header, cells[index]]))
    ),
  };
}

export const startExport = (
  f: Harness,
  exportKind: PassengerExportKind,
  verifiedPassportsOnly?: boolean
): Promise<{ operationId: Id<"passengerExportOperations"> }> =>
  f.ops.action(api.crm.importActions.startPassengerExport, {
    commandId: newCommandId(),
    exportKind,
    jobCardId: f.jobCardId,
    verifiedPassportsOnly,
  });

/**
 * Runs the worker the public action scheduled, against the harness's own functions and storage.
 * Convex storage takes the whole file before the worker deletes it, so the bytes are read here.
 */
export async function runWorker(f: Harness, afterFirstPage?: () => Promise<void>) {
  const scheduled = await f.t.run((run) =>
    run.db.system.query("_scheduled_functions").order("desc").collect()
  );
  const worker = scheduled.find((job) => job.name.endsWith("continuePassengerExport"));
  let mutations = 0;
  // SAFETY: convex-test runs a mutation by the same reference and arguments an action passes.
  const sendMutation = fromAny<ActionCtx["runMutation"], unknown>(f.t.mutation);
  // SAFETY: the worker's references and arguments go to the real functions as they are.
  const ctx: ActionCtx = fromAny<ActionCtx, unknown>({
    runMutation: async (reference: ExportMutation, args: ExportMutation["_args"]) => {
      const result = await sendMutation(reference, args);
      mutations += 1;
      if (mutations === 1) {
        await afterFirstPage?.();
      }
      return result;
    },
    runQuery: f.t.query,
    scheduler: {
      runAfter: (
        _delay: number,
        _reference: typeof continuePassengerExportRef,
        args: PassengerExportWorkerArgs
      ) => continuePassengerExportAction(ctx, args),
    },
    storage: {
      getUrl: (id: Id<"_storage">) => f.t.run((run) => run.storage.getUrl(id)),
      store: async (blob: Blob) => {
        const bytes = await blob.arrayBuffer();
        return await f.t.run((run) => run.storage.store(new Blob([bytes])));
      },
    },
  });
  // SAFETY: the public action scheduled this job with the worker's own arguments.
  await continuePassengerExportAction(
    ctx,
    fromAny<PassengerExportWorkerArgs, unknown>(worker?.args[0])
  );
}

export async function exportSheet(
  f: Harness,
  exportKind: PassengerExportKind,
  { verifiedPassportsOnly }: { verifiedPassportsOnly?: boolean } = {}
) {
  const { operationId } = await startExport(f, exportKind, verifiedPassportsOnly);
  await runWorker(f);
  return await sheetOf(f, operationId);
}
