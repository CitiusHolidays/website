import { convexTest } from "convex-test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeGoogleDrive } from "../../test-helpers/fakeGoogleDrive";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { mrzCheckDigit } from "./lib/passportNameExtraction";
import { PASSPORT_NAME_SCAN_RETENTION_MS } from "./passportNameScanValidators";

// Synthetic data only: made-up names, document numbers and dates; no real passport.
const ISSUER = "https://passport-name-scan.test";
const FOLDER = "folderAAAAAAAAAAAAAA";
const FOLDER_B = "folderBBBBBBBBBBBBBB";
const FOLDER_LINK = `https://drive.google.com/drive/folders/${FOLDER}?usp=sharing`;
const RELEASE_TARGET = {
  expectedTargetDeployment: "local-convex",
  expectedTargetEnvironment: "development",
  expectedTargetRevision: "working-tree",
} as const;
const DOCUMENT_NUMBER = "Z1234567";
const BIRTH = "900101";
const EXPIRY = "330101";

function pad(value: string, length: number) {
  return (value + "<".repeat(length)).slice(0, length);
}

function syntheticMrz(name: string) {
  const doc = pad(DOCUMENT_NUMBER, 9);
  const optional = pad("", 14);
  const docField = `${doc}${mrzCheckDigit(doc)}`;
  const birthField = `${BIRTH}${mrzCheckDigit(BIRTH)}`;
  const expiryField = `${EXPIRY}${mrzCheckDigit(EXPIRY)}`;
  const optionalField = `${optional}${mrzCheckDigit(optional)}`;
  const composite = mrzCheckDigit(`${docField}${birthField}${expiryField}${optionalField}`);
  return [
    "REPUBLIC OF INDIA",
    pad(`P<IND${name}`, 44),
    `${docField}IND${birthField}F${expiryField}${optionalField}${composite}`,
  ].join("\n");
}

const staff = {
  accounts: { roles: ["Accounts"] },
  admin: { roles: ["Admin"] },
  external: { roles: ["Operations Head"] },
  operations: { roles: ["Operations"] },
  "ops-head": { roles: ["Operations Head"] },
  tm: { roles: ["Tour Manager"] },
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
  vi.useFakeTimers();
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "synthetic-client-id");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
  vi.stubEnv("SITE_URL", "https://crm.citius.test");
  fake = createFakeGoogleDrive();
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
        email: `${key}@passport-name-scan.test`,
        emailNormalized: `${key}@passport-name-scan.test`,
        name: `Synthetic ${key}`,
        roles: [...staff[key].roles],
        updatedAt: now,
      });
    }
    const profileId = await ctx.db.insert("externalTourManagerProfiles", {
      active: true,
      createdAt: now,
      createdBy: "synthetic",
      destinations: [],
      email: "external@passport-name-scan.test",
      emailNormalized: "external@passport-name-scan.test",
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
        destination: "Bali",
        jobCode,
        operationsOwnerId: staffIds.operations,
        queryType: "MICE",
        status: "Ready for Departure",
        travelEndDate: "2027-01-12",
        travelStartDate: "2027-01-10",
        updatedAt: now,
      });
    const jobA = await job("JC-SCAN-A");
    const jobB = await job("JC-SCAN-B");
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
      email: `${key}@passport-name-scan.test`,
      issuer: ISSUER,
      subject: key,
      tokenIdentifier: `${ISSUER}|${key}`,
    });
  return { as, ids, t };
}

type Harness = Awaited<ReturnType<typeof seed>>;

async function startOAuth(h: Harness, who: StaffKey = "admin") {
  const { authorizationUrl } = await h
    .as(who)
    .action(api.crm.googleDriveConnectionActions.startConnection, {});
  return new URL(authorizationUrl).searchParams.get("state") ?? "";
}

async function connect(h: Harness) {
  const state = await startOAuth(h);
  const outcome = await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
    code: "good-code",
    state,
  });
  expect(outcome).toBe("connected");
}

function addStandardFolder() {
  fake.addFolder(FOLDER);
  fake.addFile(FOLDER, {
    id: "file-asha",
    mimeType: "image/jpeg",
    name: "asha.jpg",
    ocrText: syntheticMrz("VERMA<<ASHA<KIRAN"),
  });
  fake.addFile(FOLDER, {
    behavior: "copy_denied",
    id: "file-rohit",
    mimeType: "image/png",
    name: "rohit.png",
    ocrText: "Surname\nVERMA\nGiven Name(s)\nROHIT",
  });
  fake.addFile(FOLDER, {
    id: "file-notes",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    name: "notes.docx",
  });
  fake.addFile(FOLDER, {
    behavior: "too_large",
    id: "file-big",
    mimeType: "image/png",
    name: "big.png",
  });
  fake.addFile(FOLDER, {
    id: "file-blank",
    mimeType: "application/pdf",
    name: "blank.pdf",
    ocrText: "x",
  });
  fake.addFile(FOLDER, {
    behavior: "export_fails",
    id: "file-broken",
    mimeType: "image/gif",
    name: "broken.gif",
  });
}

async function latest(h: Harness, who: StaffKey = "ops-head") {
  const scan = await h.as(who).query(api.crm.passportNameScans.getLatestScan, {
    jobCardId: h.ids.jobA,
  });
  if (!scan) {
    throw new Error("expected a scan");
  }
  const byFile = Object.fromEntries(scan.results.map((row) => [row.fileLabel, row]));
  return { ...scan, byFile };
}

async function runScan(
  h: Harness,
  folder = FOLDER_LINK,
  who: StaffKey = "ops-head",
  jobCardId: Id<"jobCards"> = h.ids.jobA
) {
  const { runId } = await h.as(who).mutation(api.crm.passportNameScans.startScan, {
    folder,
    jobCardId,
  });
  await h.t.finishAllScheduledFunctions(vi.runAllTimers);
  return runId;
}

/** Runs only the scheduled work already due (the listing), leaving later batches pending. */
async function runListingOnly(h: Harness) {
  vi.runOnlyPendingTimers();
  await h.t.finishInProgressScheduledFunctions();
}

async function connectionRows(h: Harness) {
  return await h.t.run((ctx) => ctx.db.query("googleDriveConnections").collect());
}

async function maintain(h: Harness) {
  await h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
}

describe("Google Drive connection", () => {
  test("an Admin connects; the refresh token is stored encrypted and never returned", async () => {
    const h = await seed();
    await connect(h);
    const status = await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {});
    expect(status).toMatchObject({
      accountEmail: "crm-drive@citius.example",
      connectedByName: "Synthetic admin",
      state: "connected",
    });
    expect(JSON.stringify(status)).not.toContain("fake-refresh-token");
    const [row] = await h.t.run((ctx) => ctx.db.query("googleDriveConnections").collect());
    expect(row.encryptedRefreshToken).not.toContain("fake-refresh-token");
    expect(Buffer.from(row.encryptedRefreshToken, "base64").toString("utf8")).not.toContain(
      "fake-refresh-token"
    );
    // The OAuth state row is gone once used.
    expect(await h.t.run((ctx) => ctx.db.query("googleDriveOAuthStates").collect())).toEqual([]);
  });

  test("a state works once", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    const complete = () =>
      h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
        code: "good-code",
        state,
      });
    expect(await complete()).toBe("connected");
    expect(await complete()).toBe("forbidden");
  });

  test("a state expires after ten minutes", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    expect(
      await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
        code: "good-code",
        state,
      })
    ).toBe("expired");
    expect(await h.t.run((ctx) => ctx.db.query("googleDriveConnections").collect())).toEqual([]);
  });

  test("a state is refused when the Admin who started it no longer holds Admin", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.ids.staffIds.admin, { roles: ["Operations Head"] })
    );
    expect(
      await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
        code: "good-code",
        state,
      })
    ).toBe("forbidden");
    expect(fake.calls.some((call) => call.includes("/token"))).toBe(false);
  });

  test("an unknown state never reaches Google", async () => {
    const h = await seed();
    expect(
      await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
        code: "good-code",
        state: "made-up-state",
      })
    ).toBe("forbidden");
    expect(fake.calls).toEqual([]);
  });

  test("only an exact Admin starts, reads or removes the connection", async () => {
    const h = await seed();
    for (const who of ["ops-head", "operations", "tm", "external", "accounts"] as const) {
      await expect(startOAuth(h, who)).rejects.toThrow("FORBIDDEN");
      await expect(
        h.as(who).query(api.crm.googleDriveConnection.getConnectionStatus, {})
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        h.as(who).action(api.crm.googleDriveConnectionActions.disconnect, {})
      ).rejects.toThrow("FORBIDDEN");
    }
  });

  test("reports not configured, without crashing, when the client env vars are missing", async () => {
    const h = await seed();
    vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "");
    expect(
      await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})
    ).toEqual({ pendingRevocations: 0, state: "not_configured" });
    await expect(startOAuth(h)).rejects.toThrow("not set up");
    expect(
      await h.as("ops-head").query(api.crm.passportNameScans.getScanAvailability, {
        jobCardId: h.ids.jobA,
      })
    ).toMatchObject({ connection: "not_configured" });
  });

  test("reports not configured, and refuses to start, when ENCRYPTION_KEY is missing", async () => {
    const h = await seed();
    vi.stubEnv("ENCRYPTION_KEY", "");
    expect(
      await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})
    ).toEqual({ pendingRevocations: 0, state: "not_configured" });
    await expect(startOAuth(h)).rejects.toThrow("not set up");
    expect(
      await h.as("ops-head").query(api.crm.passportNameScans.getScanAvailability, {
        jobCardId: h.ids.jobA,
      })
    ).toMatchObject({ connection: "not_configured" });
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("not set up");
  });

  test("the callback route redirects to Settings with a content-free outcome", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    const response = await h.t.fetch(
      `/google-drive/oauth/callback?state=${encodeURIComponent(state)}&code=good-code`,
      { method: "GET" }
    );
    expect(response.status).toBe(303);
    const location = response.headers.get("Location") ?? "";
    expect(location).toBe(
      "https://crm.citius.test/portal/settings?tab=integrations&googleDrive=connected"
    );
    expect(location).not.toContain(state);
    const denied = await h.t.fetch(
      `/google-drive/oauth/callback?state=${encodeURIComponent(await startOAuth(h))}&error=access_denied`,
      { method: "GET" }
    );
    expect(denied.headers.get("Location")).toContain("googleDrive=denied");
  });

  test("disconnect revokes the grant at Google and deletes the connection", async () => {
    const h = await seed();
    await connect(h);
    expect(await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})).toEqual(
      { revoked: true }
    );
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(
      await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})
    ).toEqual({ pendingRevocations: 0, state: "not_connected" });
  });
});

describe("Google Drive connection lifecycle", () => {
  test("a failed revoke keeps the grant, blocks scans, and is retried until Google confirms", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    fake.state.revokeFails = true;
    expect(await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})).toEqual(
      { revoked: false }
    );
    const [pending] = await connectionRows(h);
    expect(pending).toMatchObject({ revokeAttempts: 1, status: "revoke_pending" });
    expect(pending.encryptedRefreshToken).not.toContain("fake-refresh-token");
    expect(
      await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})
    ).toMatchObject({ revokeAttempts: 1, state: "revoke_pending" });
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("being disconnected");

    fake.state.revokeFails = false;
    expect(
      await h.as("admin").action(api.crm.googleDriveConnectionActions.retryRevocations, {})
    ).toEqual({ attempted: 1, revoked: 1 });
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await connectionRows(h)).toEqual([]);
  });

  test("the maintenance job retries a pending revoke after its backoff", async () => {
    const h = await seed();
    await connect(h);
    fake.state.revokeFails = true;
    await h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
    fake.state.revokeFails = false;
    await maintain(h);
    expect(await connectionRows(h)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await maintain(h);
    expect(await connectionRows(h)).toEqual([]);
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
  });

  test("only an exact Admin retries revokes", async () => {
    const h = await seed();
    for (const who of ["ops-head", "operations", "tm", "external", "accounts"] as const) {
      await expect(
        h.as(who).action(api.crm.googleDriveConnectionActions.retryRevocations, {})
      ).rejects.toThrow("FORBIDDEN");
    }
  });

  test("a sign-in finished after the connection changed is refused and its grant revoked", async () => {
    const h = await seed();
    const staleState = await startOAuth(h);
    await connect(h);
    fake.state.accountEmail = "other-drive@citius.example";
    expect(
      await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
        code: "good-code",
        state: staleState,
      })
    ).toBe("superseded");
    const [row] = await connectionRows(h);
    expect(row).toMatchObject({ accountEmail: "crm-drive@citius.example", revision: 1 });
    expect(fake.state.revoked).toEqual(["fake-refresh-token-2"]);
  });

  test("a refused grant Google does not confirm revoking is queued and retried", async () => {
    const h = await seed();
    const staleState = await startOAuth(h);
    await connect(h);
    fake.state.accountEmail = "other-drive@citius.example";
    fake.state.revokeFails = true;
    await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
      code: "good-code",
      state: staleState,
    });
    const [queued] = await h.t.run((ctx) => ctx.db.query("googleDriveRevocations").collect());
    expect(queued).toMatchObject({
      accountEmail: "other-drive@citius.example",
      reason: "refused_grant",
    });
    expect(queued.encryptedRefreshToken).not.toContain("fake-refresh-token");
    fake.state.revokeFails = false;
    await maintain(h);
    expect(fake.state.revoked).toEqual(["fake-refresh-token-2"]);
    expect(await h.t.run((ctx) => ctx.db.query("googleDriveRevocations").collect())).toEqual([]);
  });

  test("the save re-checks that the starting Admin is still an active exact Admin", async () => {
    const h = await seed();
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.ids.staffIds.admin, { roles: ["Operations Head"] })
    );
    expect(
      await h.t.mutation(internal.crm.googleDriveConnection.saveConnection, {
        accountEmail: "crm-drive@citius.example",
        encryptedRefreshToken: "synthetic-ciphertext",
        scopes: [],
        staffId: h.ids.staffIds.admin,
      })
    ).toEqual({ reason: "admin_changed", revokeFreshGrant: true, saved: false });
    expect(await connectionRows(h)).toEqual([]);
  });

  test("replacing the account queues the old grant; reconnecting the same account keeps it", async () => {
    const h = await seed();
    await connect(h);
    await connect(h);
    // Same account: revoking the old token would revoke the new grant too.
    expect(fake.state.revoked).toEqual([]);
    fake.state.accountEmail = "other-drive@citius.example";
    await connect(h);
    expect(await h.t.run((ctx) => ctx.db.query("googleDriveRevocations").collect())).toMatchObject([
      { accountEmail: "crm-drive@citius.example", reason: "replaced" },
    ]);
    await maintain(h);
    expect(fake.state.revoked).toEqual(["fake-refresh-token-2"]);
    const [row] = await connectionRows(h);
    expect(row).toMatchObject({ accountEmail: "other-drive@citius.example", revision: 3 });
  });

  test("invalid_grant marks only the connection revision that failed", async () => {
    const h = await seed();
    await connect(h);
    const [first] = await connectionRows(h);
    await connect(h);
    await h.t.mutation(internal.crm.googleDriveConnection.markNeedsReconnect, {
      connectionId: first._id,
      revision: first.revision,
    });
    expect(await connectionRows(h)).toMatchObject([{ revision: 2, status: "connected" }]);
  });
});

describe("scan authority", () => {
  test("refuses Tour Manager, external tour manager, and staff without manage:visa", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    for (const who of ["tm", "external", "accounts"] as const) {
      await expect(
        h.as(who).mutation(api.crm.passportNameScans.startScan, {
          folder: FOLDER_LINK,
          jobCardId: h.ids.jobA,
        })
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        h.as(who).query(api.crm.passportNameScans.getLatestScan, { jobCardId: h.ids.jobA })
      ).rejects.toThrow("FORBIDDEN");
      await expect(
        h.as(who).query(api.crm.passportNameScans.getScanAvailability, { jobCardId: h.ids.jobA })
      ).rejects.toThrow("FORBIDDEN");
    }
    expect(await h.t.run((ctx) => ctx.db.query("passportNameScanRuns").collect())).toEqual([]);
  });

  test("an Operations executive scans the Job Card they own", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await runScan(h, FOLDER_LINK, "operations");
    expect((await latest(h, "operations")).run.status).toBe("completed");
  });

  test("refuses a scan before the CRM Google account is connected", async () => {
    const h = await seed();
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("not connected");
  });

  test("refuses something that is not a Drive folder link", async () => {
    const h = await seed();
    await connect(h);
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: `https://drive.google.com/file/d/${FOLDER}/view`,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("folder link");
  });
});

describe("scan run", () => {
  test("reads names, records per-file failures, and stores names only", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const logs = [
      vi.spyOn(console, "log").mockImplementation(() => undefined),
      vi.spyOn(console, "error").mockImplementation(() => undefined),
      vi.spyOn(console, "warn").mockImplementation(() => undefined),
    ];
    await runScan(h);
    const scan = await latest(h);
    expect(scan.run).toMatchObject({
      failedFiles: 4,
      moreThanCap: false,
      namedFiles: 2,
      processedFiles: 6,
      status: "completed",
      totalFiles: 6,
    });
    expect(scan.byFile["asha.jpg"]).toMatchObject({
      givenNames: "ASHA KIRAN",
      mrzChecksumValid: true,
      ocrStatus: "done",
      reviewStatus: "pending",
      source: "mrz",
      suggestedTravellerId: h.ids.asha,
      surname: "VERMA",
      warnings: [],
    });
    expect(scan.byFile["rohit.png"]).toMatchObject({
      givenNames: "ROHIT",
      mrzChecksumValid: false,
      ocrStatus: "done",
      source: "visual",
      suggestedTravellerId: h.ids.rohit,
      surname: "VERMA",
    });
    expect(scan.byFile["notes.docx"]).toMatchObject({
      failureCode: "unsupported_type",
      ocrStatus: "failed",
    });
    expect(scan.byFile["big.png"]).toMatchObject({ failureCode: "too_large_for_drive_ocr" });
    expect(scan.byFile["blank.pdf"]).toMatchObject({ failureCode: "no_name_found" });
    expect(scan.byFile["broken.gif"]).toMatchObject({ failureCode: "google_unavailable" });
    // Every temporary Doc was deleted, including the one whose export failed.
    expect(fake.liveTempDocs()).toEqual([]);
    expect(Object.values(scan.byFile).some((row) => row.tempDocNotDeleted)).toBe(false);

    const stored = await h.t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("passportNameScanRuns").collect(),
        await ctx.db.query("passportNameScanResults").collect(),
      ])
    );
    for (const forbidden of [DOCUMENT_NUMBER, BIRTH, EXPIRY, "<", "REPUBLIC", "INDIA", "IND"]) {
      expect(stored).not.toContain(forbidden);
    }
    const logged = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
    for (const forbidden of [DOCUMENT_NUMBER, "VERMA", "ASHA", "ROHIT", "asha.jpg", "<<"]) {
      expect(logged).not.toContain(forbidden);
    }
  });

  test("re-scanning the same folder updates its rows instead of duplicating them", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const first = await runScan(h);
    const before = await latest(h);
    const copiesBefore = fake.calls.filter((call) => call.endsWith("/copy")).length;
    const second = await runScan(h);
    const after = await latest(h);
    expect(second).toBe(first);
    expect(after.results).toHaveLength(6);
    expect(after.byFile["asha.jpg"].id).toBe(before.byFile["asha.jpg"].id);
    // Only the supported files that failed are read again (big, blank, broken); the named files
    // and the unsupported one are not.
    const copiesAfter = fake.calls.filter((call) => call.endsWith("/copy")).length;
    expect(copiesAfter - copiesBefore).toBe(3);
    expect(await h.t.run((ctx) => ctx.db.query("passportNameScanRuns").collect())).toHaveLength(1);
  });

  test("allows one active run per Job Card", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    fake.addFolder(FOLDER_B);
    const start = (folder: string) =>
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder,
        jobCardId: h.ids.jobA,
      });
    const { runId } = await start(FOLDER_LINK);
    expect((await start(FOLDER)).runId).toBe(runId);
    await expect(start(FOLDER_B)).rejects.toThrow("already running");
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    await expect(start(FOLDER_B)).resolves.toBeDefined();
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("lists at most 300 files and says when the folder holds more", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    for (let index = 0; index < 301; index += 1) {
      fake.addFile(FOLDER, {
        id: `text-${String(index).padStart(3, "0")}`,
        mimeType: "text/plain",
        name: `note-${index}.txt`,
      });
    }
    await runScan(h);
    const scan = await latest(h);
    expect(scan.run).toMatchObject({ moreThanCap: true, status: "completed", totalFiles: 300 });
    expect(scan.results.every((row) => row.failureCode === "unsupported_type")).toBe(true);
  });

  test("fails the run with folder_not_found for a folder the account cannot see", async () => {
    const h = await seed();
    await connect(h);
    await runScan(h, "folderZZZZZZZZZZZZZZ");
    expect((await latest(h)).run).toMatchObject({
      failureCode: "folder_not_found",
      status: "failed",
    });
  });

  test("invalid_grant marks the connection for reconnecting", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    fake.state.invalidGrant = true;
    await runScan(h);
    expect((await latest(h)).run).toMatchObject({
      failureCode: "needs_reconnect",
      status: "failed",
    });
    expect(
      await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})
    ).toMatchObject({ state: "needs_reconnect" });
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("reconnected");
  });
});

describe("apply", () => {
  async function scanned() {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const runId = await runScan(h);
    const scan = await latest(h);
    return { h, runId, scan };
  }

  test("applies a confirmed name through the traveller edit path", async () => {
    const { h, runId, scan } = await scanned();
    const result = await h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
      items: [
        {
          givenNames: " asha  kiran ",
          resultId: scan.byFile["asha.jpg"].id,
          surname: "verma",
          travellerId: h.ids.asha,
        },
      ],
      runId,
    });
    expect(result.outcomes).toEqual([{ outcome: "applied", resultId: scan.byFile["asha.jpg"].id }]);
    const traveller = await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha));
    expect(traveller).toMatchObject({
      fullName: "ASHA KIRAN VERMA",
      givenName: "ASHA KIRAN",
      surname: "VERMA",
    });
    expect(traveller?.listSearchText?.toLowerCase()).toContain("asha kiran verma");
    expect((await latest(h)).byFile["asha.jpg"]).toMatchObject({
      appliedTravellerId: h.ids.asha,
      reviewStatus: "applied",
    });
    const activity = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(activity.filter((row) => row.entityId === h.ids.asha)).toHaveLength(1);
  });

  test("re-applying the same row changes nothing", async () => {
    const { h, runId, scan } = await scanned();
    const item = {
      givenNames: "ASHA KIRAN",
      resultId: scan.byFile["asha.jpg"].id,
      surname: "VERMA",
      travellerId: h.ids.asha,
    };
    const apply = () =>
      h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, { items: [item], runId });
    await apply();
    const again = await apply();
    expect(again.outcomes).toEqual([{ outcome: "already_applied", resultId: item.resultId }]);
    const activity = await h.t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(activity.filter((row) => row.entityId === h.ids.asha)).toHaveLength(1);
  });

  test("refuses a traveller on another Job Card and leaves them unchanged", async () => {
    const { h, runId, scan } = await scanned();
    const result = await h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
      items: [
        {
          givenNames: "ROHIT",
          resultId: scan.byFile["rohit.png"].id,
          surname: "VERMA",
          travellerId: h.ids.other,
        },
      ],
      runId,
    });
    expect(result.outcomes).toEqual([
      {
        outcome: "refused",
        reason: "traveller_not_on_job_card",
        resultId: scan.byFile["rohit.png"].id,
      },
    ]);
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.other))).toMatchObject({
      fullName: "Other Person",
    });
  });

  test("refuses rows from another scan and empty names", async () => {
    const { h, runId, scan } = await scanned();
    const result = await h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
      items: [
        { givenNames: "A", resultId: "not-an-id", surname: "B", travellerId: h.ids.asha },
        {
          givenNames: "  ",
          resultId: scan.byFile["rohit.png"].id,
          surname: "",
          travellerId: h.ids.rohit,
        },
      ],
      runId,
    });
    expect(result.outcomes.map((row) => row.reason)).toEqual(["not_in_scan", "name_required"]);
  });

  test("refuses callers without passport and traveller authority", async () => {
    const { h, runId, scan } = await scanned();
    const items = [
      {
        givenNames: "ASHA",
        resultId: scan.byFile["asha.jpg"].id,
        surname: "VERMA",
        travellerId: h.ids.asha,
      },
    ];
    for (const who of ["tm", "external", "accounts"] as const) {
      await expect(
        h.as(who).mutation(api.crm.passportNameScans.applyNames, { items, runId })
      ).rejects.toThrow("FORBIDDEN");
    }
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha))).toMatchObject({
      fullName: "Asha Verma",
    });
  });

  test("dismisses a row", async () => {
    const { h, scan } = await scanned();
    await h.as("ops-head").mutation(api.crm.passportNameScans.dismissResult, {
      resultId: scan.byFile["rohit.png"].id,
    });
    expect((await latest(h)).byFile["rohit.png"].reviewStatus).toBe("dismissed");
    await expect(
      h.as("tm").mutation(api.crm.passportNameScans.dismissResult, {
        resultId: scan.byFile["asha.jpg"].id,
      })
    ).rejects.toThrow("FORBIDDEN");
  });
});

describe("retention", () => {
  test("purges scans 30 days after they last started, with their rows", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await runScan(h);
    vi.setSystemTime(Date.now() + PASSPORT_NAME_SCAN_RETENTION_MS + 1000);
    const now = Date.now();
    await h.t.run((ctx) =>
      ctx.db.insert("passportNameScanRuns", {
        attempt: 1,
        cleanupPending: 0,
        createdAt: now,
        createdBy: h.ids.staffIds["ops-head"],
        failedFiles: 0,
        folderId: "folderRECENTRECENT00",
        heartbeatAt: now,
        jobCardId: h.ids.jobB,
        moreThanCap: false,
        namedFiles: 0,
        omittedFiles: 0,
        processedFiles: 0,
        startedAt: now - PASSPORT_NAME_SCAN_RETENTION_MS + 60_000,
        status: "completed",
        totalFiles: 0,
        updatedAt: now,
      })
    );
    const result = await h.t.mutation(internal.crm.passportNameScanRetention.purgeExpired, {});
    expect(result.counts).toEqual({ deleted: 1 });
    const remaining = await h.t.run(async (ctx) => ({
      results: await ctx.db.query("passportNameScanResults").collect(),
      runs: await ctx.db.query("passportNameScanRuns").collect(),
    }));
    expect(remaining.results).toEqual([]);
    expect(remaining.runs.map((run) => run.folderId)).toEqual(["folderRECENTRECENT00"]);
  });
});

describe("folder binding", () => {
  test("binds the folder at the first scan and refuses it for another Job Card", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await runScan(h);
    expect(
      await h.as("ops-head").query(api.crm.passportNameScans.getScanAvailability, {
        jobCardId: h.ids.jobA,
      })
    ).toMatchObject({ boundFolderId: FOLDER, canRebind: true });
    const refusal = h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobB,
    });
    await expect(refusal).rejects.toThrow("already linked to another Job Card");
    await expect(refusal).rejects.not.toThrow("JC-SCAN-A");
    const runs = await h.t.run((ctx) => ctx.db.query("passportNameScanRuns").collect());
    expect(runs.map((run) => run.jobCardId)).toEqual([h.ids.jobA]);
  });

  test("moving a Job Card to another folder needs an Admin or Operations Head", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    fake.addFolder(FOLDER_B);
    fake.addFile(FOLDER_B, {
      id: "file-b",
      mimeType: "image/jpeg",
      name: "asha-b.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA<KIRAN"),
    });
    const firstRun = await runScan(h, FOLDER_LINK, "operations");
    const first = await latest(h, "operations");
    await expect(
      h.as("operations").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_B,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("Only an Admin or Operations Head");
    await runScan(h, FOLDER_B, "ops-head");
    expect((await latest(h)).run.status).toBe("completed");
    const bindings = await h.t.run((ctx) =>
      ctx.db.query("passportNameScanFolderBindings").collect()
    );
    expect(bindings.map((row) => [row.folderId, row.jobCardId])).toEqual([[FOLDER_B, h.ids.jobA]]);
    // The earlier scan's folder is no longer this Job Card's: its rows cannot be applied.
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
        items: [
          {
            givenNames: "ASHA KIRAN",
            resultId: first.byFile["asha.jpg"].id,
            surname: "VERMA",
            travellerId: h.ids.asha,
          },
        ],
        runId: firstRun,
      })
    ).rejects.toThrow("no longer linked");
  });

  test("the worker re-checks the binding before reading a batch", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    await runListingOnly(h);
    await h.t.run(async (ctx) => {
      const [binding] = await ctx.db.query("passportNameScanFolderBindings").collect();
      await ctx.db.patch("passportNameScanFolderBindings", binding._id, { jobCardId: h.ids.jobB });
    });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await latest(h)).run).toMatchObject({
      failureCode: "folder_binding_changed",
      status: "failed",
    });
    expect(fake.calls.some((call) => call.endsWith("/copy"))).toBe(false);
  });
});

describe("file labels", () => {
  test("stores a redacted label, never the raw Drive file name", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      id: "file-labelled",
      mimeType: "image/jpeg",
      name: "Z7654321 Asha 01-01-1990 P<INDVERMA<<ASHA.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA"),
    });
    await runScan(h);
    expect((await latest(h)).results.map((row) => row.fileLabel)).toEqual(["Z• Asha •"]);
    const stored = await h.t.run(async (ctx) =>
      JSON.stringify(await ctx.db.query("passportNameScanResults").collect())
    );
    for (const forbidden of ["7654321", "1990", "P<IND", "<<"]) {
      expect(stored).not.toContain(forbidden);
    }
  });
});

describe("temporary Doc cleanup", () => {
  test("a temporary copy Drive would not delete is reported, then removed by the cleanup job", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      behavior: "delete_fails",
      id: "file-stuck",
      mimeType: "image/jpeg",
      name: "stuck.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA"),
    });
    await runScan(h);
    const scan = await latest(h);
    expect(scan.run).toMatchObject({ cleanupPending: 1, namedFiles: 1, status: "completed" });
    expect(scan.byFile["stuck.jpg"]).toMatchObject({ ocrStatus: "done", tempDocNotDeleted: true });
    expect(fake.liveTempDocs()).toHaveLength(1);
    fake.updateFile("file-stuck", { behavior: "ok" });
    // Too recent: a scan step may still own it.
    await maintain(h);
    expect(fake.liveTempDocs()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    expect(fake.liveTempDocs()).toEqual([]);
    const after = await latest(h);
    expect(after.run.cleanupPending).toBe(0);
    expect(after.byFile["stuck.jpg"].tempDocNotDeleted).toBeUndefined();
  });
});

describe("scheduled jobs on an already-active control plane", () => {
  test("retention and Drive cleanup run once the catalog migration initialises them", async () => {
    const h = await seed();
    vi.stubEnv("OPERATIONAL_CONTROL_GATEWAY_SECRET", "synthetic-gateway-secret");
    vi.stubEnv("OPERATIONAL_CONTROL_SOURCE_REVISION", RELEASE_TARGET.expectedTargetRevision);
    vi.stubEnv("OPERATIONAL_CONTROL_TARGET_ID", RELEASE_TARGET.expectedTargetDeployment);
    vi.stubEnv("VERCEL_ENV", RELEASE_TARGET.expectedTargetEnvironment);
    await connect(h);
    addStandardFolder();
    await runScan(h);
    // A plane activated before these jobs existed: an activation record and no state for them.
    await h.t.run((ctx) =>
      ctx.db.insert("operationalControlPlaneState", {
        activatedAt: Date.now(),
        activatedBy: "release-setup",
        activatedByName: "Release setup",
        key: "global",
        reason: "Activated before Passport Name Scan.",
        revision: 1,
      })
    );
    vi.setSystemTime(Date.now() + PASSPORT_NAME_SCAN_RETENTION_MS + 1000);
    expect(await h.t.action(internal.operationalScheduledJobs.purgePassportNameScans, {})).toEqual({
      executed: false,
    });
    expect(await h.t.action(internal.operationalScheduledJobs.maintainGoogleDrive, {})).toEqual({
      executed: false,
    });
    const migrated = await h.t.mutation(internal.crm.settings.migrateOperationalControlCatalog, {
      ...RELEASE_TARGET,
      commandId: "3c3c3c3c-1010-4010-8010-101010101010",
      reason: "Initialise controls added since activation.",
    });
    expect(migrated.initializedControlKeys).toEqual(
      expect.arrayContaining(["jobs.maintain_google_drive", "jobs.purge_passport_name_scans"])
    );
    expect(await h.t.action(internal.operationalScheduledJobs.purgePassportNameScans, {})).toEqual({
      executed: true,
    });
    expect(await h.t.run((ctx) => ctx.db.query("passportNameScanRuns").collect())).toEqual([]);
    expect(await h.t.action(internal.operationalScheduledJobs.maintainGoogleDrive, {})).toEqual({
      executed: true,
    });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});

describe("apply checks", () => {
  async function scanned(extraFiles = false) {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    if (extraFiles) {
      fake.addFile(FOLDER, {
        id: "file-asha-copy",
        mimeType: "image/jpeg",
        name: "asha-copy.jpg",
        ocrText: syntheticMrz("VERMA<<ASHA<KIRAN"),
      });
    }
    const runId = await runScan(h);
    const scan = await latest(h);
    const apply = (
      items: Array<{
        confirmClear?: boolean;
        givenNames: string;
        reconfirm?: boolean;
        resultId: string;
        surname: string;
        travellerId: Id<"travellers">;
      }>
    ) => h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, { items, runId });
    return { apply, h, scan };
  }

  test("refuses a row that was not read or is no longer pending review", async () => {
    const { apply, h, scan } = await scanned();
    await h.as("ops-head").mutation(api.crm.passportNameScans.dismissResult, {
      resultId: scan.byFile["rohit.png"].id,
    });
    const result = await apply([
      {
        givenNames: "ASHA",
        resultId: scan.byFile["blank.pdf"].id,
        surname: "VERMA",
        travellerId: h.ids.asha,
      },
      {
        givenNames: "ROHIT",
        resultId: scan.byFile["rohit.png"].id,
        surname: "VERMA",
        travellerId: h.ids.rohit,
      },
    ]);
    expect(result.outcomes.map((row) => row.reason)).toEqual(["not_pending", "not_pending"]);
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha))).toMatchObject({
      fullName: "Asha Verma",
    });
  });

  test("an applied row replays only for the same traveller and names", async () => {
    const { apply, h, scan } = await scanned();
    const item = {
      givenNames: "ASHA KIRAN",
      resultId: scan.byFile["asha.jpg"].id,
      surname: "VERMA",
      travellerId: h.ids.asha,
    };
    await apply([item]);
    const elsewhere = await apply([{ ...item, travellerId: h.ids.rohit }]);
    expect(elsewhere.outcomes).toEqual([
      { outcome: "refused", reason: "not_pending", resultId: item.resultId },
    ]);
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.rohit))).toMatchObject({
      fullName: "Rohit Verma",
    });
  });

  test("refuses two rows that name the same traveller in one request", async () => {
    const { apply, h, scan } = await scanned();
    const result = await apply([
      {
        givenNames: "ASHA KIRAN",
        resultId: scan.byFile["asha.jpg"].id,
        surname: "VERMA",
        travellerId: h.ids.asha,
      },
      {
        givenNames: "ROHIT",
        resultId: scan.byFile["rohit.png"].id,
        surname: "VERMA",
        travellerId: h.ids.asha,
      },
    ]);
    expect(result.outcomes.map((row) => row.reason)).toEqual([
      "duplicate_traveller",
      "duplicate_traveller",
    ]);
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha))).toMatchObject({
      fullName: "Asha Verma",
    });
  });

  test("a traveller another applied row named needs explicit reconfirmation", async () => {
    const { apply, h, scan } = await scanned(true);
    const first = {
      givenNames: "ASHA KIRAN",
      resultId: scan.byFile["asha.jpg"].id,
      surname: "VERMA",
      travellerId: h.ids.asha,
    };
    await apply([first]);
    const second = { ...first, resultId: scan.byFile["asha-copy.jpg"].id };
    expect((await apply([second])).outcomes).toEqual([
      { outcome: "refused", reason: "traveller_already_named", resultId: second.resultId },
    ]);
    expect((await apply([{ ...second, reconfirm: true }])).outcomes).toEqual([
      { outcome: "applied", resultId: second.resultId },
    ]);
  });

  test("refuses to clear a stored given name or surname unless the row confirms it", async () => {
    const { apply, h, scan } = await scanned();
    await h.t.run((ctx) =>
      ctx.db.patch("travellers", h.ids.asha, { givenName: "ASHA", surname: "VERMA" })
    );
    const item = {
      givenNames: "",
      resultId: scan.byFile["asha.jpg"].id,
      surname: "VERMA",
      travellerId: h.ids.asha,
    };
    expect((await apply([item])).outcomes).toEqual([
      { outcome: "refused", reason: "would_clear_name", resultId: item.resultId },
    ]);
    expect((await apply([{ ...item, confirmClear: true }])).outcomes).toEqual([
      { outcome: "applied", resultId: item.resultId },
    ]);
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha))).toMatchObject({
      fullName: "VERMA",
      givenName: "",
    });
  });
});

describe("attempts and stalled scans", () => {
  test("a stalled scan can be restarted, and work from the old attempt does nothing", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    await runListingOnly(h);
    const restart = () =>
      h.as("ops-head").mutation(api.crm.passportNameScans.restartScan, { runId });
    await expect(restart()).rejects.toThrow("not stalled");
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    expect((await latest(h)).run).toMatchObject({ stalled: true, status: "scanning" });
    expect((await restart()).runId).toBe(runId);
    const stale = (await latest(h)).byFile["asha.jpg"].id;
    await h.t.mutation(internal.crm.passportNameScans.recordFileOutcome, {
      attempt: 1,
      outcome: { failureCode: "ocr_failed", kind: "failure", tempDocNotDeleted: false },
      resultId: stale,
      runId,
    });
    expect((await latest(h)).byFile["asha.jpg"].ocrStatus).toBe("queued");
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    const scan = await latest(h);
    expect(scan.run).toMatchObject({ processedFiles: 6, stalled: false, status: "completed" });
    expect(scan.byFile["asha.jpg"].ocrStatus).toBe("done");
    // Only the restarted attempt read the files: one copy per supported file Drive could copy.
    expect(fake.calls.filter((call) => call.endsWith("/copy"))).toHaveLength(5);
  });

  test("restarting is refused without scan authority", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    await expect(
      h.as("tm").mutation(api.crm.passportNameScans.restartScan, { runId })
    ).rejects.toThrow("FORBIDDEN");
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});

describe("re-scans against the current folder", () => {
  test("a changed file is read and reviewed again; a removed file is hidden", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const runId = await runScan(h);
    const first = await latest(h);
    await h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
      items: [
        {
          givenNames: "ASHA KIRAN",
          resultId: first.byFile["asha.jpg"].id,
          surname: "VERMA",
          travellerId: h.ids.asha,
        },
      ],
      runId,
    });
    fake.updateFile("file-asha", { ocrText: syntheticMrz("VERMA<<ASHA") });
    fake.removeFile("file-blank");
    await runScan(h);
    const second = await latest(h);
    expect(second.byFile["asha.jpg"]).toMatchObject({
      givenNames: "ASHA",
      ocrStatus: "done",
      reviewStatus: "pending",
    });
    expect(second.byFile["asha.jpg"].appliedTravellerId).toBeUndefined();
    expect(second.byFile["blank.pdf"]).toBeUndefined();
    expect(second.run.totalFiles).toBe(5);
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
        items: [
          {
            givenNames: "X",
            resultId: first.byFile["blank.pdf"].id,
            surname: "Y",
            travellerId: h.ids.rohit,
          },
        ],
        runId,
      })
    ).resolves.toMatchObject({ outcomes: [{ outcome: "refused", reason: "not_in_scan" }] });
  });

  test("never stores more than 300 rows for a run and counts the files that did not fit", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    const addText = (index: number) =>
      fake.addFile(FOLDER, {
        id: `text-${String(index).padStart(3, "0")}`,
        mimeType: "text/plain",
        name: `note-${index}.txt`,
      });
    for (let index = 0; index < 300; index += 1) {
      addText(index);
    }
    await runScan(h);
    // Five files leave the folder after staff applied their rows, and five new files arrive.
    const appliedIds = await h.t.run(async (ctx) => {
      const rows = await ctx.db.query("passportNameScanResults").take(5);
      await Promise.all(
        rows.map((row) =>
          ctx.db.patch("passportNameScanResults", row._id, { reviewStatus: "applied" })
        )
      );
      return rows.map((row) => row.driveFileId);
    });
    for (const [index, fileId] of appliedIds.entries()) {
      fake.removeFile(fileId);
      addText(300 + index);
    }
    await runScan(h);
    const rows = await h.t.run((ctx) => ctx.db.query("passportNameScanResults").collect());
    expect(rows).toHaveLength(300);
    expect((await latest(h)).run).toMatchObject({
      moreThanCap: true,
      omittedFiles: 5,
      totalFiles: 295,
    });
  });
});

describe("request budgets", () => {
  test("a file over 10 MB in the listing is refused before any download or copy", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      id: "file-huge",
      mimeType: "application/pdf",
      name: "huge.pdf",
      ocrText: syntheticMrz("VERMA<<ASHA"),
      size: 10 * 1024 * 1024 + 1,
    });
    await runScan(h);
    expect((await latest(h)).byFile["huge.pdf"]).toMatchObject({
      failureCode: "too_large_for_drive_ocr",
      ocrStatus: "failed",
    });
    expect(fake.calls.some((call) => call.includes("file-huge"))).toBe(false);
  });

  test("a batch starts no new file once its time budget is spent", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    for (const name of ["a", "b", "c"]) {
      fake.addFile(FOLDER, {
        id: `file-${name}`,
        mimeType: "image/jpeg",
        name: `${name}.jpg`,
        ocrText: syntheticMrz("VERMA<<ASHA"),
      });
    }
    fake.state.onExport = () => vi.setSystemTime(Date.now() + 3 * 60 * 1000);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await runScan(h);
    const batches = log.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith("Passport name scan batch"));
    expect(batches[0]).toContain("2 of 3 files");
    expect((await latest(h)).run).toMatchObject({ namedFiles: 3, status: "completed" });
  });
});
