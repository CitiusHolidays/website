import { fromAny } from "@total-typescript/shoehorn";
import { convexTest } from "convex-test";
import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import type { PassengerExportKind } from "../../src/lib/portal/passengerExportContract";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { encryptPassportFields } from "../lib/encryption";
import schema from "../schema";
import { modules } from "../test.setup";
import type { PassportFields } from "./lib/passportFields";
import {
  continuePassengerExportAction,
  type PassengerExportWorkerArgs,
} from "./passengerExportWorker";

// Synthetic data only: made-up names and the ICAO specimen's document number and issuing state.
const ISSUER = "https://export-sheets.test";
const NOW = Date.UTC(2026, 11, 26, 6);
const SPECIMEN: PassportFields = {
  dateOfBirth: "1974-08-12",
  expiryDate: "2032-04-15",
  issueDate: "2022-04-16",
  nationality: "UTOPIA",
  number: "L898902C3",
  placeOfBirth: "ZENITH",
  placeOfIssue: "ZENITH CITY",
  sex: "F",
};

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

type CheckStatus = Doc<"passportDetails">["checkStatus"];

async function setup() {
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
    return await ctx.db.insert("jobCards", {
      clientName: "Synthetic group",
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
  const ops = t.withIdentity({
    email: "ops@export-sheets.test",
    issuer: ISSUER,
    subject: "ops",
    tokenIdentifier: `${ISSUER}|ops`,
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
  return { jobCardId, ops, t };
}

type Harness = Awaited<ReturnType<typeof setup>>;

interface Guest {
  checkReason?: Doc<"passportDetails">["checkReason"];
  checkStatus?: CheckStatus;
  fields?: PassportFields;
  scan?: boolean;
  traveller?: Partial<Doc<"travellers">>;
}

const addGuests = (f: Harness, guests: Record<string, Guest>) =>
  f.t.run(async (ctx) => {
    const ids: Record<string, Id<"travellers">> = {};
    for (const [fullName, guest] of Object.entries(guests)) {
      const [surname, ...given] = fullName.split(" ");
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        contactNo: "9000000001",
        // The sheet follows the order guests were added in.
        createdAt: NOW + Object.keys(ids).length,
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
      ids[fullName] = travellerId;
      if (guest.fields || guest.scan) {
        await ctx.db.insert("passportDetails", {
          checkReason: guest.checkReason,
          checkStatus: guest.checkStatus,
          createdAt: NOW,
          createdBy: `${ISSUER}|ops`,
          encryptedPayload: guest.fields ? encryptPassportFields(guest.fields) : "",
          storageId: guest.scan ? await ctx.storage.store(new Blob([fullName])) : undefined,
          travellerId,
          updatedAt: NOW,
        });
      }
    }
    return ids;
  });

const setCheck = (f: Harness, travellerId: Id<"travellers">, checkStatus: CheckStatus) =>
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
function newCommandId() {
  commandNumber += 1;
  return `00000000-0000-4000-8000-${String(commandNumber).padStart(12, "0")}`;
}

async function sheetOf(f: Harness, operationId: Id<"passengerExportOperations">) {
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
    headers,
    operation,
    rows: body.map((cells) =>
      Object.fromEntries(headers.map((header, index) => [header, cells[index]]))
    ),
  };
}

const startExport = (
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
async function runWorker(f: Harness, afterFirstPage?: () => Promise<void>) {
  const scheduled = await f.t.run((run) =>
    run.db.system.query("_scheduled_functions").order("desc").collect()
  );
  const worker = scheduled.find((job) => job.name.endsWith("continuePassengerExport"));
  let mutations = 0;
  // SAFETY: the worker's references and arguments go to the real functions as they are.
  const ctx: ActionCtx = fromAny<ActionCtx, unknown>({
    runMutation: async (...args: unknown[]) => {
      const result = await fromAny<(...sent: unknown[]) => Promise<unknown>, unknown>(f.t.mutation)(
        ...args
      );
      mutations += 1;
      if (mutations === 1) {
        await afterFirstPage?.();
      }
      return result;
    },
    runQuery: f.t.query,
    scheduler: {
      runAfter: (_delay: number, _reference: unknown, args: PassengerExportWorkerArgs) =>
        continuePassengerExportAction(ctx, args),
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

async function exportSheet(
  f: Harness,
  exportKind: PassengerExportKind,
  { verifiedPassportsOnly }: { verifiedPassportsOnly?: boolean } = {}
) {
  const { operationId } = await startExport(f, exportKind, verifiedPassportsOnly);
  await runWorker(f);
  return await sheetOf(f, operationId);
}

const PASSPORT_HEADERS = {
  passenger: ["Passport no ", "Date of Birth", "Passport Issus date", "Passport Exp"],
  passport: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "PP Valid for Travel Yes /No",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
  rooming: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
  traveller: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
  visa: [
    "Passport Number",
    "Passport Issue date",
    "Passport expiry date",
    "PP Valid for Travel Yes /No",
    "Date of Birth As per passport",
    "Place of Issue",
  ],
} satisfies Partial<Record<PassengerExportKind, string[]>>;
// SAFETY: `PASSPORT_HEADERS` is a literal object, so Object.keys lists exactly its kinds.
const PASSPORT_KINDS = Object.keys(PASSPORT_HEADERS) as (keyof typeof PASSPORT_HEADERS)[];

describe("verified passports only", () => {
  const GUESTS: Record<string, Guest> = {
    "ERIKSSON ANNA MARIA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
    "PENDING PAT": { fields: { ...SPECIMEN, number: "L898902C4" }, scan: true },
    "WRONG WILL": {
      checkReason: "scan_unclear",
      checkStatus: "correction_required",
      fields: { ...SPECIMEN, number: "L898902C5" },
      scan: true,
    },
  };

  for (const exportKind of PASSPORT_KINDS) {
    test(`the ${exportKind} sheet keeps every guest and blanks the unverified passports`, async () => {
      const f = await setup();
      await addGuests(f, GUESTS);
      const filled = (row: Record<string, string>) =>
        PASSPORT_HEADERS[exportKind].map((header) => row[header] !== "");

      const verified = await exportSheet(f, exportKind);
      expect(verified.rows.map((row) => row.SURNAME)).toEqual(["ERIKSSON", "PENDING", "WRONG"]);
      expect(filled(verified.rows[0])).not.toContain(false);
      expect(filled(verified.rows[1])).not.toContain(true);
      expect(filled(verified.rows[2])).not.toContain(true);
      expect(verified.operation).toMatchObject({ rowsProcessed: 3, verifiedPassportsOnly: true });

      const all = await exportSheet(f, exportKind, { verifiedPassportsOnly: false });
      expect(all.operation).toMatchObject({ rowsProcessed: 3, verifiedPassportsOnly: false });
      expect(all.headers).toEqual(verified.headers);
      for (const row of all.rows) {
        expect(filled(row)).not.toContain(false);
      }
    });
  }

  test("the place of issue is printed where the details hold it, and left blank otherwise", async () => {
    const f = await setup();
    await addGuests(f, {
      "ERIKSSON ANNA MARIA": { checkStatus: "verified", fields: SPECIMEN },
      "IMPORTED IDA": { fields: { ...SPECIMEN, placeOfIssue: undefined } },
    });
    const sheet = await exportSheet(f, "passport", { verifiedPassportsOnly: false });
    expect(sheet.rows.map((row) => row["Place of Issue"])).toEqual(["ZENITH CITY", ""]);
  });

  test("an export stored before the choice existed still carries every guest's details", async () => {
    const f = await setup();
    await addGuests(f, GUESTS);
    const { operationId } = await startExport(f, "passport");
    await f.t.run((ctx) =>
      ctx.db.patch("passengerExportOperations", operationId, { verifiedPassportsOnly: undefined })
    );
    await runWorker(f);
    const sheet = await sheetOf(f, operationId);
    expect(sheet.rows.map((row) => row["Passport Number"])).toEqual([
      "L898902C3",
      "L898902C4",
      "L898902C5",
    ]);
    const [listed] = await f.ops.query(api.crm.imports.listMyPassengerExportOperations, {
      referenceNow: Date.now(),
    });
    expect(listed.verifiedPassportsOnly).toBe(false);
  });

  test("a check that changes mid-export is decided when that guest's details are read", async () => {
    const f = await setup();
    const guests: Record<string, Guest> = {};
    for (let index = 0; index < 101; index += 1) {
      guests[`GUEST${String(index).padStart(3, "0")} SYNTHETIC`] = {
        checkStatus: index === 0 ? undefined : "verified",
        fields: { ...SPECIMEN, number: `L8989${String(index).padStart(3, "0")}` },
      };
    }
    const ids = await addGuests(f, guests);
    const { operationId } = await startExport(f, "passport");
    // The first page is stored; the last guest is still to be read.
    await runWorker(f, async () => {
      await setCheck(f, ids["GUEST000 SYNTHETIC"], "verified");
      await setCheck(f, ids["GUEST100 SYNTHETIC"], undefined);
    });
    const { rows } = await sheetOf(f, operationId);
    expect(rows).toHaveLength(101);
    expect(rows.filter((row) => row["Passport Number"] === "").map((row) => row.SURNAME)).toEqual([
      "GUEST000",
      "GUEST100",
    ]);
  });
});

describe("the insurance sheet", () => {
  test("carries the trip's dates from one record, and no unverified passport", async () => {
    const f = await setup();
    const batch = (
      batchCode: string,
      dates: { travelEndDate?: string; travelStartDate?: string }
    ) =>
      f.t.run((ctx) =>
        ctx.db.insert("travelBatches", {
          batchCode,
          batchReference: `JC-SHEETS / ${batchCode}`,
          confirmedPax: 2,
          createdAt: NOW,
          createdBy: `${ISSUER}|ops`,
          jobCardId: f.jobCardId,
          status: "Open",
          updatedAt: NOW,
          ...dates,
        })
      );
    await addGuests(f, {
      "ERIKSSON ANNA MARIA": {
        checkStatus: "verified",
        fields: SPECIMEN,
        traveller: {
          travelBatchId: await batch("B01", {
            travelEndDate: "2027-05-18",
            travelStartDate: "2027-05-10",
          }),
        },
      },
      "OPEN OLGA": {
        checkStatus: "verified",
        fields: { ...SPECIMEN, number: "L898902C4" },
        traveller: { travelBatchId: await batch("B02", { travelStartDate: "2027-05-10" }) },
      },
      "PENDING PAT": {
        fields: { ...SPECIMEN, number: "L898902C5", sex: "M" },
        traveller: { gender: "Male", travelDate: "2026-12-28" },
      },
    });
    const sheet = await exportSheet(f, "insurance");
    expect(sheet.operation).toMatchObject({
      fileName: "JC-SHEETS-insurance.xlsx",
      rowsProcessed: 3,
      verifiedPassportsOnly: true,
    });
    const cells = sheet.rows.map((row) => sheet.headers.slice(1).map((header) => row[header]));
    expect(cells).toEqual([
      [
        "ERIKSSON",
        "ANNA MARIA",
        "FEMALE",
        "12-Aug-1974",
        "UTOPIA",
        "L898902C3",
        "15-Apr-2032",
        "9000000001",
        "10-May-2027",
        "18-May-2027",
        "JC-SHEETS / B01",
      ],
      [
        "OPEN",
        "OLGA",
        "FEMALE",
        "12-Aug-1974",
        "UTOPIA",
        "L898902C4",
        "15-Apr-2032",
        "9000000001",
        "10-May-2027",
        // The Job Card ends before this batch starts, so its end date is not this guest's.
        "",
        "JC-SHEETS / B02",
      ],
      ["PENDING", "PAT", "MALE", "", "", "", "", "9000000001", "01-Mar-2027", "08-Mar-2027", ""],
    ]);
    const all = await exportSheet(f, "insurance", { verifiedPassportsOnly: false });
    expect(all.rows[2]).toMatchObject({ Nationality: "UTOPIA", "Passport Number": "L898902C5" });
  });
});

describe("the exceptions sheet", () => {
  test("lists only the guests who need work, and never a passport number or birth date", async () => {
    const f = await setup();
    await addGuests(f, {
      "NOTHING NED": {},
      "READY RITA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
      "SCANNED SIA": { scan: true },
      "SHARED SAM": {
        checkStatus: "verified",
        fields: { ...SPECIMEN, number: "K1234567" },
        scan: true,
      },
      // The same number as it might be typed by hand.
      "SHARED SUE": {
        checkReason: "name_mismatch",
        checkStatus: "correction_required",
        fields: { ...SPECIMEN, number: "k123 4567" },
        scan: true,
      },
    });
    const sheet = await exportSheet(f, "exceptions");
    expect(
      sheet.rows.map((row) => [
        row["Sl.no."],
        row.SURNAME,
        row["Passport Check"],
        row["What Needs Doing"],
      ])
    ).toEqual([
      ["1", "NOTHING", "No passport", "No passport scan; No passport details"],
      ["2", "SCANNED", "Not checked", "No passport details; Details not checked"],
      ["3", "SHARED", "Verified", "Same passport number as SHARED SUE"],
      [
        "4",
        "SHARED",
        "Correction required",
        "Correction required: the name does not match the passport; Same passport number as SHARED SAM",
      ],
    ]);
    // Four of the five guests are listed; there is no passport choice to store.
    expect(sheet.operation).toMatchObject({
      fileName: "JC-SHEETS-passport-exceptions.xlsx",
      rowsProcessed: 4,
      status: "completed",
    });
    expect(sheet.operation?.verifiedPassportsOnly).toBeUndefined();

    // Nor do the chunks the worker stores on the way.
    const chunks = await f.t.run(async (ctx) => {
      const stored = await ctx.db.query("passengerExportSourceChunks").collect();
      const blobs = await Promise.all(stored.map((chunk) => ctx.storage.get(chunk.storageId)));
      return await Promise.all(blobs.map((blob) => blob?.text()));
    });
    expect(chunks.join("")).toContain("READY RITA");
    for (const text of [JSON.stringify(sheet.rows), chunks.join("")]) {
      for (const secret of ["L898902C3", "K1234567", "k123 4567", "1974", "12-Aug", "ZENITH"]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  test("says so when nobody needs work", async () => {
    const f = await setup();
    await addGuests(f, {
      "READY RITA": { checkStatus: "verified", fields: SPECIMEN, scan: true },
    });
    const sheet = await exportSheet(f, "exceptions");
    expect(sheet.operation?.rowsProcessed).toBe(0);
    expect(sheet.rows.map((row) => row["Sl.no."])).toEqual([
      "No guest on this Job Card needs passport work.",
    ]);
  });
});
