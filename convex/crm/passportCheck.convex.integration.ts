import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeGoogleDrive } from "../../test-helpers/fakeGoogleDrive";
import { api, internal } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import { decryptPassportDetails } from "../lib/encryption";
import schema from "../schema";
import { modules } from "../test.setup";
import { knownPassportFields } from "./lib/passportFields";
import { mrzCheckDigit } from "./lib/passportNameExtraction";
import { MAX_APPLY_ITEMS } from "./passportNameScans";
import { PASSPORT_NAME_SCAN_RETENTION_MS } from "./passportNameScanValidators";

// Synthetic data only: made-up names, document numbers and dates; no real passport.
const ISSUER = "https://passport-check.test";
const FOLDER = "folderCHECKCHECKCHEC";
const NOW = Date.UTC(2026, 11, 26, 6);

interface Printed {
  birth: string;
  expiry: string;
  givenNames: string;
  issue: string;
  number: string;
  placeOfBirth: string;
  placeOfIssue: string;
  sex: string;
  surname: string;
}

const ASHA: Printed = {
  birth: "1990-01-01",
  expiry: "2033-01-01",
  givenNames: "ASHA KIRAN",
  issue: "2023-01-02",
  number: "Z1234567",
  placeOfBirth: "UTOPIA NAGAR",
  placeOfIssue: "SPECIMEN PUR",
  sex: "F",
  surname: "VERMA",
};
const ROHIT: Printed = { ...ASHA, givenNames: "ROHIT", number: "Y7654321", sex: "M" };

const ASHA_FIELDS = {
  dateOfBirth: ASHA.birth,
  expiryDate: ASHA.expiry,
  issueDate: ASHA.issue,
  nationality: "IND",
  number: ASHA.number,
  placeOfBirth: ASHA.placeOfBirth,
  placeOfIssue: ASHA.placeOfIssue,
  sex: ASHA.sex,
};
/** Every form in which the made-up passports' fields could leak. */
const PLAINTEXT = [
  ASHA.number,
  ROHIT.number,
  ASHA.birth,
  "900101",
  "01/01/1990",
  ASHA.issue,
  "02/01/2023",
  "330101",
  ASHA.expiry,
  "01/01/2033",
  ASHA.placeOfBirth,
  ASHA.placeOfIssue,
];

const pad = (value: string, length: number) => (value + "<".repeat(length)).slice(0, length);
const printedDate = (iso: string) => iso.split("-").reverse().join("/");
const mrzDate = (iso: string) => iso.slice(2).replaceAll("-", "");

/** The OCR text of one made-up Indian data page. */
function dataPage(p: Printed) {
  const withDigit = (text: string) => `${text}${mrzCheckDigit(text)}`;
  const number = withDigit(pad(p.number, 9));
  const birth = withDigit(mrzDate(p.birth));
  const expiry = withDigit(mrzDate(p.expiry));
  const optional = withDigit(pad("", 14));
  const composite = mrzCheckDigit(`${number}${birth}${expiry}${optional}`);
  return [
    "REPUBLIC OF INDIA",
    "Passport No.",
    p.number,
    "Surname",
    p.surname,
    "Given Name(s)",
    p.givenNames,
    "Nationality",
    "INDIAN",
    "Sex",
    p.sex,
    "Date of Birth",
    printedDate(p.birth),
    "Place of Birth",
    p.placeOfBirth,
    "Place of Issue",
    p.placeOfIssue,
    "Date of Issue",
    printedDate(p.issue),
    "Date of Expiry",
    printedDate(p.expiry),
    pad(`P<IND${p.surname}<<${p.givenNames.replaceAll(" ", "<")}`, 44),
    `${number}IND${birth}${p.sex}${expiry}${optional}${composite}`,
  ].join("\n");
}

const staff = {
  accounts: ["Accounts"],
  admin: ["Admin"],
  external: ["Operations Head"],
  operations: ["Operations"],
  "ops-head": ["Operations Head"],
  tm: ["Tour Manager"],
} as const;
type StaffKey = keyof typeof staff;
// SAFETY: `staff` is a literal object with only StaffKey keys, so Object.keys lists exactly those.
const STAFF_KEYS = Object.keys(staff) as StaffKey[];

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

let fake: ReturnType<typeof createFakeGoogleDrive>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "synthetic-client-id");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
  vi.stubEnv("SITE_URL", "https://crm.citius.test");
  fake = createFakeGoogleDrive();
  fake.addFolder(FOLDER);
  vi.stubGlobal("fetch", fake.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function seed() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    // SAFETY: the loop below assigns an id for every StaffKey before staffIds is read.
    const staffIds = {} as Record<StaffKey, Id<"staffUsers">>;
    for (const key of STAFF_KEYS) {
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${key}`,
        createdAt: now,
        legacyAuthUserId: key,
        status: "linked",
        updatedAt: now,
      });
      staffIds[key] = await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: key,
        createdAt: now,
        email: `${key}@passport-check.test`,
        emailNormalized: `${key}@passport-check.test`,
        name: `Synthetic ${key}`,
        roles: [...staff[key]],
        updatedAt: now,
      });
    }
    const profileId = await ctx.db.insert("externalTourManagerProfiles", {
      active: true,
      createdAt: now,
      createdBy: "synthetic",
      destinations: [],
      email: "external@passport-check.test",
      emailNormalized: "external@passport-check.test",
      experienceSummary: "",
      experienceYears: null,
      name: "Synthetic external",
      phone: "",
      phoneNormalized: "",
      reportedPastTours: null,
      reportedPastToursNote: "",
      reportedPastToursSource: "staff_recorded",
      staffId: staffIds.external,
      updatedAt: now,
      updatedBy: "synthetic",
    });
    await ctx.db.patch("staffUsers", staffIds.external, {
      externalTourManagerProfileId: profileId,
    });
    const job = (jobCode: string) =>
      ctx.db.insert("jobCards", {
        clientName: `Synthetic ${jobCode}`,
        confirmedPax: 2,
        createdAt: now,
        createdBy: "synthetic-sales",
        destination: "Utopia",
        jobCode,
        operationsOwnerId: staffIds.operations,
        queryType: "MICE",
        status: "Ready for Departure",
        travelEndDate: "2027-01-12",
        travelStartDate: "2027-01-10",
        updatedAt: now,
      });
    const traveller = (jobCardId: Id<"jobCards">, fullName: string) =>
      ctx.db.insert("travellers", {
        callingStatus: "Pending",
        createdAt: now,
        createdBy: "synthetic-ops",
        foodPreference: "Veg",
        fullName,
        guestType: "Employee",
        jobCardId,
        paymentType: "Company Paid",
        roomType: "Twin",
        ticketStatus: "Pending Issue",
        updatedAt: now,
        visaRequired: false,
        visaStatus: "Not Required",
      });
    const jobA = await job("JC-CHECK-A");
    const jobB = await job("JC-CHECK-B");
    return {
      asha: await traveller(jobA, "Asha Verma"),
      jobA,
      jobB,
      other: await traveller(jobB, "Other Person"),
      rohit: await traveller(jobA, "Rohit Verma"),
      staffIds,
    };
  });
  const as = (key: StaffKey) =>
    t.withIdentity({
      email: `${key}@passport-check.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { as, ids, t };
}

type Harness = Awaited<ReturnType<typeof seed>>;

function addPassport(id: string, printed: Printed) {
  fake.addFile(FOLDER, {
    id,
    mimeType: "image/jpeg",
    name: `${id}.jpg`,
    ocrText: dataPage(printed),
  });
}

async function connect(h: Harness) {
  const { authorizationUrl } = await h
    .as("admin")
    .action(api.crm.googleDriveConnectionActions.startConnection, {});
  await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
    code: "good-code",
    state: new URL(authorizationUrl).searchParams.get("state") ?? "",
  });
}

async function scan(h: Harness) {
  const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
    folder: FOLDER,
    jobCardId: h.ids.jobA,
  });
  await h.t.finishAllScheduledFunctions(vi.runAllTimers);
  const latest = await h
    .as("ops-head")
    .query(api.crm.passportNameScans.getLatestScan, { jobCardId: h.ids.jobA });
  if (!latest) {
    throw new Error("expected a scan");
  }
  const row = (fileId: string) => {
    const found = latest.results.find((result) => result.driveFileId === fileId);
    if (!found) {
      throw new Error(`no row for ${fileId}`);
    }
    return found;
  };
  return { row, runId };
}

/** A connected Job Card whose folder holds Asha's passport, scanned. */
async function scanned(printed: Printed = ASHA) {
  const h = await seed();
  await connect(h);
  addPassport("file-asha", printed);
  return { h, ...(await scan(h)) };
}

const rowsOf = async <Table extends TableNames>(h: Harness, table: Table): Promise<Doc<Table>[]> =>
  await h.t.run((ctx) => ctx.db.query(table).collect());

const storedFields = (ciphertext: string | undefined) =>
  ciphertext ? knownPassportFields({ ...decryptPassportDetails(ciphertext) }) : null;

describe("reading details into the scan", () => {
  test("a row holds the details as ciphertext beside the fields read and the warnings", async () => {
    const { h, row } = await scanned();
    expect(row("file-asha")).toMatchObject({
      detailsRead: [
        "number",
        "nationality",
        "dateOfBirth",
        "sex",
        "placeOfBirth",
        "placeOfIssue",
        "issueDate",
        "expiryDate",
      ],
      detailsWarnings: [],
      ocrStatus: "done",
    });
    expect(row("file-asha")).not.toHaveProperty("detailsCiphertext");
    const [stored] = await rowsOf(h, "passportNameScanResults");
    expect(storedFields(stored.detailsCiphertext)).toEqual(ASHA_FIELDS);
  });

  test("a page whose name alone can be read holds no ciphertext", async () => {
    const h = await seed();
    await connect(h);
    fake.addFile(FOLDER, {
      id: "file-asha",
      mimeType: "image/jpeg",
      name: "asha.jpg",
      ocrText: "Surname\nVERMA\nGiven Name(s)\nASHA",
    });
    const { row } = await scan(h);
    expect(row("file-asha")).toMatchObject({ detailsRead: [], detailsWarnings: [] });
    const [stored] = await rowsOf(h, "passportNameScanResults");
    expect(stored.detailsCiphertext).toBeUndefined();
  });

  test("a changed file replaces the details, their warnings and the review revision", async () => {
    const { h, row } = await scanned();
    const before = row("file-asha");
    // The printed number no longer matches the machine-readable one.
    const changed = { ...ASHA, birth: "1991-02-03" };
    fake.updateFile("file-asha", {
      ocrText: dataPage(changed).replace(`Passport No.\n${ASHA.number}`, "Passport No.\nZ1234568"),
    });
    const { row: rescanned } = await scan(h);
    const after = rescanned("file-asha");
    expect(after.reviewRevision).toBeGreaterThan(before.reviewRevision);
    expect(after.detailsWarnings).toEqual(["number_mismatch"]);
    const [stored] = await rowsOf(h, "passportNameScanResults");
    expect(storedFields(stored.detailsCiphertext)).toEqual({
      ...ASHA_FIELDS,
      dateOfBirth: changed.birth,
    });
  });

  test("a changed file whose name can no longer be read keeps nothing of the old reading", async () => {
    const { h } = await scanned();
    fake.updateFile("file-asha", { ocrText: "unreadable" });
    const { row } = await scan(h);
    expect(row("file-asha")).toMatchObject({ detailsRead: [], ocrStatus: "failed" });
    const [stored] = await rowsOf(h, "passportNameScanResults");
    expect(stored.detailsCiphertext).toBeUndefined();
  });

  test("the details go with the row 30 days after the scan", async () => {
    const { h } = await scanned();
    vi.setSystemTime(Date.now() + PASSPORT_NAME_SCAN_RETENTION_MS + 1000);
    await h.t.mutation(internal.crm.passportNameScanRetention.purgeExpired, {});
    expect(await rowsOf(h, "passportNameScanResults")).toEqual([]);
  });
});

/** Every row of every table, and every scheduled call with its arguments, as text. */
async function everythingStored(h: Harness) {
  // SAFETY: the schema's own keys are its table names.
  const tables = Object.keys(schema.tables) as TableNames[];
  return await h.t.run(async (ctx) =>
    JSON.stringify([
      await Promise.all(tables.map((table) => ctx.db.query(table).collect())),
      await ctx.db.system.query("_scheduled_functions").collect(),
    ])
  );
}

/** Applies the row of one scanned file to a traveller, under the names on the page. */
async function applyRow(
  h: Harness,
  latest: Awaited<ReturnType<typeof scan>>,
  fileId: string,
  travellerId: Id<"travellers">,
  who: StaffKey = "ops-head"
) {
  const row = latest.row(fileId);
  const { outcomes } = await h.as(who).mutation(api.crm.passportNameScans.applyNames, {
    items: [
      {
        givenNames: row.givenNames ?? "",
        reconfirm: true,
        resultId: row.id,
        reviewRevision: row.reviewRevision,
        surname: row.surname ?? "",
        travellerId,
      },
    ],
    runId: latest.runId,
  });
  return outcomes[0];
}

/** One traveller's stored passport details, opened, or null. */
async function passportOf(h: Harness, travellerId: Id<"travellers">) {
  const rows = await rowsOf(h, "passportDetails");
  const row = rows.find((candidate) => candidate.travellerId === travellerId);
  return row ? { fields: storedFields(row.encryptedPayload), row } : null;
}

const travellerOf = async (h: Harness, id: Id<"travellers">) =>
  await h.t.run((ctx) => ctx.db.get("travellers", id));

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Uploads a made-up scan by hand, with whatever details staff typed. */
async function upload(
  h: Harness,
  travellerId: Id<"travellers">,
  typed: { dateOfBirth?: string; expiryDate?: string; nationality?: string; number?: string } = {},
  content = "synthetic scan"
) {
  const tempStorageId = await h.t.run((ctx) =>
    ctx.storage.store(new Blob([content], { type: "image/png" }))
  );
  await h.as("ops-head").action(api.crm.passportActions.encryptAndStorePassport, {
    ...typed,
    fileName: "synthetic.png",
    mimeType: "image/png",
    tempStorageId,
    travellerId,
  });
}

describe("applying a row", () => {
  test("saves the details as the traveller's, unchecked, with the names", async () => {
    const latest = await scanned();
    const { h } = latest;
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
      details: "saved",
      outcome: "applied",
    });
    const passport = await passportOf(h, h.ids.asha);
    expect(passport?.fields).toEqual(ASHA_FIELDS);
    expect(passport?.row).toMatchObject({
      checkRevision: expect.any(Number),
      expiryDate: ASHA.expiry,
      lastFour: "4567",
      // The same hash the spreadsheet import makes, so either finds the other's duplicate.
      passportNumberHash: sha256(ASHA.number),
      status: "Received",
    });
    expect(passport?.row.checkStatus).toBeUndefined();
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({
      hasPassportScan: false,
      passportExpiryDate: ASHA.expiry,
      passportStatus: "Received",
      surname: "VERMA",
    });
  });

  test("keeps the scan's warnings with the details", async () => {
    const h = await seed();
    await connect(h);
    addPassport("file-asha", ASHA);
    fake.updateFile("file-asha", {
      ocrText: dataPage(ASHA).replace(`Passport No.\n${ASHA.number}`, ""),
    });
    await applyRow(h, { ...(await scan(h)) }, "file-asha", h.ids.asha);
    expect((await passportOf(h, h.ids.asha))?.row.checkWarnings).toEqual(["number_unconfirmed"]);
  });

  test("never touches passport details the traveller already has", async () => {
    const latest = await scanned();
    const { h } = latest;
    await upload(h, h.ids.asha, { number: "Y7654321" });
    const before = await passportOf(h, h.ids.asha);
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
      details: "kept_existing",
      outcome: "applied",
    });
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
  });

  test("never touches stored details that cannot be opened", async () => {
    const latest = await scanned();
    const { h } = latest;
    await h.t.run((ctx) =>
      ctx.db.insert("passportDetails", {
        createdAt: 1,
        createdBy: "synthetic",
        encryptedPayload: "not:a:payload",
        travellerId: h.ids.asha,
        updatedAt: 1,
      })
    );
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
      details: "kept_existing",
    });
    const [stored] = await rowsOf(h, "passportDetails");
    expect(stored).toMatchObject({ encryptedPayload: "not:a:payload", updatedAt: 1 });
  });

  test("fills in a scan uploaded without details, and keeps the file", async () => {
    const latest = await scanned();
    const { h } = latest;
    await upload(h, h.ids.asha);
    const before = await passportOf(h, h.ids.asha);
    expect(before?.fields).toEqual({});
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({ details: "saved" });
    const after = await passportOf(h, h.ids.asha);
    expect(after?.fields).toEqual(ASHA_FIELDS);
    expect(after?.row.storageId).toBe(before?.row.storageId);
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({ hasPassportScan: true });
  });

  test("a page with no readable detail applies the names alone", async () => {
    const h = await seed();
    await connect(h);
    fake.addFile(FOLDER, {
      id: "file-asha",
      mimeType: "image/jpeg",
      name: "asha.jpg",
      ocrText: "Surname\nVERMA\nGiven Name(s)\nASHA",
    });
    const latest = await scan(h);
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
      details: "none_read",
      outcome: "applied",
    });
    expect(await passportOf(h, h.ids.asha)).toBeNull();
  });

  test("a refused or repeated apply writes no details", async () => {
    const latest = await scanned();
    const { h } = latest;
    const refused = await applyRow(h, latest, "file-asha", h.ids.other);
    expect(refused).toMatchObject({ outcome: "refused" });
    expect(refused).not.toHaveProperty("details");
    expect(await rowsOf(h, "passportDetails")).toEqual([]);
    await applyRow(h, latest, "file-asha", h.ids.asha);
    const before = await passportOf(h, h.ids.asha);
    vi.setSystemTime(Date.now() + 1000);
    const repeated = await applyRow(h, latest, "file-asha", h.ids.asha);
    expect(repeated).toMatchObject({ outcome: "already_applied" });
    expect(repeated).not.toHaveProperty("details");
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
  });

  test.each(["accounts", "external", "tm", "operations"] as const)(
    "%s cannot apply details where they cannot scan",
    async (who) => {
      const latest = await scanned();
      const { h } = latest;
      // The Operations executive works on other Job Cards only.
      await h.t.run((ctx) =>
        ctx.db.patch("jobCards", h.ids.jobA, { operationsOwnerId: undefined })
      );
      await expect(applyRow(h, latest, "file-asha", h.ids.asha, who)).rejects.toThrow("FORBIDDEN");
      expect(await rowsOf(h, "passportDetails")).toEqual([]);
    }
  );

  test("a full batch of rows with details fits one apply call", async () => {
    const h = await seed();
    await connect(h);
    const travellers = await h.t.run(
      async (ctx) =>
        await Promise.all(
          Array.from({ length: MAX_APPLY_ITEMS }, async (_, index) => {
            const { _creationTime, _id, ...asha } = (await ctx.db.get(
              "travellers",
              h.ids.asha
            )) as Doc<"travellers">;
            return await ctx.db.insert("travellers", { ...asha, fullName: `Specimen ${index}` });
          })
        )
    );
    for (const [index] of travellers.entries()) {
      addPassport(`file-${index}`, { ...ASHA, number: `Z${1_000_000 + index}` });
    }
    const latest = await scan(h);
    const { outcomes } = await h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
      items: travellers.map((travellerId, index) => {
        const row = latest.row(`file-${index}`);
        return {
          givenNames: row.givenNames ?? "",
          resultId: row.id,
          reviewRevision: row.reviewRevision,
          surname: row.surname ?? "",
          travellerId,
        };
      }),
      runId: latest.runId,
    });
    expect(outcomes.filter((outcome) => outcome.details === "saved")).toHaveLength(MAX_APPLY_ITEMS);
  });
});

describe("no plaintext", () => {
  test("a scan and an apply leave no passport detail in any table, scheduled call or log", async () => {
    const logs = (["log", "error", "warn"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    );
    const latest = await scanned();
    const { h } = latest;
    const scannedOnly = await everythingStored(h);
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({ details: "saved" });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    // The expiry date is stored in the clear by design, for the expiry lists and warnings.
    const stored = (await everythingStored(h)).replaceAll(`"${ASHA.expiry}"`, "");
    expect(stored).toContain("processBatch");
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
    for (const secret of PLAINTEXT) {
      expect(scannedOnly).not.toContain(secret);
      expect(stored).not.toContain(secret);
      expect(logged).not.toContain(secret);
    }
  });
});
