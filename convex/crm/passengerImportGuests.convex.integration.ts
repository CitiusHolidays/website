import { convexTest } from "convex-test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { encryptPassportFields, hash } from "../lib/encryption";
import schema from "../schema";
import { modules } from "../test.setup";

// Synthetic data only: made-up names and document numbers; no real passport.
const ISSUER = "https://import-guests.test";
const NOW = Date.parse("2026-12-26T06:00:00Z");
const KNOWN_NUMBER = "Z1234567";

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

interface Guest {
  fullName: string;
  givenName?: string;
  number?: string;
  surname?: string;
}

/** A Job Card holding these guests; one with a number has a verified passport with a scan. */
async function setup(...guests: Guest[]) {
  const t = convexTest({ modules, schema });
  const { ids, jobCardId } = await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|ops`,
      createdAt: NOW,
      email: "ops@import-guests.test",
      emailNormalized: "ops@import-guests.test",
      name: "Synthetic ops",
      roles: ["Operations Head"],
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
    const guest = async ({ fullName, givenName, number, surname }: Guest, jobCard = onJob) => {
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "synthetic-ops",
        foodPreference: "Veg",
        fullName,
        givenName,
        guestType: "Employee",
        hasPassportScan: Boolean(number),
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
      if (number) {
        await ctx.db.insert("passportDetails", {
          checkedAt: NOW,
          checkedBy: staffId,
          checkRevision: NOW,
          checkStatus: "verified",
          createdAt: NOW,
          createdBy: "synthetic-ops",
          encryptedPayload: encryptPassportFields({ number, sex: "F" }),
          lastFour: number.slice(-4),
          passportNumberHash: hash(number),
          status: "Received",
          storageId: await ctx.storage.store(new Blob(["synthetic scan"])),
          travellerId,
          updatedAt: NOW,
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

type Harness = Awaited<ReturnType<typeof setup>>;

/** One row as the passport sheet's parser sends it: surname first, no number unless given. */
function sheetRow(surname: string, givenName: string, number = "") {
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

type SheetRow = ReturnType<typeof sheetRow>;

async function commitOne(f: Harness, row: SheetRow) {
  const { created, updated } = await f.ops.action(api.crm.importActions.commitPassengerImport, {
    jobCardId: f.jobCardId,
    rows: [row],
  });
  return { created, updated };
}

/** What the preview says the row will do, and what the import then did. */
async function importOne(f: Harness, row: SheetRow) {
  const preview = await f.ops.action(api.crm.importActions.previewPassengerImport, {
    jobCardId: f.jobCardId,
    rows: [row],
  });
  return { action: preview.rows[0]?.action, ...(await commitOne(f, row)) };
}

const CREATED = { action: "create", created: 1, updated: 0 };
const UPDATED = { action: "update", created: 0, updated: 1 };

const travellersOf = (f: Harness) =>
  f.t.run((ctx) =>
    ctx.db
      .query("travellers")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", f.jobCardId))
      .collect()
  );
const passportsOf = (f: Harness) => f.t.run((ctx) => ctx.db.query("passportDetails").collect());

describe("a row with no passport number", () => {
  test.each<[string, Guest, SheetRow]>([
    ["only a full name", { fullName: "PAT PENDING" }, sheetRow("PENDING", "PAT")],
    [
      "both names",
      { fullName: "Pat Pending", givenName: "Pat", surname: "Pending" },
      sheetRow("PENDING", "PAT"),
    ],
    [
      "both names, the other way round",
      { fullName: "PENDING PAT", givenName: "PENDING", surname: "PAT" },
      sheetRow("PENDING", "P A T"),
    ],
    [
      "names that agree where the full name does not",
      { fullName: "Pat P.", givenName: "Pat Jo", surname: "Pending" },
      sheetRow(" pending", "PAT  JO"),
    ],
  ])("updates the one guest stored with %s", async (_name, guest, row) => {
    const f = await setup(guest, { fullName: "Rohit Verma" });
    expect(await importOne(f, row)).toEqual(UPDATED);
    expect((await travellersOf(f)).map(({ _id }) => _id).sort()).toEqual([...f.ids].sort());
    expect(await importOne(f, row)).toEqual(UPDATED);
  });

  test("adds a guest when two fit, or when a name differs", async () => {
    const two = await setup({ fullName: "PAT PENDING" }, { fullName: "Pat  Pending" });
    expect(await importOne(two, sheetRow("PENDING", "PAT"))).toEqual(CREATED);
    const other = await setup({ fullName: "Pat P.", givenName: "PAT JO", surname: "PENDING" });
    expect(await importOne(other, sheetRow("PENDING", "PAT"))).toEqual(CREATED);
    const single = await setup({ fullName: "PAT PENDING" });
    expect(await importOne(single, sheetRow("PATPENDING", ""))).toEqual(CREATED);
  });

  test("keeps the stored passport and check, and marks nobody Received", async () => {
    const f = await setup(
      { fullName: "ASHA VERMA", givenName: "ASHA", number: KNOWN_NUMBER, surname: "VERMA" },
      { fullName: "PAT PENDING", givenName: "PAT", surname: "PENDING" }
    );
    const before = await passportsOf(f);
    expect(await importOne(f, sheetRow("VERMA", "ASHA"))).toEqual(UPDATED);
    expect(await importOne(f, sheetRow("PENDING", "PAT"))).toEqual(UPDATED);
    expect(await passportsOf(f)).toEqual(before);
    const [asha, pat] = await Promise.all(
      f.ids.map((id) => f.t.run((ctx) => ctx.db.get("travellers", id)))
    );
    expect(asha).toMatchObject({ hasPassportScan: true, passportCheckStatus: "verified" });
    expect(pat?.passportStatus).toBe("Pending");
  });
});

test("a row with another number than the guest's adds a guest", async () => {
  const f = await setup({
    fullName: "ASHA VERMA",
    givenName: "ASHA",
    number: KNOWN_NUMBER,
    surname: "VERMA",
  });
  expect(await importOne(f, sheetRow("VERMA", "ASHA", "Y7654321"))).toEqual(CREATED);
});
