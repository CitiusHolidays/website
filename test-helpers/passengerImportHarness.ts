import { convexTest } from "convex-test";
import { afterAll, beforeAll } from "vitest";
import { api } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { everyValueOf } from "../convex/crm/importSavedValues";
import type { PassportFields } from "../convex/crm/lib/passportFields";
import { encryptPassportFields, keyedHash as hash } from "../convex/lib/encryption";
import schema from "../convex/schema";
import { modules } from "../convex/test.setup";

// Synthetic data only: made-up names and document numbers; no real passport.
const ISSUER = "https://import-guests.test";
const NOW = Date.parse("2026-12-26T06:00:00Z");
export const KNOWN_NUMBER = "Z1234567";

/** Gives the test file an encryption key, and takes it back after its last test. */
export function installImportEncryptionKey() {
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
}

export type SheetRow = ReturnType<typeof sheetRow> & { contactNo?: string };

export interface Guest {
  /** What is stored beside the details of a guest with a number; verified unless said otherwise. */
  check?: Partial<Doc<"passportDetails">>;
  /** The stored details other than the number. */
  details?: PassportFields;
  fullName: string;
  givenName?: string;
  /** The key of the sheet row that added the guest. */
  importKey?: string;
  number?: string;
  surname?: string;
}

/**
 * A Job Card holding these guests, as an upload saved them and nobody touched them since; one with a
 * number has a verified passport with a scan.
 */
export async function setup(...guests: Guest[]) {
  const t = convexTest({ modules, schema });
  const { ids, jobCardId } = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|ops`,
      createdAt: NOW,
      email: "ops@import-guests.test",
      emailNormalized: "ops@import-guests.test",
      name: "Synthetic ops",
      roles: ["Operations Head", "Head of Ticketing"],
      updatedAt: NOW,
    });
    const job = (jobCode: string) =>
      ctx.db.insert("jobCards", {
        clientName: `Synthetic ${jobCode}`,
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: `${ISSUER}|ops`,
        jobCode,
        status: "Open",
        updatedAt: NOW,
      });
    const [onJob, elsewhere] = await Promise.all([job("JC-IMPORT-A"), job("JC-IMPORT-B")]);
    const guest = async (
      { check, details, fullName, givenName, importKey, number, surname }: Guest,
      jobCard = onJob
    ) => {
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "synthetic-ops",
        foodPreference: "Veg",
        fullName,
        givenName,
        guestType: "Employee",
        hasPassportScan: Boolean(number),
        importKey,
        jobCardId: jobCard,
        passportCheckStatus: number ? "verified" : undefined,
        passportStatus: number ? "Received" : "Pending",
        paymentType: "Company Paid",
        roomType: "Twin",
        surname,
        ticketStatus: "Pending Issue",
        updatedAt: NOW,
        visaRequired: false,
        visaStatus: "Not Required",
      });
      const saved = await ctx.db.get("travellers", travellerId);
      if (saved) {
        await ctx.db.patch("travellers", travellerId, {
          importedValues: await everyValueOf(saved),
        });
      }
      if (number) {
        await ctx.db.insert("passportDetails", {
          checkedAt: NOW,
          checkedBy: staffId,
          checkRevision: NOW,
          checkStatus: "verified",
          createdAt: NOW,
          createdBy: "synthetic-ops",
          encryptedPayload: encryptPassportFields({ number, sex: "F", ...details }),
          expiryDate: details?.expiryDate,
          importedAt: NOW,
          lastFour: number.slice(-4),
          passportNumberHash: hash(number),
          status: "Received",
          storageId: await ctx.storage.store(new Blob(["synthetic scan"])),
          travellerId,
          updatedAt: NOW,
          ...check,
        });
      }
      return travellerId;
    };
    // The same names on another Job Card never count.
    const [stored] = await Promise.all([
      Promise.all(guests.map((entry) => guest(entry))),
      Promise.all(
        guests.map(({ fullName, givenName, surname }) =>
          guest({ fullName, givenName, surname }, elsewhere)
        )
      ),
    ]);
    return { ids: stored, jobCardId: onJob };
  });
  const ops = t.withIdentity({
    email: "ops@import-guests.test",
    issuer: ISSUER,
    subject: "ops",
    tokenIdentifier: `${ISSUER}|ops`,
  });
  return { ids, jobCardId, ops, t };
}

export type Harness = Awaited<ReturnType<typeof setup>>;

/** One row as the passport sheet's parser sends it: surname first, no number unless given. */
export function sheetRow(surname: string, givenName: string, number = "") {
  const fullName = [surname, givenName].filter(Boolean).join(" ");
  return {
    foodPreference: "Veg" as const,
    fullName,
    givenName,
    guestType: "Client" as const,
    id: `Passport:${fullName}`,
    importKey: number ? `passport:${number}` : `${fullName.toLowerCase()}||`,
    importKind: "passport" as const,
    passport: { dateOfBirth: "", expiryDate: "", issueDate: "", nationality: "", number },
    passportStatus: number ? "Received" : "Pending",
    paymentType: "Company Paid" as const,
    roomType: "Twin" as const,
    sourceRowNumber: 2,
    sourceSheet: "Passport",
    surname,
    visaRequired: false,
  };
}

export const commitRows = (f: Harness, rows: SheetRow[]) =>
  f.ops.action(api.crm.importActions.commitPassengerImport, { jobCardId: f.jobCardId, rows });

export const previewRows = async (f: Harness, rows: SheetRow[]) =>
  (
    await f.ops.action(api.crm.importActions.previewPassengerImport, {
      jobCardId: f.jobCardId,
      rows,
    })
  ).rows;

/** The preview reads the Job Card before the import changes it. */
export const previewThenImport = (f: Harness, row: SheetRow) =>
  previewRows(f, [row]).then(async ([previewed]) => ({
    previewed,
    ...(await commitRows(f, [row])),
  }));

/** What the preview says the row will do, and what the import then did. */
export async function importOne(f: Harness, row: SheetRow) {
  const { created, previewed, updated } = await previewThenImport(f, row);
  return { action: previewed?.action, created, updated };
}

export const CREATED = { action: "create", created: 1, updated: 0 };
export const UPDATED = { action: "update", created: 0, updated: 1 };

export const travellersOf = (f: Harness) =>
  f.t.run((ctx) =>
    ctx.db
      .query("travellers")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", f.jobCardId))
      .collect()
  );
export const passportsOf = (f: Harness) =>
  f.t.run((ctx) => ctx.db.query("passportDetails").collect());

/** A rebuild that stopped half way lets imports in again after two minutes. This is after them. */
export const afterStoppedRebuild = (f: Harness) =>
  f.t.run(async (ctx) => {
    const marks = await ctx.db.query("travellerImportMarks").collect();
    await Promise.all(
      marks.map(({ _id }) => ctx.db.patch("travellerImportMarks", _id, { until: 0 }))
    );
  });
