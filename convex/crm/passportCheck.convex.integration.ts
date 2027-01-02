import { convexTest } from "convex-test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeGoogleDrive, stubServer } from "../../test-helpers/fakeGoogleDrive";
import { api, internal } from "../_generated/api";
import type { Doc, Id, TableNames } from "../_generated/dataModel";
import {
  decryptPassportDetails,
  encryptPassportFields,
  keyedHash as hash,
} from "../lib/encryption";
import schema from "../schema";
import { modules } from "../test.setup";
import { everyValueOf } from "./importSavedValues";
import type { StaffRole } from "./lib";
import { BULK_DELETE_MUTATION_BATCH_SIZE } from "./lib/bulkOps";
import type { PassportCheckDecision, PassportCorrectionReason } from "./lib/passportCheckRules";
import { knownPassportFields, type PassportFields } from "./lib/passportFields";
import { mrzCheckDigit } from "./lib/passportNameExtraction";
import { PORTAL_FILE_DOWNLOAD_LIMIT } from "./lib/portalFileDownloadPolicy";
import { ROLE_PERMISSIONS } from "./lib/rolePolicy";
import { passportDetailsOf } from "./passportDetailsWrite";
import { MAX_APPLY_ITEMS } from "./passportNameScans";
import { PASSPORT_NAME_SCAN_FILE_CAP } from "./passportNameScanValidators";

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
// SAFETY: `ROLE_PERMISSIONS` has one entry for each staff role.
const ALL_ROLES = Object.keys(ROLE_PERMISSIONS) as StaffRole[];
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
  stubServer(vi.stubEnv);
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
    const [jobA, jobB] = await Promise.all([job("JC-CHECK-A"), job("JC-CHECK-B")]);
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

  test("an issue date that is today in India is kept just after midnight there", async () => {
    // 19:00 UTC is 00:30 the next day in India.
    vi.setSystemTime(Date.parse("2026-12-26T19:00:00Z"));
    const { h, row } = await scanned({ ...ASHA, issue: "2026-12-27" });
    expect(row("file-asha").detailsRead).toContain("issueDate");
    expect(row("file-asha").detailsWarnings).not.toContain("issueDate_mismatch");
    const [stored] = await rowsOf(h, "passportNameScanResults");
    expect(storedFields(stored.detailsCiphertext)?.issueDate).toBe("2026-12-27");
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

  test("the details go with the row 90 days after the trip", async () => {
    const { h } = await scanned();
    // The trip ends on 12 January 2027, so 12 April is the last day the details are kept.
    vi.setSystemTime(Date.parse("2027-04-12T23:59:59+05:30"));
    await h.t.mutation(internal.crm.passportNameScanRetention.purgeExpired, {});
    const [stored] = await rowsOf(h, "passportNameScanResults");
    expect(stored.detailsCiphertext).toBeDefined();
    vi.setSystemTime(Date.parse("2027-04-13T00:00:00+05:30"));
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
      passportNumberHash: hash(ASHA.number),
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
    // Only the revision moves, because the scan gave the traveller another name.
    const after = await passportOf(h, h.ids.asha);
    expect(after?.fields).toEqual(before?.fields);
    expect(after?.row).toEqual({ ...before?.row, checkRevision: expect.any(Number) });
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
    const travellers = await h.t.run(async (ctx) => {
      const asha = await ctx.db.get("travellers", h.ids.asha);
      if (!asha) {
        throw new Error("expected the seeded traveller");
      }
      const { _creationTime, _id, ...fields } = asha;
      return await Promise.all(
        Array.from({ length: MAX_APPLY_ITEMS }, (_, index) =>
          ctx.db.insert("travellers", { ...fields, fullName: `Specimen ${index}` })
        )
      );
    });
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

/** Makes a staff member the tour manager of Job Card A, as Operations does. */
async function assign(h: Harness, who: StaffKey) {
  await h.as("admin").mutation(api.crm.ops.createTourManager, {
    jobCardId: h.ids.jobA,
    name: "ignored for staff assignments",
    staffId: h.ids.staffIds[who],
  });
}

const open = async (h: Harness, who: StaffKey = "ops-head", travellerId = h.ids.asha) =>
  await h.as(who).mutation(api.crm.passportCheck.openPassportCheck, { travellerId });

interface Decision {
  decision?: PassportCheckDecision;
  fields?: PassportFields;
  reason?: PassportCorrectionReason;
  revision?: number;
  /** The name on the reviewer's screen, when it is not the one the traveller has now. */
  shownName?: { fullName: string; givenNames: string; surname: string };
  travellerId?: Id<"travellers">;
  who?: StaffKey;
}

const nameOf = ({ fullName, givenNames, surname }: Awaited<ReturnType<typeof open>>) => ({
  fullName,
  givenNames,
  surname,
});

/** Decides a check on what is open now, unless the test names another revision, name or fields. */
async function decide(h: Harness, decision: Decision = {}) {
  const { travellerId = h.ids.asha, who = "ops-head" } = decision;
  const opened = await open(h, "admin", travellerId);
  const answer = await h.as(who).action(api.crm.passportCheckActions.decidePassportCheck, {
    answersDuplicate: true,
    decision: decision.decision ?? "verified",
    fields: decision.fields ?? opened.fields,
    reason: decision.reason,
    revision: decision.revision ?? opened.revision,
    shownName: decision.shownName ?? nameOf(opened),
    travellerId,
  });
  if ("duplicateOf" in answer) {
    throw new Error(`Same number as ${answer.duplicateOf}`);
  }
  return answer;
}

/** Asha's details applied from a scan and marked verified, a second later. */
async function verified() {
  const latest = await scanned();
  await applyRow(latest.h, latest, "file-asha", latest.h.ids.asha);
  vi.setSystemTime(Date.now() + 1000);
  await decide(latest.h);
  vi.setSystemTime(Date.now() + 1000);
  return latest;
}

async function expectPending(h: Harness, reviewed: number) {
  const opened = await open(h);
  expect(opened).toMatchObject({
    checkedAt: null,
    checkedByName: "",
    reason: null,
    status: "pending",
  });
  expect(opened.revision).toBeGreaterThan(reviewed);
  expect(await travellerOf(h, h.ids.asha)).toMatchObject({ passportCheckStatus: "pending" });
}

/** Asha's name as a passport sheet sends it: the surname first in the full name. */
const SHEET_NAME = { fullName: "VERMA ASHA KIRAN", givenName: "ASHA KIRAN", surname: "VERMA" };

/** One row of a sheet for Asha, committed as the import action commits it. */
async function importRow(h: Harness, fields: PassportFields, name = SHEET_NAME) {
  const access = await h.as("admin").query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("expected access");
  }
  // The guest and the details are the last upload's own, so the row may change them.
  const { jobCardId, marked } = await h.t.run(async (ctx) => {
    const guest = await ctx.db.get("travellers", h.ids.asha);
    await ctx.db.patch("travellers", h.ids.asha, {
      importedValues: guest ? await everyValueOf(guest) : undefined,
      importKey: "key-asha",
    });
    const details = await passportDetailsOf(ctx, h.ids.asha);
    if (details) {
      await ctx.db.patch("passportDetails", details._id, { importedAt: details.updatedAt });
    }
    return { jobCardId: h.ids.jobA, marked: details?.updatedAt ?? null };
  });
  const committed = await h.t.mutation(internal.crm.imports.commitPassengerImportRow, {
    access,
    jobCardId,
    row: {
      encryptedPassportPayload:
        Object.keys(fields).length > 0 ? encryptPassportFields(fields) : undefined,
      ...name,
      foodPreference: "Veg",
      gender: "Female",
      guestType: "Employee",
      id: "Sheet1:2",
      importKey: "key-asha",
      passportExpiryDate: fields.expiryDate,
      passportLastFour: fields.number?.slice(-4),
      passportNumberHash: fields.number ? hash(fields.number) : undefined,
      paymentType: "Company Paid",
      roomType: "Twin",
      sourceRowNumber: 2,
      sourceSheet: "Sheet1",
      ticketing: {},
      visaRequired: false,
    },
  });
  // Takes the mark back from details the row left alone.
  await h.t.run(async (ctx) => {
    const details = await passportDetailsOf(ctx, h.ids.asha);
    if (details && details.importedAt === marked) {
      await ctx.db.patch("passportDetails", details._id, { importedAt: undefined });
    }
  });
  return committed;
}

describe("encrypted details leave the scan rows", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NO_DETAILS = {
    detailsCiphertext: undefined,
    detailsRead: undefined,
    detailsWarnings: undefined,
  };

  /** What the row of one file holds beside the name. */
  async function heldBy(h: Harness, fileId: string) {
    const row = (await rowsOf(h, "passportNameScanResults")).find(
      ({ driveFileId }) => driveFileId === fileId
    );
    if (!row) {
      throw new Error(`no row for ${fileId}`);
    }
    return {
      detailsCiphertext: row.detailsCiphertext,
      detailsRead: row.detailsRead,
      detailsWarnings: row.detailsWarnings,
    };
  }

  /** Asha's and Rohit's passports, scanned and waiting for review. */
  async function bothScanned() {
    const h = await seed();
    await connect(h);
    addPassport("file-asha", ASHA);
    addPassport("file-rohit", ROHIT);
    const latest = await scan(h);
    expect(latest.row("file-asha").suggestedTravellerId).toBe(h.ids.asha);
    expect(latest.row("file-rohit").suggestedTravellerId).toBe(h.ids.rohit);
    return { h, latest };
  }

  const removePassport = (h: Harness) =>
    h.as("ops-head").action(api.crm.passportActions.removePassport, { travellerId: h.ids.asha });
  const passportRetention = async (h: Harness) => {
    vi.setSystemTime(Date.UTC(2027, 3, 20));
    await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
  };
  const travellerRetention = async (h: Harness) => {
    vi.setSystemTime(Date.UTC(2030, 1, 1));
    await h.t.mutation(internal.crm.retention.travellers.purgeExpired, {});
  };
  const removeGuest = (h: Harness) =>
    h.as("ops-head").mutation(api.crm.travellers.remove, { travellerId: h.ids.asha });
  const removeGuests = (h: Harness) =>
    h.as("ops-head").mutation(api.crm.travellers.removeMany, { travellerIds: [h.ids.asha] });
  const settle = (h: Harness) => h.t.finishAllScheduledFunctions(vi.runAllTimers);

  test.each([
    [
      "applied",
      async (h: Harness, latest: Awaited<ReturnType<typeof scan>>) => {
        await applyRow(h, latest, "file-asha", h.ids.asha);
      },
    ],
    [
      "dismissed",
      async (h: Harness, latest: Awaited<ReturnType<typeof scan>>) => {
        await h.as("ops-head").mutation(api.crm.passportNameScans.dismissResult, {
          resultId: latest.row("file-asha").id,
        });
      },
    ],
    [
      "gone from the folder",
      async (h: Harness) => {
        fake.removeFile("file-asha");
        await scan(h);
      },
    ],
  ])("as soon as a row is %s, and a rescan brings none back", async (_case, act) => {
    const { h, latest } = await bothScanned();
    const waiting = await heldBy(h, "file-rohit");
    expect((await heldBy(h, "file-asha")).detailsCiphertext).toBeDefined();
    await act(h, latest);
    expect((await heldBy(h, "file-asha")).detailsCiphertext).toBeUndefined();
    // Before the scan is deleted (90 days after the trip): the rows that still wait keep theirs.
    vi.setSystemTime(Date.now() + 29 * DAY);
    await scan(h);
    expect((await heldBy(h, "file-asha")).detailsCiphertext).toBeUndefined();
    expect(await heldBy(h, "file-rohit")).toEqual(waiting);
  });

  test("a row applied or dismissed still says which details were read", async () => {
    const { h, latest } = await bothScanned();
    const before = latest.row("file-asha").detailsRead;
    await applyRow(h, latest, "file-asha", h.ids.asha);
    expect((await scan(h)).row("file-asha").detailsRead).toEqual(before);
  });

  describe.each([
    ["the passport is deleted", removePassport],
    ["the passport is past its retention date", passportRetention],
  ])("when %s", (_case, act) => {
    test("the row waiting for that guest keeps none, and other guests' rows do", async () => {
      const { h, latest } = await bothScanned();
      await upload(h, h.ids.asha, { number: ASHA.number });
      const others = await heldBy(h, "file-rohit");
      await act(h);
      await settle(h);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
      expect(await heldBy(h, "file-rohit")).toEqual(others);
      const rescanned = await scan(h);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
      // The names can still be applied; they bring no details.
      expect(rescanned.row("file-asha")).toMatchObject({
        detailsRead: [],
        reviewStatus: "pending",
      });
      expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
        details: "none_read",
        outcome: "applied",
      });
      expect(await passportOf(h, h.ids.asha)).toBeNull();
    });

    test.each([
      ["has the number and suggests nobody", undefined],
      ["has the number and suggests someone else", "rohit" as const],
    ])("a waiting row that %s keeps none either", async (_row, suggested) => {
      const { h } = await bothScanned();
      await upload(h, h.ids.asha, { number: "z123 4567" });
      await h.t.run(async (ctx) => {
        for (const row of await ctx.db.query("passportNameScanResults").collect()) {
          if (row.driveFileId === "file-asha") {
            await ctx.db.patch("passportNameScanResults", row._id, {
              suggestedTravellerId: suggested && h.ids[suggested],
            });
          }
        }
      });
      const others = await heldBy(h, "file-rohit");
      await act(h);
      await settle(h);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
      expect(await heldBy(h, "file-rohit")).toEqual(others);
    });

    test("a row only suggested for them keeps another passport's details", async () => {
      const { h, latest } = await bothScanned();
      // Rohit's passport was put on Asha by mistake; hers still waits in the scan.
      await upload(h, h.ids.asha, { number: ROHIT.number });
      const waiting = await heldBy(h, "file-asha");
      expect(waiting.detailsCiphertext).toBeDefined();
      await act(h);
      await settle(h);
      expect(await heldBy(h, "file-asha")).toEqual(waiting);
      expect(await heldBy(h, "file-rohit")).toEqual(NO_DETAILS);
      expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
        details: "saved",
      });
      expect((await passportOf(h, h.ids.asha))?.fields).toMatchObject({ number: ASHA.number });
    });

    test("a row only suggested for them stays when theirs has a word in the place of a number", async () => {
      const { h } = await bothScanned();
      await upload(h, h.ids.asha, { number: ROHIT.number });
      const waiting = await heldBy(h, "file-asha");
      await h.t.run(async (ctx) => {
        const [record] = await ctx.db.query("passportDetails").collect();
        await ctx.db.patch("passportDetails", record._id, {
          encryptedPayload: encryptPassportFields({ number: "TBA" }),
          lastFour: undefined,
          passportNumberHash: undefined,
        });
      });
      await act(h);
      await settle(h);
      expect(await heldBy(h, "file-asha")).toEqual(waiting);
    });

    test.each([
      ["its own details cannot be opened", () => ({ detailsCiphertext: "not:a:payload" }), {}],
      [
        "its own details hold no number",
        () => ({ detailsCiphertext: encryptPassportFields({ sex: "F" }) }),
        {},
      ],
      ["the deleted ones cannot be opened", () => ({}), { encryptedPayload: "not:a:payload" }],
    ])("a row only suggested for them keeps none when %s", async (_why, inRow, inRecord) => {
      const { h } = await bothScanned();
      await upload(h, h.ids.asha, { number: ROHIT.number });
      await h.t.run(async (ctx) => {
        const [rows, records] = await Promise.all([
          ctx.db.query("passportNameScanResults").collect(),
          ctx.db.query("passportDetails").collect(),
        ]);
        const row = rows.find(({ driveFileId }) => driveFileId === "file-asha");
        if (!row) {
          throw new Error("expected the scan row");
        }
        await Promise.all([
          ctx.db.patch("passportNameScanResults", row._id, inRow()),
          ctx.db.patch("passportDetails", records[0]._id, inRecord),
        ]);
      });
      await act(h);
      await settle(h);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
    });

    test("applying the same row again saves nothing", async () => {
      const { h, latest } = await bothScanned();
      expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({
        details: "saved",
      });
      await act(h);
      await settle(h);
      expect(await passportOf(h, h.ids.asha)).toBeNull();
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
      expect(await applyRow(h, await scan(h), "file-asha", h.ids.asha)).toMatchObject({
        outcome: "already_applied",
      });
      expect(await passportOf(h, h.ids.asha)).toBeNull();
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
    });

    test("another version of the file is read, and reviewed, as a new one", async () => {
      const { h, latest } = await bothScanned();
      await applyRow(h, latest, "file-asha", h.ids.asha);
      await act(h);
      await settle(h);
      fake.updateFile("file-asha", { ocrText: dataPage({ ...ASHA, number: "X7654321" }) });
      const rescanned = await scan(h);
      expect(await applyRow(h, rescanned, "file-asha", h.ids.asha)).toMatchObject({
        details: "saved",
      });
      expect((await passportOf(h, h.ids.asha))?.fields).toMatchObject({ number: "X7654321" });
    });
  });

  describe.each([
    ["deleted", removeGuest],
    ["deleted with others", removeGuests],
    ["anonymised", travellerRetention],
  ])("when the guest is %s", (_case, act) => {
    test.each([
      ["waits for them", async () => undefined],
      [
        "was applied to them",
        async (h: Harness, latest: Awaited<ReturnType<typeof scan>>) => {
          await applyRow(h, latest, "file-asha", h.ids.asha);
        },
      ],
      [
        "was applied to them before the file changed",
        async (h: Harness, latest: Awaited<ReturnType<typeof scan>>) => {
          await applyRow(h, latest, "file-asha", h.ids.asha);
          fake.updateFile("file-asha", { ocrText: "unreadable" });
          await scan(h);
        },
      ],
    ])("a row that %s keeps no details until its file changes in Drive", async (_row, before) => {
      const { h, latest } = await bothScanned();
      await before(h, latest);
      // Rohit's trip is as long past, so he stays only where the test deletes Asha alone.
      const others = await heldBy(h, "file-rohit");
      await act(h);
      await settle(h);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
      if (act !== travellerRetention) {
        expect(await heldBy(h, "file-rohit")).toEqual(others);
      }
      await scan(h);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
      // The very same file, taken out of the folder and put back, is read again.
      fake.removeFile("file-asha");
      await scan(h);
      fake.returnFile("file-asha");
      expect((await scan(h)).row("file-asha").detailsRead).toEqual([]);
      expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);

      fake.updateFile("file-asha", { ocrText: dataPage({ ...ASHA, number: "X7654321" }) });
      expect((await scan(h)).row("file-asha").detailsRead).toContain("number");
      expect((await heldBy(h, "file-asha")).detailsCiphertext).toBeDefined();
    });
  });

  test("a new version of a deleted duplicate's file gives its details to the guest who stays", async () => {
    const h = await seed();
    await connect(h);
    await h.t.run(async (ctx) => {
      await ctx.db.patch("travellers", h.ids.asha, { fullName: "Asha Kiran Verma" });
      await ctx.db.patch("travellers", h.ids.rohit, { fullName: "A K V" });
    });
    addPassport("file-asha", ASHA);
    expect((await scan(h)).row("file-asha").suggestedTravellerId).toBe(h.ids.asha);
    await removeGuest(h);
    await settle(h);
    fake.updateFile("file-asha", { ocrText: dataPage({ ...ASHA, placeOfIssue: "BETTER SCAN" }) });
    expect(await applyRow(h, await scan(h), "file-asha", h.ids.rohit)).toMatchObject({
      details: "saved",
    });
    expect((await passportOf(h, h.ids.rohit))?.fields).toMatchObject({ number: ASHA.number });
  });

  test("a guest deleted while the file is being read leaves none in its row", async () => {
    const { h, latest } = await bothScanned();
    await applyRow(h, latest, "file-asha", h.ids.asha);
    fake.updateFile("file-asha", { ocrText: dataPage({ ...ASHA, number: "X7654321" }) });
    await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER,
      jobCardId: h.ids.jobA,
    });
    vi.advanceTimersToNextTimer();
    await h.t.finishInProgressScheduledFunctions();
    expect(
      (await rowsOf(h, "passportNameScanResults")).find((row) => row.driveFileId === "file-asha")
        ?.ocrStatus
    ).toBe("queued");
    await removeGuest(h);
    await settle(h);
    expect(await heldBy(h, "file-asha")).toEqual(NO_DETAILS);
  });

  test("a full folder's rows are cleared for a full batch of guests at once", async () => {
    const { h } = await scanned();
    // The largest scan, with one guest for each of the first rows.
    const guests = await h.t.run(async (ctx) => {
      const [[row], asha] = await Promise.all([
        ctx.db.query("passportNameScanResults").collect(),
        ctx.db.get("travellers", h.ids.asha),
      ]);
      if (!asha) {
        throw new Error("expected the seeded traveller");
      }
      const { _creationTime: _rowAt, _id: _rowId, ...rowFields } = row;
      const { _creationTime: _guestAt, _id: _guestId, ...guestFields } = asha;
      const ids = await Promise.all(
        Array.from({ length: BULK_DELETE_MUTATION_BATCH_SIZE }, (_, index) =>
          ctx.db.insert("travellers", { ...guestFields, fullName: `Specimen ${index}` })
        )
      );
      await Promise.all(
        Array.from({ length: PASSPORT_NAME_SCAN_FILE_CAP - 1 }, (_, index) =>
          ctx.db.insert("passportNameScanResults", {
            ...rowFields,
            detailsCiphertext: encryptPassportFields({ number: `Y${1_000_000 + index}` }),
            driveFileId: `file-${index}`,
            suggestedTravellerId: ids[index],
          })
        )
      );
      return ids;
    });
    await h.as("ops-head").mutation(api.crm.travellers.removeMany, { travellerIds: guests });
    await settle(h);
    const rows = await rowsOf(h, "passportNameScanResults");
    expect(rows).toHaveLength(PASSPORT_NAME_SCAN_FILE_CAP);
    expect(rows.filter((row) => row.detailsCiphertext === undefined)).toHaveLength(guests.length);
    expect((await heldBy(h, "file-asha")).detailsCiphertext).toBeDefined();
  });

  test("a deleted Job Card leaves no scan, row or application, and other Job Cards keep theirs", async () => {
    const { h, latest } = await bothScanned();
    await applyRow(h, latest, "file-asha", h.ids.asha);
    const kept = await h.t.run(async (ctx) => {
      const [run] = await ctx.db.query("passportNameScanRuns").collect();
      const { _creationTime: _at, _id: _run, ...fields } = run;
      return await ctx.db.insert("passportNameScanRuns", {
        ...fields,
        folderId: "folderOTHEROTHEROTHER",
        jobCardId: h.ids.jobB,
      });
    });
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: h.ids.jobA });
    await settle(h);
    expect((await rowsOf(h, "passportNameScanRuns")).map(({ _id }) => _id)).toEqual([kept]);
    expect(await rowsOf(h, "passportNameScanResults")).toEqual([]);
    expect(await rowsOf(h, "passportNameScanApplications")).toEqual([]);
    expect((await rowsOf(h, "jobCardDeletionOperations"))[0]?.status).toBe("complete");
  });

  test("a scan under way when its Job Card is deleted leaves nothing either", async () => {
    const h = await seed();
    await connect(h);
    addPassport("file-asha", ASHA);
    await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER,
      jobCardId: h.ids.jobA,
    });
    vi.advanceTimersToNextTimer();
    await h.t.finishInProgressScheduledFunctions();
    expect(await rowsOf(h, "passportNameScanResults")).toHaveLength(1);
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: h.ids.jobA });
    await settle(h);
    expect(await rowsOf(h, "passportNameScanRuns")).toEqual([]);
    expect(await rowsOf(h, "passportNameScanResults")).toEqual([]);
    expect(await rowsOf(h, "passportDetails")).toEqual([]);
  });
});

describe("opening a check", () => {
  test("shows the fields, the warnings and who checked, and records the access", async () => {
    const latest = await scanned();
    const { h } = latest;
    await applyRow(h, latest, "file-asha", h.ids.asha);
    const opened = await open(h);
    expect(opened).toMatchObject({
      canDecide: true,
      checkedAt: null,
      checkedByName: "",
      detailsUnreadable: false,
      duplicateTraveller: null,
      fields: ASHA_FIELDS,
      givenNames: "ASHA KIRAN",
      hasScan: false,
      reason: null,
      status: "pending",
      surname: "VERMA",
      travellerId: h.ids.asha,
      warnings: [],
    });
    const records = (await rowsOf(h, "activityLogs")).filter(
      (log) => log.action === "passport_details_opened"
    );
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ entityId: h.ids.asha, entityType: "passport" });
    expect(JSON.stringify(records)).not.toContain(ASHA.number);
    const { revision } = await decide(h);
    expect(await open(h)).toMatchObject({
      checkedAt: expect.any(Number),
      checkedByName: "Synthetic ops-head",
      revision,
      status: "verified",
    });
  });

  test("a traveller with nothing stored opens empty at revision 0", async () => {
    const h = await seed();
    expect(await open(h)).toMatchObject({ fields: {}, hasScan: false, revision: 0 });
  });

  test("details that cannot be decrypted are said to be unreadable", async () => {
    const h = await seed();
    await h.t.run((ctx) =>
      ctx.db.insert("passportDetails", {
        createdAt: 1,
        createdBy: "synthetic",
        encryptedPayload: "not:a:payload",
        travellerId: h.ids.asha,
        updatedAt: 7,
      })
    );
    expect(await open(h)).toMatchObject({ detailsUnreadable: true, fields: {}, revision: 7 });
  });

  test("names another traveller on the same Job Card with the same number, and only there", async () => {
    const h = await seed();
    await upload(h, h.ids.asha, { number: ASHA.number });
    await upload(h, h.ids.other, { number: ASHA.number }, "synthetic scan of another trip");
    expect((await open(h)).duplicateTraveller).toBeNull();
    await upload(h, h.ids.rohit, { number: ASHA.number.toLowerCase() }, "synthetic second scan");
    expect((await open(h)).duplicateTraveller).toEqual({
      fullName: "Rohit Verma",
      id: h.ids.rohit,
    });
  });

  test.each(["accounts", "external", "tm"] as const)(
    "%s gets nothing, and no access record",
    async (who) => {
      const latest = await scanned();
      const { h } = latest;
      await applyRow(h, latest, "file-asha", h.ids.asha);
      if (who === "tm") {
        await assign(h, who);
      }
      await expect(open(h, who)).rejects.toThrow("FORBIDDEN");
      const logs = await rowsOf(h, "activityLogs");
      expect(logs.some((log) => log.action === "passport_details_opened")).toBe(false);
    }
  );

  test("an Operations executive opens only the Job Cards they work on", async () => {
    const h = await seed();
    expect(await open(h, "operations")).toMatchObject({ canDecide: true });
    await h.t.run((ctx) => ctx.db.patch("jobCards", h.ids.jobA, { operationsOwnerId: undefined }));
    await expect(open(h, "operations")).rejects.toThrow("FORBIDDEN");
  });

  test("counts on the limit that slows passport downloads", async () => {
    const h = await seed();
    for (let opened = 0; opened < PORTAL_FILE_DOWNLOAD_LIMIT; opened += 1) {
      await open(h);
    }
    await expect(open(h)).rejects.toThrow("PORTAL_FILE_RATE_LIMITED");
  });
});

describe("who checked a passport", () => {
  const removeChecker = async (h: Harness) =>
    await h
      .as("admin")
      .mutation(api.crm.staff.removeStaff, { staffId: h.ids.staffIds["ops-head"] });

  test.each(["verified", "correction_required"] as const)(
    "is still named on a %s passport once they have left the staff",
    async (decision) => {
      const h = await seed();
      await upload(h, h.ids.asha);
      await decide(h, { decision, fields: ASHA_FIELDS, reason: "other" });
      await removeChecker(h);
      expect(await open(h, "admin")).toMatchObject({
        checkedAt: expect.any(Number),
        checkedByName: "Synthetic ops-head",
        status: decision,
      });
    }
  );

  test("goes by the name they have now while they are staff", async () => {
    const h = await seed();
    await upload(h, h.ids.asha);
    await decide(h, { fields: ASHA_FIELDS });
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.ids.staffIds["ops-head"], { name: "Synthetic new name" })
    );
    expect(await open(h)).toMatchObject({ checkedByName: "Synthetic new name" });
  });

  test("goes with the decision, and a decision from before it was kept stays unnamed", async () => {
    const h = await seed();
    await upload(h, h.ids.asha);
    await decide(h, { fields: ASHA_FIELDS });
    await h
      .as("ops-head")
      .mutation(api.crm.travellers.update, { fullName: "Meera", travellerId: h.ids.asha });
    expect((await passportOf(h, h.ids.asha))?.row.checkedByName).toBeUndefined();
    await decide(h, { fields: ASHA_FIELDS });
    await h.t.run(async (ctx) => {
      const [row] = await ctx.db.query("passportDetails").collect();
      await ctx.db.patch("passportDetails", row._id, { checkedByName: undefined });
    });
    await removeChecker(h);
    expect(await open(h, "admin")).toMatchObject({ checkedByName: "", status: "verified" });
  });
});

describe("deciding a check", () => {
  test("verifies the fields the reviewer sent, and settles the warnings", async () => {
    const h = await seed();
    await connect(h);
    addPassport("file-asha", ASHA);
    fake.updateFile("file-asha", {
      ocrText: dataPage(ASHA).replace(`Passport No.\n${ASHA.number}`, ""),
    });
    await applyRow(h, await scan(h), "file-asha", h.ids.asha);
    const before = await open(h);
    expect(before.warnings).toEqual(["number_unconfirmed"]);
    const fields = { ...ASHA_FIELDS, number: " y7654321 ", placeOfIssue: "Specimen  Garh" };
    const { revision, status } = await decide(h, { fields });
    expect(status).toBe("verified");
    expect(revision).toBeGreaterThan(before.revision);
    const passport = await passportOf(h, h.ids.asha);
    expect(passport?.fields).toEqual({
      ...ASHA_FIELDS,
      number: "Y7654321",
      placeOfIssue: "Specimen Garh",
    });
    expect(passport?.row).toMatchObject({
      checkedAt: expect.any(Number),
      checkedBy: h.ids.staffIds["ops-head"],
      checkRevision: revision,
      checkStatus: "verified",
      lastFour: "4321",
      passportNumberHash: hash("Y7654321"),
    });
    expect(passport?.row.checkWarnings).toBeUndefined();
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({ passportCheckStatus: "verified" });
    const logs = await rowsOf(h, "activityLogs");
    expect(logs.find((log) => log.action === "passport_checked")).toMatchObject({
      message: "Passport marked verified",
    });
  });

  test("an expired passport can be verified", async () => {
    const h = await seed();
    await upload(h, h.ids.asha);
    const fields = { ...ASHA_FIELDS, expiryDate: "2024-01-01", issueDate: "2014-01-02" };
    expect(await decide(h, { fields })).toMatchObject({ status: "verified" });
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({ passportExpiryDate: "2024-01-01" });
  });

  test("a birth or issue date that has not come yet in India is refused, whatever is decided", async () => {
    const h = await seed();
    await upload(h, h.ids.asha, { number: ASHA.number });
    const before = await passportOf(h, h.ids.asha);
    // 27 December in India, and still the 26th in UTC.
    vi.setSystemTime(Date.UTC(2026, 11, 26, 19));
    const born = { ...ASHA_FIELDS, dateOfBirth: "2027-05-01", issueDate: "2028-01-01" };
    await expect(decide(h, { fields: born })).rejects.toThrow(
      "The date of birth and issue date cannot be in the future. Check the year."
    );
    const issued = { ...ASHA_FIELDS, issueDate: "2026-12-28" };
    const correction = { decision: "correction_required", reason: "other" } as const;
    for (const decision of [{}, correction]) {
      await expect(decide(h, { ...decision, fields: issued })).rejects.toThrow(
        "The issue date cannot be in the future. Check the year."
      );
    }
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
    const today = { ...ASHA_FIELDS, issueDate: "2026-12-27" };
    expect(await decide(h, { fields: today })).toMatchObject({ status: "verified" });
  });

  test("a correction needs a reason, keeps the file and takes incomplete fields", async () => {
    const h = await seed();
    await upload(h, h.ids.asha, { number: ASHA.number });
    const before = await passportOf(h, h.ids.asha);
    const correction = { decision: "correction_required", fields: { sex: "F" } } as const;
    await expect(decide(h, correction)).rejects.toThrow("Choose what needs correcting.");
    await decide(h, { ...correction, reason: "scan_unclear" });
    const after = await passportOf(h, h.ids.asha);
    expect(after?.fields).toEqual({ sex: "F" });
    expect(after?.row.passportNumberHash).toBeUndefined();
    expect(after?.row.storageId).toBe(before?.row.storageId);
    expect(await open(h)).toMatchObject({ reason: "scan_unclear", status: "correction_required" });
    await decide(h, { fields: ASHA_FIELDS });
    expect(await open(h)).toMatchObject({ reason: null, status: "verified" });
  });

  test("a decision on an older revision is refused and changes nothing", async () => {
    const latest = await scanned();
    const { h } = latest;
    await applyRow(h, latest, "file-asha", h.ids.asha);
    const { revision } = await open(h);
    // Same millisecond: the revision grows with the change, not with the clock.
    await decide(h, { decision: "correction_required", reason: "other" });
    const before = await passportOf(h, h.ids.asha);
    await expect(decide(h, { revision })).rejects.toThrow(
      "This passport changed while you were checking it. Open it again and check the new details."
    );
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
  });

  describe("is refused when the traveller has another name than the one shown", () => {
    const NAME_CHANGED =
      "The traveller's name changed while you were checking this passport. Open it again and check the name and the details.";
    const rename = async (h: Harness, edit: { fullName?: string; surname?: string }) =>
      await h
        .as("ops-head")
        .mutation(api.crm.travellers.update, { ...edit, travellerId: h.ids.asha });

    test.each([
      ["without a stored record", false],
      ["with one", true],
    ])("%s", async (_what, stored) => {
      const h = await seed();
      if (stored) {
        await upload(h, h.ids.asha, { number: ASHA.number });
      }
      const opened = await open(h);
      await rename(h, { fullName: "Meera Verma" });
      const before = await passportOf(h, h.ids.asha);
      const { revision } = opened;
      const reviewed = { fields: ASHA_FIELDS, revision, shownName: nameOf(opened) };
      await expect(decide(h, reviewed)).rejects.toThrow(NAME_CHANGED);
      await expect(
        decide(h, { ...reviewed, decision: "correction_required", reason: "other" })
      ).rejects.toThrow(NAME_CHANGED);
      expect(await passportOf(h, h.ids.asha)).toEqual(before);
      // On the name as it is now, the same fields are accepted.
      expect(await decide(h, { fields: ASHA_FIELDS })).toMatchObject({ status: "verified" });
    });

    test("when a sheet of names only fills in the surname and given names", async () => {
      const h = await seed();
      const shownName = nameOf(await open(h));
      await importRow(h, {}, { fullName: "Asha Verma", givenName: "ASHA", surname: "VERMA" });
      expect(await passportOf(h, h.ids.asha)).toBeNull();
      await expect(decide(h, { fields: ASHA_FIELDS, revision: 0, shownName })).rejects.toThrow(
        NAME_CHANGED
      );
    });

    test("and not for another letter case or spacing", async () => {
      const h = await seed();
      const shownName = { ...nameOf(await open(h)), fullName: "ASHA  VERMA" };
      expect(await decide(h, { fields: ASHA_FIELDS, shownName })).toMatchObject({
        status: "verified",
      });
    });
  });

  test("a deleted passport's revision never comes back", async () => {
    const h = await seed();
    await upload(h, h.ids.asha, { number: ASHA.number });
    const { revision } = await open(h);
    await h
      .as("ops-head")
      .action(api.crm.passportActions.removePassport, { travellerId: h.ids.asha });
    await expect(decide(h, { fields: ASHA_FIELDS, revision })).rejects.toThrow("changed while");
    vi.setSystemTime(Date.now() + 1);
    await upload(h, h.ids.asha, { number: ASHA.number });
    await expect(decide(h, { fields: ASHA_FIELDS, revision })).rejects.toThrow("changed while");
  });

  test("a number another traveller on the Job Card holds is refused by name", async () => {
    const h = await seed();
    await upload(h, h.ids.rohit, { number: ASHA.number });
    await expect(decide(h, { fields: ASHA_FIELDS })).rejects.toThrow("Same number as Rohit Verma");
    // A page from before the answer gets an error, which is logged and so names nobody.
    const opened = await open(h);
    const older = h.as("ops-head").action(api.crm.passportCheckActions.decidePassportCheck, {
      decision: "verified",
      fields: ASHA_FIELDS,
      revision: opened.revision,
      shownName: nameOf(opened),
      travellerId: h.ids.asha,
    });
    await expect(older).rejects.toThrow(
      "Another traveller on this Job Card has the same passport number. Correct one of them before marking this passport verified."
    );
    expect(await passportOf(h, h.ids.asha)).toBeNull();
    await decide(h, {
      decision: "correction_required",
      fields: ASHA_FIELDS,
      reason: "duplicate_number",
    });
    expect(await open(h)).toMatchObject({
      duplicateTraveller: { id: h.ids.rohit },
      reason: "duplicate_number",
    });
  });

  describe("finds the same number on the Job Card", () => {
    const refused = "Same number as Rohit Verma";
    /** Changes Rohit's stored record to what an older version of the CRM stored. */
    const storedAs = async (h: Harness, fields: Partial<Doc<"passportDetails">>) =>
      await h.t.run(async (ctx) => {
        const [row] = await ctx.db.query("passportDetails").collect();
        await ctx.db.patch("passportDetails", row._id, fields);
      });
    const expectFound = async (h: Harness, fields: PassportFields = ASHA_FIELDS) => {
      await expect(decide(h, { fields })).rejects.toThrow(refused);
      await decide(h, { decision: "correction_required", fields, reason: "duplicate_number" });
      expect((await open(h)).duplicateTraveller?.id).toBe(h.ids.rohit);
    };

    test.each(["Z1234567", "z1234567", "Z123 4567", " Z 12345 67", "Z 1 2 3 4 5 6 7"])(
      "typed as %j",
      async (number) => {
        const h = await seed();
        await upload(h, h.ids.rohit, { number });
        expect((await passportOf(h, h.ids.rohit))?.row).toMatchObject({
          lastFour: "4567",
          passportNumberHash: hash("Z1234567"),
        });
        await expectFound(h);
      }
    );

    test.each(["Z1234567", "z1234567", "Z123 4567", "Z12345 67", "Z123456 7", "Z 1 2 3 4 5 6 7"])(
      "stored as %j before numbers were hashed",
      async (number) => {
        const h = await seed();
        await upload(h, h.ids.rohit, { number });
        await storedAs(h, { lastFour: number.slice(-4), passportNumberHash: undefined });
        await expectFound(h);
      }
    );

    test("stored with a space and hashed that way, ending in a letter", async () => {
      const h = await seed();
      await upload(h, h.ids.rohit, { number: "ut12 34ab" });
      await storedAs(h, { lastFour: "34ab", passportNumberHash: hash("UT12 34AB") });
      await expectFound(h, { ...ASHA_FIELDS, number: "UT1234AB" });
    });

    test("among thousands of passports that share one filler value", async () => {
      const h = await seed();
      const filler = "00000000";
      await h.t.run(async (ctx) => {
        const record = {
          createdAt: 1,
          createdBy: "synthetic",
          encryptedPayload: encryptPassportFields({ number: filler }),
          lastFour: "0000",
          passportNumberHash: hash(filler),
          travellerId: h.ids.other,
          updatedAt: 1,
        };
        for (let index = 0; index < 4500; index += 1) {
          await ctx.db.insert("passportDetails", record);
        }
      });
      await upload(h, h.ids.rohit, { number: filler });
      await expectFound(h, { ...ASHA_FIELDS, number: filler });
    });
  });

  test("a word in place of a number is nobody's duplicate", async () => {
    const h = await seed();
    await upload(h, h.ids.rohit, { number: "NA" });
    await upload(h, h.ids.asha, { number: "NA" }, "synthetic second scan");
    expect((await open(h)).duplicateTraveller).toBeNull();
  });

  test("a traveller with no scan and no details has nothing to check", async () => {
    const h = await seed();
    await expect(
      decide(h, { decision: "correction_required", fields: {}, reason: "other" })
    ).rejects.toThrow("This traveller has no passport scan or details to check yet.");
    await expect(decide(h, { fields: {} })).rejects.toThrow("Add the passport number");
    expect(await rowsOf(h, "passportDetails")).toEqual([]);
  });

  test.each(["accounts", "external", "tm", "operations"] as const)(
    "%s cannot decide where they cannot scan",
    async (who) => {
      const h = await seed();
      await upload(h, h.ids.asha);
      const before = await passportOf(h, h.ids.asha);
      if (who === "tm") {
        await assign(h, who);
      }
      await h.t.run((ctx) =>
        ctx.db.patch("jobCards", h.ids.jobA, { operationsOwnerId: undefined })
      );
      await expect(decide(h, { fields: ASHA_FIELDS, who })).rejects.toThrow("FORBIDDEN");
      expect(await passportOf(h, h.ids.asha)).toEqual(before);
    }
  );
});

describe("a verified check goes back to pending", () => {
  test("when a new scan is uploaded, with or without details", async () => {
    const { h } = await verified();
    const { revision } = await open(h);
    await upload(h, h.ids.asha);
    await expectPending(h, revision);
    // The new file may show another passport, but the details staff had stay until they decide.
    expect((await open(h)).fields).toEqual(ASHA_FIELDS);
    await decide(h);
    const again = await open(h);
    await upload(h, h.ids.asha, { number: ROHIT.number }, "synthetic replacement");
    await expectPending(h, again.revision);
  });

  test.each([
    ["typed beside it", { expiryDate: "2034-01-01" }],
    ["typed beside it with the same number", { expiryDate: "2034-01-01", number: "z1234567" }],
  ])("when one other field is %s, and every other field stays", async (_case, typed) => {
    const { h } = await verified();
    const { revision } = await open(h);
    await upload(h, h.ids.asha, typed);
    await expectPending(h, revision);
    expect((await open(h)).fields).toEqual({ ...ASHA_FIELDS, expiryDate: "2034-01-01" });
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({
      hasPassportScan: true,
      passportExpiryDate: "2034-01-01",
    });
  });

  test("and another number typed beside a scan replaces the whole set", async () => {
    const { h } = await verified();
    await upload(h, h.ids.asha, { number: ROHIT.number });
    const passport = await passportOf(h, h.ids.asha);
    expect(passport?.fields).toEqual({ number: ROHIT.number });
    expect(passport?.row.expiryDate).toBeUndefined();
  });

  test("when the scan is deleted", async () => {
    const { h } = await verified();
    await h
      .as("ops-head")
      .action(api.crm.passportActions.removePassport, { travellerId: h.ids.asha });
    expect(await open(h)).toMatchObject({ fields: {}, revision: 0, status: "pending" });
    expect((await travellerOf(h, h.ids.asha))?.passportCheckStatus).toBeUndefined();
  });

  test("when an import brings other details, and not when it repeats them", async () => {
    const { h } = await verified();
    const before = await passportOf(h, h.ids.asha);
    await importRow(h, { number: ASHA.number, sex: ASHA.sex });
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({ passportCheckStatus: "verified" });
    const { revision } = await open(h);
    await importRow(h, { ...ASHA_FIELDS, number: ROHIT.number });
    await expectPending(h, revision);
    expect((await open(h)).fields.number).toBe(ROHIT.number);
  });

  test.each([
    ["the surname", { surname: "SHARMA" }],
    ["the given names", { givenName: "ASHA" }],
    ["the full name", { fullName: "ASHA K VERMA" }],
    ["the surname and given names, swapped", { givenName: "VERMA", surname: "ASHA KIRAN" }],
  ])("when staff change %s, and the details stay", async (_part, name) => {
    const { h } = await verified();
    const { revision } = await open(h);
    await h
      .as("ops-head")
      .mutation(api.crm.travellers.update, { ...name, travellerId: h.ids.asha });
    await expectPending(h, revision);
    expect((await open(h)).fields).toEqual(ASHA_FIELDS);
  });

  test("when an import repeats the details under another name", async () => {
    const { h } = await verified();
    const { revision } = await open(h);
    await importRow(h, ASHA_FIELDS, { ...SHEET_NAME, surname: "SHARMA" });
    await expectPending(h, revision);
    expect((await open(h)).fields).toEqual(ASHA_FIELDS);
  });

  test("when another passport's name is applied from a scan", async () => {
    const { h } = await verified();
    const { revision } = await open(h);
    addPassport("file-rohit", ROHIT);
    expect(await applyRow(h, await scan(h), "file-rohit", h.ids.asha)).toMatchObject({
      details: "kept_existing",
      outcome: "applied",
    });
    await expectPending(h, revision);
    expect((await open(h)).fields).toEqual(ASHA_FIELDS);
  });

  test("and never because a save leaves the name as it was", async () => {
    const { h } = await verified();
    const before = await passportOf(h, h.ids.asha);
    const save = async (edit: { fullName?: string; givenName?: string; travelHub?: string }) =>
      await h
        .as("ops-head")
        .mutation(api.crm.travellers.update, { ...edit, travellerId: h.ids.asha });
    await save({ travelHub: "DEL" });
    await save({ fullName: "Asha Kiran Verma", givenName: " Asha  Kiran " });
    await importRow(h, ASHA_FIELDS);
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({ passportCheckStatus: "verified" });
  });

  test("a new name also ends a correction, and refuses a decision on the old name", async () => {
    const latest = await scanned();
    const { h } = latest;
    const rename = async (surname: string) =>
      await h
        .as("ops-head")
        .mutation(api.crm.travellers.update, { surname, travellerId: h.ids.asha });
    await applyRow(h, latest, "file-asha", h.ids.asha);
    const unchecked = await open(h);
    await rename("SHARMA");
    await expect(decide(h, { revision: unchecked.revision })).rejects.toThrow("changed while");
    const { revision } = await decide(h, {
      decision: "correction_required",
      reason: "name_mismatch",
    });
    await rename("VERMA");
    await expectPending(h, revision);
  });

  test("a new name keeps the scan's warnings with the unchecked details", async () => {
    const h = await seed();
    await connect(h);
    addPassport("file-asha", ASHA);
    fake.updateFile("file-asha", {
      ocrText: dataPage(ASHA).replace(`Passport No.\n${ASHA.number}`, ""),
    });
    await applyRow(h, await scan(h), "file-asha", h.ids.asha);
    await h
      .as("ops-head")
      .mutation(api.crm.travellers.update, { surname: "SHARMA", travellerId: h.ids.asha });
    expect((await open(h)).warnings).toEqual(["number_unconfirmed"]);
  });

  test("and never because the same scan is applied again", async () => {
    const latest = await verified();
    const { h } = latest;
    const [before, second] = await Promise.all([passportOf(h, h.ids.asha), scan(h)]);
    await applyRow(h, second, "file-asha", h.ids.asha);
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
  });
});

describe("the scan in Google Drive that the details came from", () => {
  /** Asha's details applied from a scan, still unchecked. */
  async function applied() {
    const latest = await scanned();
    await applyRow(latest.h, latest, "file-asha", latest.h.ids.asha);
    vi.setSystemTime(Date.now() + 1000);
    return latest;
  }

  test("opens with them, and stays through a decision and a new name", async () => {
    const { h } = await applied();
    expect(await open(h)).toMatchObject({ driveFileId: "file-asha", hasScan: false });
    await decide(h, { decision: "correction_required", reason: "other" });
    expect(await open(h)).toMatchObject({ driveFileId: "file-asha" });
    // The reviewer may correct every field: it is still the scan they compared them with.
    const corrected = { ...ASHA_FIELDS, number: ROHIT.number };
    await decide(h, { fields: corrected });
    expect(await open(h)).toMatchObject({ driveFileId: "file-asha", status: "verified" });
    await h
      .as("ops-head")
      .mutation(api.crm.travellers.update, { surname: "SHARMA", travellerId: h.ids.asha });
    expect(await open(h)).toMatchObject({ driveFileId: "file-asha", status: "pending" });
    // A sheet that repeats the details replaces nothing.
    await importRow(h, corrected);
    expect(await open(h)).toMatchObject({ driveFileId: "file-asha" });
  });

  test("gives way to a scan stored in the CRM", async () => {
    const latest = await scanned();
    const { h } = latest;
    await upload(h, h.ids.asha);
    await applyRow(h, latest, "file-asha", h.ids.asha);
    expect(await open(h)).toMatchObject({
      driveFileId: null,
      fields: ASHA_FIELDS,
      hasScan: true,
    });
    const { h: later } = await applied();
    await upload(later, later.ids.asha);
    expect(await open(later)).toMatchObject({
      driveFileId: null,
      fields: ASHA_FIELDS,
      hasScan: true,
    });
  });

  test("is not there for details that came another way", async () => {
    const latest = await scanned();
    const { h } = latest;
    expect(await open(h)).toMatchObject({ driveFileId: null });
    await importRow(h, ASHA_FIELDS);
    expect(await open(h)).toMatchObject({ driveFileId: null });
    // The scan keeps the stored details, so its file is not what they came from.
    await applyRow(h, latest, "file-asha", h.ids.asha);
    expect(await open(h)).toMatchObject({ driveFileId: null });
  });

  test.each([
    [
      "a sheet brings other details",
      (h: Harness) => importRow(h, { ...ASHA_FIELDS, number: ROHIT.number }),
    ],
    [
      "a new scan is uploaded with other details",
      (h: Harness) => upload(h, h.ids.asha, { number: ROHIT.number }),
    ],
    [
      "the scan is deleted",
      (h: Harness) =>
        h
          .as("ops-head")
          .action(api.crm.passportActions.removePassport, { travellerId: h.ids.asha }),
    ],
  ])("goes when %s", async (_when, change) => {
    const { h } = await applied();
    await change(h);
    expect(JSON.stringify(await rowsOf(h, "passportDetails"))).not.toContain("file-asha");
    expect(await open(h)).toMatchObject({ driveFileId: null });
  });

  test("is told by the opened check alone: no list row, sheet, record of access or error", async () => {
    const { h } = await applied();
    const { revision } = await open(h);
    await decide(h);
    const errors = await Promise.all(
      [
        decide(h, { revision }),
        decide(h, { fields: {} }),
        open(h, "tm"),
        open(h, "external"),
        open(h, "accounts"),
      ].map((refused) => refused.then(() => "not refused", String))
    );
    expect(errors).not.toContain("not refused");
    const admin = h.as("admin");
    const access = await admin.query(api.crm.staff.getMyPortalAccess, {});
    if (!access) {
      throw new Error("expected access");
    }
    const paginationOpts = { cursor: null, numItems: 50 };
    const told = await Promise.all([
      admin.query(api.crm.travellers.listPage, { jobCardId: h.ids.jobA, paginationOpts }),
      admin.query(api.crm.travellers.getListRow, { travellerId: h.ids.asha }),
      admin.query(api.crm.passport.getPassportMetadata, { travellerId: h.ids.asha }),
      h.t.query(internal.crm.imports.getPassengerExportSourcePage, {
        access,
        exportKind: "passport",
        jobCardId: h.ids.jobA,
        paginationOpts,
        verifiedPassportsOnly: false,
      }),
    ]);
    expect(told[0].page.map((row) => row.id)).toContain(h.ids.asha);
    expect(told[3].page).toHaveLength(2);
    // Apart from the details and the scan's own rows, nothing stored or scheduled holds it.
    await h.t.run(async (ctx) => {
      const own = [
        ...(await ctx.db.query("passportDetails").collect()),
        ...(await ctx.db.query("passportNameScanResults").collect()),
      ];
      expect(JSON.stringify(own).split("file-asha")).toHaveLength(3);
      await Promise.all(own.map(({ _id }) => ctx.db.delete(_id)));
    });
    expect(JSON.stringify([errors, told, await everythingStored(h)])).not.toContain("file-asha");
  });
});

describe("the passport number hash", () => {
  test("is the same from an upload, an import, a scan and a check", async () => {
    const hashOf = async (h: Harness) => (await passportOf(h, h.ids.asha))?.row.passportNumberHash;
    const uploaded = await seed();
    await upload(uploaded, uploaded.ids.asha, { number: ` ${ASHA.number.toLowerCase()} ` });
    const imported = await seed();
    await importRow(imported, { number: ASHA.number });
    const { h: checked } = await verified();
    expect(await Promise.all([uploaded, imported, checked].map(hashOf))).toEqual([
      hash(ASHA.number),
      hash(ASHA.number),
      hash(ASHA.number),
    ]);
  });
});

describe("the traveller list", () => {
  type Status = PassportCheckDecision | "pending";
  const list = async (h: Harness, who: StaffKey, passportCheckStatus?: Status) =>
    (
      await h.as(who).query(api.crm.travellers.listPage, {
        jobCardId: h.ids.jobA,
        paginationOpts: { cursor: null, numItems: 50 },
        passportCheckStatus,
      })
    ).page.map((row) => [row.fullName, row.passportCheckStatus]);

  test("shows and filters the check", async () => {
    const { h } = await verified();
    await decide(h, {
      decision: "correction_required",
      fields: { number: ROHIT.number },
      reason: "page_missing",
      travellerId: h.ids.rohit,
    });
    const rows = await list(h, "ops-head");
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        ["ASHA KIRAN VERMA", "verified"],
        ["Rohit Verma", "correction_required"],
      ])
    );
    expect(await list(h, "ops-head", "verified")).toEqual([["ASHA KIRAN VERMA", "verified"]]);
    expect(await list(h, "ops-head", "pending")).toEqual([]);
    await upload(h, h.ids.asha);
    expect(await list(h, "ops-head", "pending")).toEqual([["ASHA KIRAN VERMA", "pending"]]);
    expect(await list(h, "ops-head", "correction_required")).toEqual([
      ["Rohit Verma", "correction_required"],
    ]);
  });

  /** Asha's page applied from Google Drive, its expiry date not printed and failing its check digit. */
  async function appliedWithoutExpiry() {
    const h = await seed();
    await connect(h);
    fake.addFile(FOLDER, {
      id: "file-asha",
      mimeType: "image/jpeg",
      name: "asha.jpg",
      ocrText: dataPage(ASHA)
        .replace(`\nDate of Expiry\n${printedDate(ASHA.expiry)}`, "")
        .replace("330101", "330102"),
    });
    const latest = await scan(h);
    expect(latest.row("file-asha").detailsRead).toContain("number");
    expect(latest.row("file-asha").detailsRead).not.toContain("expiryDate");
    await applyRow(h, latest, "file-asha", h.ids.asha);
    // Rohit's passport came in on paper, and nobody has read it.
    await h.as("ops-head").mutation(api.crm.travellers.update, {
      passportStatus: "Received",
      travellerId: h.ids.rohit,
    });
    return h;
  }
  const byName = async (...asked: Parameters<typeof list>) =>
    Object.fromEntries(await list(...asked));

  test("tells details saved without an expiry date from a passport marked Received by hand", async () => {
    const h = await appliedWithoutExpiry();
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({ passportStatus: "Received" });
    expect(await byName(h, "ops-head")).toEqual({
      "ASHA KIRAN VERMA": "pending",
      "Rohit Verma": "none",
    });
    expect(await byName(h, "ops-head", "pending")).toEqual({ "ASHA KIRAN VERMA": "pending" });
    // Neither has a scan here nor an expiry date: only the answer tells them apart.
    const page = await h.as("ops-head").query(api.crm.travellers.listPage, {
      jobCardId: h.ids.jobA,
      paginationOpts: { cursor: null, numItems: 50 },
    });
    expect(page.page.map((row) => [row.hasPassportScan, row.passportExpiryDate])).toEqual([
      [false, ""],
      [false, ""],
    ]);
  });

  test("says pending again after a new name, and nothing once the passport is deleted", async () => {
    const h = await appliedWithoutExpiry();
    await decide(h, { fields: ASHA_FIELDS });
    await h
      .as("ops-head")
      .mutation(api.crm.travellers.update, { surname: "SHARMA", travellerId: h.ids.asha });
    expect(Object.values(await byName(h, "ops-head", "pending"))).toEqual(["pending"]);
    await h
      .as("ops-head")
      .action(api.crm.passportActions.removePassport, { travellerId: h.ids.asha });
    expect(await byName(h, "ops-head", "pending")).toEqual({});
    expect(Object.values(await byName(h, "ops-head"))).toEqual(["none", "none"]);
  });

  test("answers for a row from before it was told as the list did then", async () => {
    const h = await appliedWithoutExpiry();
    const asBefore = async (row: { hasPassportScan?: boolean; passportExpiryDate?: string }) => {
      await h.t.run((ctx) =>
        ctx.db.patch("travellers", h.ids.asha, {
          hasPassportScan: false,
          passportCheckStatus: undefined,
          passportExpiryDate: undefined,
          ...row,
        })
      );
      const [all, pending] = await Promise.all([
        byName(h, "ops-head"),
        byName(h, "ops-head", "pending"),
      ]);
      return [all["ASHA KIRAN VERMA"], pending];
    };
    const waiting = ["pending", { "ASHA KIRAN VERMA": "pending" }];
    expect(await asBefore({ hasPassportScan: true })).toEqual(waiting);
    expect(await asBefore({ passportExpiryDate: ASHA.expiry })).toEqual(waiting);
    expect(await asBefore({ passportExpiryDate: "" })).toEqual(["none", {}]);
    expect(await asBefore({})).toEqual(["none", {}]);
  });

  test("tells a tour manager nothing, by value or by filter", async () => {
    const { h } = await verified();
    await assign(h, "tm");
    const rows = await list(h, "tm");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(([, status]) => status === "")).toBe(true);
    await expect(list(h, "tm", "verified")).rejects.toThrow("FORBIDDEN");
    // Operations elsewhere, Tour Manager here: no status on this Job Card, so no match either.
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.ids.staffIds.tm, { roles: ["Operations", "Tour Manager"] })
    );
    expect((await list(h, "tm")).every(([, status]) => status === "")).toBe(true);
    expect(await list(h, "tm", "verified")).toEqual([]);
    expect(await list(h, "tm", "pending")).toEqual([]);
  });
});

describe("only the two dates", () => {
  const WRONG = { ...ASHA_FIELDS, expiryDate: "1933-01-01" };
  const RIGHT = { expiryDate: "2033-01-01", issueDate: "2023-01-02" };
  /** Asha's passport with an end that cannot be right, and the revision somebody opened. */
  async function wrongDates(h: Harness, fields: PassportFields = WRONG) {
    const { dateOfBirth, expiryDate, nationality, number } = fields;
    await upload(h, h.ids.asha, { dateOfBirth, expiryDate, nationality, number });
    // The rest as a sheet or a check before saved it.
    await h.t.run(async (ctx) => {
      const details = await passportDetailsOf(ctx, h.ids.asha);
      if (details) {
        await ctx.db.patch("passportDetails", details._id, {
          encryptedPayload: encryptPassportFields(fields),
        });
      }
    });
    return (await open(h)).revision;
  }
  /** The same, with all that was stored before anybody saved. */
  const storedWrong = (h: Harness) =>
    wrongDates(h).then(async (revision) => ({
      before: await passportOf(h, h.ids.asha),
      revision,
    }));
  const save = (
    h: Harness,
    revision: number,
    dates: { expiryDate: string; issueDate: string } = RIGHT,
    who: StaffKey = "ops-head"
  ) =>
    h.as(who).action(api.crm.passportCheckActions.savePassportDates, {
      ...dates,
      revision,
      travellerId: h.ids.asha,
    });
  const history = async (h: Harness) =>
    (await rowsOf(h, "activityLogs")).filter((log) => log.action === "passport_dates_corrected");

  test("are saved with everything else as it was, and the traveller and the trip follow", async () => {
    const h = await seed();
    const { before, revision } = await storedWrong(h);
    const { after, saved } = await save(h, revision).then(async (answer) => ({
      after: await passportOf(h, h.ids.asha),
      saved: answer,
    }));
    expect(after?.fields).toEqual({ ...WRONG, ...RIGHT });
    expect(after?.row).toMatchObject({
      checkRevision: saved.revision,
      expiryDate: RIGHT.expiryDate,
      lastFour: before?.row.lastFour,
      passportNumberHash: before?.row.passportNumberHash,
      storageId: before?.row.storageId,
    });
    expect(after?.row.checkStatus).toBeUndefined();
    expect(await travellerOf(h, h.ids.asha)).toMatchObject({
      passportCheckStatus: "pending",
      passportExpiryDate: RIGHT.expiryDate,
      passportStatus: "Received",
    });
    const counts = await rowsOf(h, "tripCounts");
    expect(counts.flatMap(({ nearExpiries }) => nearExpiries ?? [])).not.toContain(
      WRONG.expiryDate
    );
  });

  test("the history says who changed which of the two, and no date", async () => {
    const h = await seed();
    await save(h, await wrongDates(h));
    const [entry, ...others] = await history(h);
    expect(others).toEqual([]);
    expect(entry).toMatchObject({
      actorId: expect.anything(),
      entityId: h.ids.asha,
      entityType: "passport",
      message: "Passport expiry date corrected",
    });
    await save(h, (await open(h)).revision, { expiryDate: "2034-01-01", issueDate: "2024-01-02" });
    expect((await history(h))[1]?.message).toBe("Passport issue date and expiry date corrected");
    expect(JSON.stringify(await history(h))).not.toMatch(/\d{4}-\d{2}-\d{2}|Z1234567|Asha|ASHA/);
  });

  test.each([
    ["waiting to be compared", "pending", "pending"],
    ["to correct", "correction_required", "correction_required"],
    ["verified", "verified", "pending"],
  ] as const)("a passport that is %s: %s becomes %s", async (_what, from, to) => {
    const h = await seed();
    await wrongDates(h, from === "verified" ? ASHA_FIELDS : WRONG);
    if (from === "verified") {
      await decide(h);
    } else if (from === "correction_required") {
      await decide(h, { decision: from, fields: WRONG, reason: "scan_unclear" });
    }
    const { checkedAt, revision } = await open(h);
    await save(h, revision, { ...RIGHT, expiryDate: "2033-01-03" });
    const now = await open(h);
    expect(now.status).toBe(to);
    expect((await travellerOf(h, h.ids.asha))?.passportCheckStatus).toBe(to);
    // Who sent it back to be corrected, and why, stays.
    expect([now.checkedAt, now.reason]).toEqual(
      to === "correction_required" ? [checkedAt, "scan_unclear"] : [null, null]
    );
  });

  test("a colleague in between: nothing is written, and the newer dates stay", async () => {
    const h = await seed();
    const revision = await wrongDates(h);
    await save(h, revision, { ...RIGHT, expiryDate: "2033-01-05" }, "admin");
    const before = await passportOf(h, h.ids.asha);
    await expect(save(h, revision)).rejects.toThrow("This passport changed while you were");
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
    expect(await history(h)).toHaveLength(1);
  });

  test("two at the same moment: one is saved, the other is told", async () => {
    const h = await seed();
    const revision = await wrongDates(h);
    const answers = await Promise.allSettled([
      save(h, revision),
      save(h, revision, { ...RIGHT, expiryDate: "2033-01-05" }, "admin"),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await history(h)).toHaveLength(1);
  });

  test("old and incomplete details keep what they have, in the words they have", async () => {
    const h = await seed();
    const old = { expiryDate: "1933-01-01", nationality: "indian", number: "z 123-4567" };
    const revision = await wrongDates(h, old);
    await save(h, revision, { expiryDate: "2033-01-01", issueDate: "" });
    expect((await passportOf(h, h.ids.asha))?.fields).toEqual({ ...old, expiryDate: "2033-01-01" });
    await expect(
      save(h, (await open(h)).revision, { expiryDate: "2033-01-01", issueDate: "" })
    ).rejects.toThrow("These dates are saved already");
  });

  test("details that cannot be opened, or are not there, are refused with what to do", async () => {
    const h = await seed();
    const todo = "Open the whole passport check and type the details there.";
    await expect(save(h, 0)).rejects.toThrow(todo);
    await wrongDates(h);
    await h.t.run(async (ctx) => {
      const details = await passportDetailsOf(ctx, h.ids.asha);
      if (details) {
        await ctx.db.patch("passportDetails", details._id, { encryptedPayload: "a:b:c" });
      }
    });
    const before = await rowsOf(h, "passportDetails");
    await expect(save(h, (await open(h)).revision)).rejects.toThrow(todo);
    expect(await rowsOf(h, "passportDetails")).toEqual(before);
  });

  test("dates that are still wrong are refused, without a date in the refusal", async () => {
    const h = await seed();
    const { before, revision } = await storedWrong(h);
    for (const dates of [
      { ...RIGHT, expiryDate: "1933-01-01" },
      { ...RIGHT, expiryDate: "2023-01-01" },
      { ...RIGHT, expiryDate: "2033-02-31" },
      { ...RIGHT, issueDate: "" },
      { ...RIGHT, issueDate: "2031-01-01" },
    ]) {
      const refusal = await save(h, revision, dates).then(String, String);
      expect(refusal).toContain("Error");
      expect(refusal).not.toMatch(/\d{4}-\d{2}|19\d\d|20\d\d/);
    }
    expect(await passportOf(h, h.ids.asha)).toEqual(before);
  });

  // Every role there is, by name, beside the people above who are bound to a trip or come from outside.
  const MEMBERS = [true, false].flatMap((isOwner) =>
    [...STAFF_KEYS, ...ALL_ROLES].map((who) => [who, isOwner] as const)
  );
  test.each(MEMBERS)(
    "%s, owns the trip: %s, may do it exactly as before",
    async (member, isOwner) => {
      const role = ALL_ROLES.find((one) => one === member);
      const who = STAFF_KEYS.find((one) => one === member) ?? "operations";
      const answerOf = async (way: "dates" | "decision") => {
        const h = await seed();
        const revision = await wrongDates(h);
        await assign(h, "tm");
        if (role) {
          await h.t.run((ctx) =>
            ctx.db.patch("staffUsers", h.ids.staffIds.operations, { roles: [role] })
          );
        }
        if (!isOwner) {
          await h.t.run((ctx) =>
            ctx.db.patch("jobCards", h.ids.jobA, { operationsOwnerId: undefined })
          );
        }
        const work =
          way === "dates"
            ? save(h, revision, RIGHT, who)
            : decide(h, {
                decision: "correction_required",
                fields: { ...WRONG, ...RIGHT },
                reason: "other",
                who,
              });
        return await work.then(
          () => "saved",
          (error: Error) => error.message
        );
      };
      const [before, now] = await Promise.all([answerOf("decision"), answerOf("dates")]);
      expect(now).toBe(before);
      expect(["saved", "FORBIDDEN"].some((word) => now.includes(word))).toBe(true);
    }
  );

  // The action checks first. Whoever it lets in can have lost the right, or the passport, by the save.
  test("the steps inside ask again who it is and which passport", async () => {
    const h = await seed();
    const { before, revision } = await storedWrong(h);
    const travellerId = h.ids.asha;
    const encryptedPayload = encryptPassportFields({ ...WRONG, ...RIGHT });
    const steps = (who: StaffKey, seen: number) => [
      h.as(who).query(internal.crm.passportCheck.detailsForDates, { revision: seen, travellerId }),
      h.as(who).mutation(internal.crm.passportCheck.recordPassportDates, {
        encryptedPayload,
        revision: seen,
        travellerId,
      }),
      h.as(who).mutation(internal.crm.passportCheck.recordNewPassport, {
        encryptedPayload,
        revision: seen,
        travellerId,
      }),
    ];
    for (const [who, seen, refusal] of [
      ["accounts", revision, "FORBIDDEN"],
      ["ops-head", revision - 1, "This passport changed while you were"],
    ] as const) {
      const answers = await Promise.allSettled(steps(who, seen));
      expect(answers.map((answer) => String("reason" in answer && answer.reason))).toEqual(
        answers.map(() => expect.stringContaining(refusal))
      );
    }
    expect(await passportOf(h, travellerId)).toEqual(before);
    expect(await history(h)).toEqual([]);
  });

  test("no date, number or name reaches a log or a scheduled call", async () => {
    const logs = (["log", "error", "warn"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    );
    const h = await seed();
    const revision = await wrongDates(h, { ...WRONG, expiryDate: "1933-01-02" });
    await save(h, revision);
    await save(h, revision).catch(() => undefined);
    const stored = (await everythingStored(h)).replaceAll(`"${ASHA.expiry}"`, "");
    const said = `${stored}${JSON.stringify(logs.flatMap((spy) => spy.mock.calls))}`;
    for (const secret of PLAINTEXT) {
      expect(said).not.toContain(secret);
    }
  });
});

describe("no plaintext", () => {
  test("a scan, an apply and a check leave no passport detail in any table, scheduled call or log", async () => {
    const logs = (["log", "error", "warn"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    );
    const latest = await scanned();
    const { h } = latest;
    const scannedOnly = await everythingStored(h);
    expect(await applyRow(h, latest, "file-asha", h.ids.asha)).toMatchObject({ details: "saved" });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    await open(h);
    await decide(h);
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

describe("31 February on a passport", () => {
  const UNREAL = { expiryDate: "2031-02-31" };
  const REFUSED = "Expiry Date is not a real date";

  test("is refused beside an upload, and in a correction", async () => {
    const { h } = await verified();
    await expect(upload(h, h.ids.asha, UNREAL)).rejects.toThrow(REFUSED);
    await expect(
      decide(h, {
        decision: "correction_required",
        fields: { ...UNREAL, number: ROHIT.number },
        reason: "passport_expired",
      })
    ).rejects.toThrow(REFUSED);
  });

  test("saved before that, it stays in a correction and cannot be verified", async () => {
    const { h } = await verified();
    await h.t.run(async (ctx) => {
      const [record] = await ctx.db.query("passportDetails").collect();
      await ctx.db.patch("passportDetails", record._id, {
        encryptedPayload: encryptPassportFields({ ...UNREAL, number: ROHIT.number }),
      });
    });
    const fields = { ...UNREAL, number: ROHIT.number };
    await expect(decide(h, { fields })).rejects.toThrow();
    const kept = await decide(h, {
      decision: "correction_required",
      fields,
      reason: "passport_expired",
    });
    expect(kept.status).toBe("correction_required");
  });
});
