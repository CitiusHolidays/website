import { convexTest } from "convex-test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { createFakeGoogleDrive, stubServer } from "../../test-helpers/fakeGoogleDrive";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { MAX_AUTOMATIC_REVOKE_ATTEMPTS } from "./googleDriveConnection";
import { mrzCheckDigit } from "./lib/passportNameExtraction";
import { PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE } from "./passportNameScanRetention";
import { PASSPORT_NAME_SCAN_STALL_MS } from "./passportNameScanValidators";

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
  director: { roles: ["Directors"] },
  dual: { roles: ["Operations", "Tour Manager"] },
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
  stubServer(vi.stubEnv);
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

async function latest(
  h: Harness,
  who: StaffKey = "ops-head",
  jobCardId: Id<"jobCards"> = h.ids.jobA
) {
  const scan = await h.as(who).query(api.crm.passportNameScans.getLatestScan, { jobCardId });
  if (!scan) {
    throw new Error("expected a scan");
  }
  // Rows carry Drive file ids, never file names; the fake knows each synthetic file's name.
  const byFile = Object.fromEntries(scan.results.map((row) => [fake.nameOf(row.driveFileId), row]));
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

async function revocations(h: Harness) {
  return await h.t.run((ctx) => ctx.db.query("googleDriveRevocations").collect());
}

async function connectionStatus(h: Harness) {
  return await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {});
}

function complete(h: Harness, state: string) {
  return h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
    code: "good-code",
    state,
  });
}

function disconnect(h: Harness) {
  return h.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {});
}

async function maintain(h: Harness) {
  await h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
}

/**
 * Waits while concurrent work (an action held at a paused fake request) reaches a state. Polls on
 * real timers, so the action's own I/O runs in between; fake time moves only a few ms per poll.
 */
async function waitFor(check: () => Promise<boolean>) {
  await vi.waitFor(
    async () => {
      if (!(await check())) {
        throw new Error("the concurrent step has not happened yet");
      }
    },
    { interval: 5, timeout: 5000 }
  );
}

async function tempDocRows(h: Harness) {
  return await h.t.run((ctx) => ctx.db.query("passportNameScanTempDocs").collect());
}

async function bindingRows(h: Harness) {
  return await h.t.run((ctx) => ctx.db.query("passportNameScanFolderBindings").collect());
}

async function removedRows(h: Harness) {
  const rows = await h.t.run((ctx) => ctx.db.query("passportNameScanResults").collect());
  return rows.filter((row) => row.removedFromFolder);
}

/** Holds an action at one Google request until the test resumes it. */
interface PausePoint {
  reached: boolean;
  resume?: () => void;
}

/** What a second sign-in saw while the first was finishing. */
interface SignInObservation {
  start?: string;
  status?: Awaited<ReturnType<typeof connectionStatus>>;
}

const NOTHING_PENDING = {
  leftoverPassports: [],
  leftoverTempDocs: [],
  manualRevocations: [],
  pendingRevocations: 0,
  signInInProgress: false,
};

describe("Google Drive connection", () => {
  test("an Admin connects; the refresh token is stored encrypted and never returned", async () => {
    const h = await seed();
    await connect(h);
    const status = await connectionStatus(h);
    expect(status).toMatchObject({
      accountEmail: "crm-drive@citius.example",
      connectedByName: "Synthetic admin",
      state: "connected",
    });
    expect(JSON.stringify(status)).not.toContain("fake-refresh-token");
    const [row] = await connectionRows(h);
    expect(row).toMatchObject({ generation: 1, status: "connected" });
    const ciphertext = row.encryptedRefreshToken ?? "";
    expect(ciphertext).not.toContain("fake-refresh-token");
    expect(Buffer.from(ciphertext, "base64").toString("utf8")).not.toContain("fake-refresh-token");
    // The OAuth state row is gone once the sign-in settles.
    expect(await h.t.run((ctx) => ctx.db.query("googleDriveOAuthStates").collect())).toEqual([]);
  });

  test("a state works once", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    expect(await complete(h, state)).toBe("connected");
    expect(await complete(h, state)).toBe("forbidden");
  });

  test("a state expires after ten minutes", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    expect(await complete(h, state)).toBe("expired");
    expect(await connectionRows(h)).toEqual([]);
  });

  test("a state is refused when the Admin who started it no longer holds Admin", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.ids.staffIds.admin, { roles: ["Operations Head"] })
    );
    expect(await complete(h, state)).toBe("forbidden");
    expect(fake.calls.some((call) => call.includes("/token"))).toBe(false);
  });

  test("an unknown state never reaches Google", async () => {
    const h = await seed();
    expect(await complete(h, "made-up-state")).toBe("forbidden");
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

  test("Directors and signed-out callers are refused every Admin-only connection endpoint", async () => {
    const h = await seed();
    await connect(h);
    const callers = [
      { label: "director", t: h.as("director") },
      { label: "signed out", t: h.t },
    ];
    for (const { label, t } of callers) {
      const refusals = [
        () => t.query(api.crm.googleDriveConnection.getConnectionStatus, {}),
        () => t.action(api.crm.googleDriveConnectionActions.startConnection, {}),
        () => t.action(api.crm.googleDriveConnectionActions.disconnect, {}),
        () => t.action(api.crm.googleDriveConnectionActions.retryRevocations, {}),
        () =>
          t.mutation(api.crm.googleDriveConnection.clearLeftoverTempDocs, {
            accountEmail: "crm-drive@citius.example",
          }),
      ];
      for (const call of refusals) {
        await expect(call(), label).rejects.toThrow(/FORBIDDEN|UNAUTHENTICATED|Not authenticated/);
      }
    }
    expect(await connectionRows(h)).toMatchObject([{ status: "connected" }]);
  });

  test("not configured without the backend address Google returns the sign-in to", async () => {
    const h = await seed();
    vi.stubEnv("CONVEX_SITE_URL", "");
    expect(await connectionStatus(h)).toEqual({ ...NOTHING_PENDING, state: "not_configured" });
    expect(
      await h.as("ops-head").query(api.crm.passportNameScans.getScanAvailability, {
        jobCardId: h.ids.jobA,
      })
    ).toMatchObject({ connection: "not_configured" });
  });

  test("reports not configured, without crashing, when the client env vars are missing", async () => {
    const h = await seed();
    vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "");
    expect(await connectionStatus(h)).toEqual({ ...NOTHING_PENDING, state: "not_configured" });
    await expect(startOAuth(h)).rejects.toThrow("not set up");
    expect(
      await h.as("ops-head").query(api.crm.passportNameScans.getScanAvailability, {
        jobCardId: h.ids.jobA,
      })
    ).toMatchObject({ connection: "not_configured" });
  });

  test.each([
    ["is missing", ""],
    ["is not base64", "not a key!"],
    ["is too short to encrypt with", "c2hvcnQ="],
  ])("reports not configured, and refuses to start, when ENCRYPTION_KEY %s", async (_what, key) => {
    const h = await seed();
    vi.stubEnv("ENCRYPTION_KEY", key);
    expect(await connectionStatus(h)).toEqual({ ...NOTHING_PENDING, state: "not_configured" });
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
    const denied = await h.t.fetch(
      `/google-drive/oauth/callback?state=${encodeURIComponent(await startOAuth(h))}&error=access_denied`,
      { method: "GET" }
    );
    expect(denied.headers.get("Location")).toContain("googleDrive=denied");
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
  });

  test("disconnect revokes the grant at Google and keeps a forgotten connection row", async () => {
    const h = await seed();
    await connect(h);
    expect(await disconnect(h)).toEqual({ revoked: true });
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await connectionStatus(h)).toEqual({ ...NOTHING_PENDING, state: "not_connected" });
    const rows = await connectionRows(h);
    expect(rows).toMatchObject([{ generation: 2, status: "disconnected" }]);
    expect(rows[0].accountEmail).toBeUndefined();
    expect(rows[0].encryptedRefreshToken).toBeUndefined();
  });
});

describe("Google Drive connection lifecycle", () => {
  test("a failed revoke stays queued, blocks scans and connecting, and is retried until Google confirms", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    fake.state.revokeFails = true;
    expect(await disconnect(h)).toEqual({ revoked: false });
    const [queued] = await revocations(h);
    expect(queued).toMatchObject({
      accountEmail: "crm-drive@citius.example",
      attempts: 1,
      exhausted: false,
      reason: "disconnected",
    });
    expect(queued.encryptedRefreshToken).not.toContain("fake-refresh-token");
    expect(await connectionStatus(h)).toMatchObject({
      pendingRevocations: 1,
      state: "revoke_pending",
    });
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("being disconnected");
    await expect(startOAuth(h)).rejects.toThrow("myaccount.google.com/permissions");

    fake.state.revokeFails = false;
    expect(
      await h.as("admin").action(api.crm.googleDriveConnectionActions.retryRevocations, {})
    ).toEqual({ attempted: 1, revoked: 1 });
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await revocations(h)).toEqual([]);
    expect(await connectionStatus(h)).toEqual({ ...NOTHING_PENDING, state: "not_connected" });
    await connect(h);
  });

  test("the maintenance job retries a pending revoke after its backoff", async () => {
    const h = await seed();
    await connect(h);
    fake.state.revokeFails = true;
    await disconnect(h);
    fake.state.revokeFails = false;
    await maintain(h);
    expect(await revocations(h)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await maintain(h);
    expect(await revocations(h)).toEqual([]);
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

  test("connecting is refused while a disconnect's revoke is in flight", async () => {
    const h = await seed();
    await connect(h);
    const release = fake.pauseRevokes();
    const disconnecting = disconnect(h);
    await waitFor(async () => (await revocations(h)).length === 1);
    await expect(startOAuth(h)).rejects.toThrow("Still finishing the disconnect");
    expect(await connectionStatus(h)).toMatchObject({
      pendingRevocations: 1,
      state: "revoke_pending",
    });
    release();
    expect(await disconnecting).toEqual({ revoked: true });
    // Only now can the same account connect again, so the revoke never hit the new grant.
    await connect(h);
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await connectionRows(h)).toMatchObject([{ generation: 3, status: "connected" }]);
    addStandardFolder();
    await runScan(h);
    expect((await latest(h)).run.status).toBe("completed");
  });

  test("a sign-in Google answers after a disconnect is refused, and both grants are revoked", async () => {
    const h = await seed();
    await connect(h);
    await h.t.mutation(internal.crm.googleDriveConnection.markNeedsReconnect, { generation: 1 });
    const state = await startOAuth(h);
    const gate: PausePoint = { reached: false };
    const resumed = new Promise<void>((resolve) => {
      gate.resume = resolve;
    });
    fake.state.beforeRequest = async (url) => {
      if (url.includes("/drive/v3/about")) {
        gate.reached = true;
        await resumed;
      }
    };
    const completing = complete(h, state);
    await waitFor(async () => gate.reached);
    // Google has issued the new grant; an Admin disconnects before the CRM saves it.
    const release = fake.pauseRevokes();
    const disconnecting = disconnect(h);
    await waitFor(async () => (await revocations(h)).length === 1);
    gate.resume?.();
    await waitFor(async () => (await revocations(h)).length === 2);
    release();
    expect(await completing).toBe("superseded");
    expect(await disconnecting).toEqual({ revoked: true });
    expect([...fake.state.revoked].sort()).toEqual(["fake-refresh-token", "fake-refresh-token-2"]);
    expect(await revocations(h)).toEqual([]);
    expect(await connectionRows(h)).toMatchObject([{ generation: 3, status: "disconnected" }]);
  });

  test("a grant missing a scope is refused and goes through the revoke queue", async () => {
    const h = await seed();
    fake.state.grantedScope = "https://www.googleapis.com/auth/drive.file";
    fake.state.revokeFails = true;
    expect(await complete(h, await startOAuth(h))).toBe("missing_scopes");
    expect(await connectionRows(h)).toEqual([]);
    expect(await revocations(h)).toMatchObject([{ attempts: 1, reason: "refused_grant" }]);
    expect(await connectionStatus(h)).toMatchObject({ state: "revoke_pending" });
    fake.state.revokeFails = false;
    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await maintain(h);
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await revocations(h)).toEqual([]);
  });

  test("a grant whose account Google cannot name is refused and revoked", async () => {
    const h = await seed();
    fake.state.accountLookupFails = true;
    expect(await complete(h, await startOAuth(h))).toBe("google_error");
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await connectionRows(h)).toEqual([]);
    expect(await revocations(h)).toEqual([]);
  });

  test("a grant finished after its Admin was demoted is refused and revoked", async () => {
    const h = await seed();
    const state = await startOAuth(h);
    fake.state.beforeRequest = async (url) => {
      if (url.includes("/drive/v3/about")) {
        await h.t.run((ctx) =>
          ctx.db.patch("staffUsers", h.ids.staffIds.admin, { roles: ["Operations Head"] })
        );
      }
    };
    expect(await complete(h, state)).toBe("forbidden");
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
    expect(await connectionRows(h)).toEqual([]);
    expect(await revocations(h)).toEqual([]);
  });

  test("one sign-in at a time: a newer start replaces an unused one, a finishing one blocks", async () => {
    const h = await seed();
    const first = await startOAuth(h);
    const second = await startOAuth(h);
    expect(await complete(h, first)).toBe("forbidden");
    expect(fake.calls.some((call) => call.includes("/token"))).toBe(false);
    const seen: SignInObservation = {};
    fake.state.beforeRequest = async (url) => {
      if (url.includes("/drive/v3/about")) {
        seen.start = await startOAuth(h).then(
          () => "started",
          (error: Error) => error.message
        );
        seen.status = await connectionStatus(h);
      }
    };
    expect(await complete(h, second)).toBe("connected");
    expect(seen.start).toContain("still finishing");
    expect(seen.status).toMatchObject({ signInInProgress: true });
    await expect(startOAuth(h)).rejects.toThrow("already connected");
    expect(await connectionStatus(h)).toMatchObject({ signInInProgress: false });
  });

  test("invalid_grant marks only the connection generation that failed", async () => {
    const h = await seed();
    await connect(h);
    await h.t.mutation(internal.crm.googleDriveConnection.markNeedsReconnect, { generation: 0 });
    expect(await connectionRows(h)).toMatchObject([{ generation: 1, status: "connected" }]);
    await h.t.mutation(internal.crm.googleDriveConnection.markNeedsReconnect, { generation: 1 });
    expect(await connectionRows(h)).toMatchObject([{ generation: 2, status: "needs_reconnect" }]);
  });

  test("a grant whose automatic retries ran out is shown for a manual revoke, then cleared by Retry", async () => {
    const h = await seed();
    await connect(h);
    fake.state.revokeFails = true;
    await disconnect(h);
    const [queued] = await revocations(h);
    for (let attempt = 1; attempt < MAX_AUTOMATIC_REVOKE_ATTEMPTS; attempt += 1) {
      await h.t.mutation(internal.crm.googleDriveConnection.settleRevocation, {
        revocationId: queued._id,
        revoked: false,
      });
    }
    expect(await revocations(h)).toMatchObject([
      { attempts: MAX_AUTOMATIC_REVOKE_ATTEMPTS, exhausted: true },
    ]);
    expect(await connectionStatus(h)).toMatchObject({
      manualRevocations: [{ accountEmail: "crm-drive@citius.example" }],
      state: "revoke_pending",
    });
    const revokeCalls = () => fake.calls.filter((call) => call.includes("/revoke")).length;
    const before = revokeCalls();
    vi.setSystemTime(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await maintain(h);
    expect(revokeCalls()).toBe(before);
    // The Admin revokes the CRM's access at Google by hand; Retry then clears the row.
    fake.state.revokeFails = false;
    expect(
      await h.as("admin").action(api.crm.googleDriveConnectionActions.retryRevocations, {})
    ).toEqual({ attempted: 1, revoked: 1 });
    expect(await connectionStatus(h)).toEqual({ ...NOTHING_PENDING, state: "not_connected" });
  });

  test("a revoke queued while connected pauses scans: revoke_pending comes before connected", async () => {
    const h = await seed();
    await connect(h);
    await h.t.run((ctx) =>
      ctx.db.insert("googleDriveRevocations", {
        attempts: 1,
        createdAt: Date.now(),
        encryptedRefreshToken: "synthetic-ciphertext",
        exhausted: false,
        nextAttemptAt: Date.now() + 60_000,
        reason: "refused_grant",
      })
    );
    expect((await connectionStatus(h)).state).toBe("revoke_pending");
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobA,
      })
    ).rejects.toThrow("being disconnected");
  });

  test("without ENCRYPTION_KEY a queued revoke is not attempted, keeps its attempts, and Retry says so", async () => {
    const h = await seed();
    await connect(h);
    fake.state.revokeFails = true;
    await disconnect(h);
    const [before] = await revocations(h);
    expect(before.attempts).toBe(1);
    vi.stubEnv("ENCRYPTION_KEY", "");
    vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await maintain(h);
    await expect(
      h.as("admin").action(api.crm.googleDriveConnectionActions.retryRevocations, {})
    ).rejects.toThrow("not set up");
    expect(await revocations(h)).toMatchObject([
      { attempts: 1, exhausted: false, nextAttemptAt: before.nextAttemptAt },
    ]);
  });

  test("a grant to revoke by hand is listed however many others wait before it", async () => {
    const h = await seed();
    await h.t.run(async (ctx) => {
      await Promise.all(
        Array.from({ length: 60 }, (_, index) =>
          ctx.db.insert("googleDriveRevocations", {
            accountEmail: `drive-${index}@citius.example`,
            attempts: index === 59 ? MAX_AUTOMATIC_REVOKE_ATTEMPTS : 1,
            createdAt: index,
            encryptedRefreshToken: "unused",
            exhausted: index === 59,
            nextAttemptAt: index,
            reason: "disconnected",
          })
        )
      );
    });
    const status = await connectionStatus(h);
    expect(status.pendingRevocations).toBe(60);
    expect(status.manualRevocations).toMatchObject([{ accountEmail: "drive-59@citius.example" }]);
  });

  test("the automatic retry selects due, unexhausted grants before taking its batch", async () => {
    const h = await seed();
    const now = Date.now();
    const row = (fields: { attempts: number; exhausted: boolean; nextAttemptAt: number }) => ({
      ...fields,
      createdAt: 0,
      encryptedRefreshToken: "synthetic-ciphertext",
      reason: "disconnected" as const,
    });
    const dueId = await h.t.run(async (ctx) => {
      await Promise.all(
        Array.from({ length: 12 }, () =>
          ctx.db.insert(
            "googleDriveRevocations",
            row({ attempts: 20, exhausted: true, nextAttemptAt: 0 })
          )
        )
      );
      await ctx.db.insert(
        "googleDriveRevocations",
        row({ attempts: 2, exhausted: false, nextAttemptAt: now + 60_000 })
      );
      return await ctx.db.insert(
        "googleDriveRevocations",
        row({ attempts: 3, exhausted: false, nextAttemptAt: now - 1 })
      );
    });
    const automatic = await h.t.query(internal.crm.googleDriveConnection.pendingRevocations, {
      adminRetry: false,
      now,
    });
    expect(automatic.map((grant) => grant.revocationId)).toEqual([dueId]);
    expect((await connectionStatus(h)).manualRevocations).toHaveLength(12);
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

  test("an Operations executive is refused every scan endpoint on a Job Card they do not own", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER_B);
    fake.addFile(FOLDER_B, {
      id: "file-other",
      mimeType: "image/jpeg",
      name: "other.jpg",
      ocrText: syntheticMrz("PERSON<<OTHER"),
    });
    await h.t.run((ctx) =>
      ctx.db.patch("jobCards", h.ids.jobB, { operationsOwnerId: h.ids.staffIds["ops-head"] })
    );
    const runId = await runScan(h, FOLDER_B, "ops-head", h.ids.jobB);
    const row = (await latest(h, "ops-head", h.ids.jobB)).byFile["other.jpg"];
    expect(row).toMatchObject({ ocrStatus: "done" });
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    const as = h.as("operations");
    const refusals = [
      as.mutation(api.crm.passportNameScans.startScan, { folder: FOLDER_B, jobCardId: h.ids.jobB }),
      as.query(api.crm.passportNameScans.getScanAvailability, { jobCardId: h.ids.jobB }),
      as.query(api.crm.passportNameScans.getLatestScan, { jobCardId: h.ids.jobB }),
      as.mutation(api.crm.passportNameScans.restartScan, { runId }),
      as.mutation(api.crm.passportNameScans.applyNames, {
        items: [
          {
            givenNames: "OTHER",
            resultId: row.id,
            reviewRevision: row.reviewRevision,
            surname: "PERSON",
            travellerId: h.ids.other,
          },
        ],
        runId,
      }),
      as.mutation(api.crm.passportNameScans.dismissResult, { resultId: row.id }),
    ];
    for (const refusal of refusals) {
      await expect(refusal).rejects.toThrow("FORBIDDEN");
    }
    expect((await latest(h, "ops-head", h.ids.jobB)).byFile["other.jpg"]).toMatchObject({
      reviewStatus: "pending",
    });
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.other))).toMatchObject({
      fullName: "Other Person",
    });
  });

  test("Operations plus Tour Manager, assigned only as Tour Manager, cannot scan that Job Card", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await h.t.run((ctx) =>
      ctx.db.patch("jobCards", h.ids.jobB, {
        assignedTourManagerStaffIds: [h.ids.staffIds.dual],
        operationsOwnerId: h.ids.staffIds["ops-head"],
      })
    );
    const as = h.as("dual");
    await expect(
      as.mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobB,
      })
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      as.query(api.crm.passportNameScans.getScanAvailability, { jobCardId: h.ids.jobB })
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      as.query(api.crm.passportNameScans.getLatestScan, { jobCardId: h.ids.jobB })
    ).rejects.toThrow("FORBIDDEN");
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
  test("reads names, records per-file failures, and stores nothing else in the clear", async () => {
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
    expect(scan.run.cleanupPending).toBe(0);
    expect(await tempDocRows(h)).toEqual([]);
    // Rows are labelled by their place in the folder, ordered by Drive name inside the action.
    expect(scan.results.map((row) => [row.ordinal, fake.nameOf(row.driveFileId)])).toEqual([
      [1, "asha.jpg"],
      [2, "big.png"],
      [3, "blank.pdf"],
      [4, "broken.gif"],
      [5, "notes.docx"],
      [6, "rohit.png"],
    ]);

    const stored = await h.t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("passportNameScanRuns").collect(),
        await ctx.db.query("passportNameScanResults").collect(),
        await ctx.db.query("passportNameScanTempDocs").collect(),
      ])
    );
    const fileNames = ["asha.jpg", "rohit.png", "notes.docx", "blank.pdf"];
    for (const forbidden of [
      DOCUMENT_NUMBER,
      BIRTH,
      EXPIRY,
      "<",
      "REPUBLIC",
      "INDIA",
      ...fileNames,
    ]) {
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
          reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
          surname: "verma",
          travellerId: h.ids.asha,
        },
      ],
      runId,
    });
    expect(result.outcomes).toEqual([
      { details: "saved", outcome: "applied", resultId: scan.byFile["asha.jpg"].id },
    ]);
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
      reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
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
          reviewRevision: scan.byFile["rohit.png"].reviewRevision,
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
        {
          givenNames: "A",
          resultId: "not-an-id",
          reviewRevision: 1,
          surname: "B",
          travellerId: h.ids.asha,
        },
        {
          givenNames: "  ",
          resultId: scan.byFile["rohit.png"].id,
          reviewRevision: scan.byFile["rohit.png"].reviewRevision,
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
        reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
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
  const DAY = 24 * 60 * 60 * 1000;
  const at = (date: string, time = "06:00:00") => Date.parse(`${date}T${time}+05:30`);
  interface Dates {
    travelEndDate?: string;
    travelStartDate?: string;
  }

  /** A Job Card with these dates and batches, and one finished scan with a row and application. */
  async function addScan(
    h: Harness,
    code: string,
    trip: { batches?: Dates[]; job: Dates; rows?: number; startedAt?: number }
  ) {
    const now = Date.now();
    const startedAt = trip.startedAt ?? now;
    return await h.t.run(async (ctx) => {
      const jobCardId = await ctx.db.insert("jobCards", {
        clientName: `Synthetic ${code}`,
        confirmedPax: 2,
        createdAt: now,
        createdBy: "synthetic-sales",
        jobCode: code,
        status: "Open",
        updatedAt: now,
        ...trip.job,
      });
      const batchIds: Id<"travelBatches">[] = [];
      for (const [index, dates] of (trip.batches ?? []).entries()) {
        batchIds.push(
          await ctx.db.insert("travelBatches", {
            batchCode: `B${index}`,
            batchReference: `${code}-B${index}`,
            confirmedPax: 1,
            createdAt: now,
            createdBy: "synthetic-ops",
            jobCardId,
            status: "Open",
            updatedAt: now,
            ...dates,
          })
        );
      }
      const runId = await ctx.db.insert("passportNameScanRuns", {
        attempt: 1,
        createdAt: startedAt,
        createdBy: h.ids.staffIds["ops-head"],
        failedFiles: 0,
        folderId: `folder-${code}`,
        heartbeatAt: startedAt,
        jobCardId,
        moreThanCap: false,
        namedFiles: 0,
        omittedFiles: 0,
        processedFiles: 0,
        startedAt,
        status: "completed",
        totalFiles: 0,
        updatedAt: startedAt,
      });
      for (let index = 0; index < (trip.rows ?? 1); index += 1) {
        const resultId = await ctx.db.insert("passportNameScanResults", {
          createdAt: startedAt,
          driveFileId: `${code}-${index}`,
          jobCardId,
          ocrStatus: "done",
          ordinal: index + 1,
          reviewRevision: 1,
          reviewStatus: "applied",
          runId,
          updatedAt: startedAt,
          warnings: [],
        });
        if (index === 0) {
          await ctx.db.insert("passportNameScanApplications", {
            appliedAt: startedAt,
            appliedBy: h.ids.staffIds["ops-head"],
            jobCardId,
            resultId,
            reviewRevision: 1,
            runId,
            travellerId: h.ids.asha,
          });
        }
      }
      return { batchIds, jobCardId, runId };
    });
  }

  /** What the tables hold: runs by folder, and how many rows and applications each run has. */
  async function held(h: Harness) {
    return await h.t.run(async (ctx) => {
      const [runs, rows, applications] = await Promise.all([
        ctx.db.query("passportNameScanRuns").collect(),
        ctx.db.query("passportNameScanResults").collect(),
        ctx.db.query("passportNameScanApplications").collect(),
      ]);
      return {
        applications: applications.length,
        rows: rows.length,
        runs: runs.map((run) => run.folderId.replace("folder-", "")).sort(),
      };
    });
  }

  /** The whole job, continuation pages included. */
  async function purge(h: Harness) {
    const { counts } = await h.t.mutation(internal.crm.passportNameScanRetention.purgeExpired, {});
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    return counts;
  }

  async function report(h: Harness) {
    vi.stubEnv("MIGRATION_SECRET", "synthetic-retention-secret");
    const { counts, isDone } = await h.t.action(internal.crm.retention.reports.summarize, {
      asOf: Date.now(),
      job: "purge_passport_name_scans",
      secret: "synthetic-retention-secret",
    });
    expect(isDone).toBe(true);
    return counts;
  }

  test("purges scans once the trip ended more than 90 days ago, with their rows, and keeps temp-Doc records", async () => {
    vi.setSystemTime(at("2026-12-31"));
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const runId = await runScan(h);
    const asha = (await latest(h)).byFile["asha.jpg"];
    await h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
      items: [
        {
          givenNames: "ASHA KIRAN",
          resultId: asha.id,
          reviewRevision: asha.reviewRevision,
          surname: "VERMA",
          travellerId: h.ids.asha,
        },
      ],
      runId,
    });
    // A temporary Doc Drive never confirmed deleting is never forgotten by retention.
    await h.t.run((ctx) =>
      ctx.db.insert("passportNameScanTempDocs", {
        accountEmail: "crm-drive@citius.example",
        attempts: 0,
        createdAt: Date.now(),
        driveFileId: "temp-doc-unconfirmed",
        exhausted: false,
        generation: 1,
        nextAttemptAt: Date.now(),
        runId,
      })
    );
    const before = await held(h);
    expect(before).toMatchObject({ applications: 1, runs: [FOLDER] });
    expect(before.rows).toBeGreaterThan(1);

    // The trip ends on 12 January 2027. 12 April is 90 days later, to its last second in India.
    vi.setSystemTime(at("2027-04-12", "23:59:59"));
    expect(await purge(h)).toEqual({ kept_trip_recent: 1 });
    expect(await held(h)).toEqual(before);
    vi.setSystemTime(at("2027-04-13", "00:00:00"));
    expect(await report(h)).toEqual({ deleted: 1 });
    expect(await held(h)).toEqual(before);
    expect(await purge(h)).toEqual({ deleted: 1 });
    expect(await held(h)).toEqual({ applications: 0, rows: 0, runs: [] });
    expect((await tempDocRows(h)).map((row) => row.driveFileId)).toEqual(["temp-doc-unconfirmed"]);
  });

  test("follows the trip's dates, not the scan's", async () => {
    vi.setSystemTime(at("2026-12-31"));
    const h = await seed();
    const past = { travelEndDate: "2026-09-01", travelStartDate: "2026-08-28" };
    const ahead = { travelEndDate: "2027-01-30", travelStartDate: "2027-01-25" };
    await addScan(h, "scanned-60-days-ago", { job: ahead, startedAt: Date.now() - 60 * DAY });
    await addScan(h, "scanned-today-old-trip", { job: past });
    await addScan(h, "one-batch-ahead", { batches: [past, ahead], job: past });
    await addScan(h, "all-batches-past", { batches: [past, past], job: past });
    // A batch copies the dates once, so a trip moved on its Job Card leaves the batch behind.
    await addScan(h, "moved-on-job-card", { batches: [past], job: ahead });
    const undated = await addScan(h, "undated", { job: {}, startedAt: Date.now() - 400 * DAY });
    await addScan(h, "undated-batch", { batches: [past, {}], job: {} });
    const gone = await addScan(h, "job-card-gone", { job: ahead });
    await h.t.run((ctx) => ctx.db.delete("jobCards", gone.jobCardId));

    expect(await report(h)).toEqual({ deleted: 3, kept_trip_recent: 3, kept_undated: 2 });
    await purge(h);
    expect(await held(h)).toEqual({
      applications: 5,
      rows: 5,
      runs: [
        "moved-on-job-card",
        "one-batch-ahead",
        "scanned-60-days-ago",
        "undated",
        "undated-batch",
      ],
    });

    // Dates that arrive later are read by the next run.
    await h.t.run((ctx) => ctx.db.patch("jobCards", undated.jobCardId, past));
    await purge(h);
    expect((await held(h)).runs).not.toContain("undated");
  });

  test("a trip extended after the first run keeps its scan until 90 days after the new end", async () => {
    vi.setSystemTime(at("2027-04-12"));
    const h = await seed();
    const { batchIds } = await addScan(h, "extended", {
      batches: [{ travelEndDate: "2027-01-12", travelStartDate: "2027-01-10" }],
      job: { travelEndDate: "2027-01-12", travelStartDate: "2027-01-10" },
    });
    expect(await purge(h)).toEqual({ kept_trip_recent: 1 });
    await h.t.run((ctx) =>
      ctx.db.patch("travelBatches", batchIds[0], { travelEndDate: "2027-01-20" })
    );
    vi.setSystemTime(at("2027-04-20"));
    expect(await purge(h)).toEqual({ kept_trip_recent: 1 });
    expect((await held(h)).runs).toEqual(["extended"]);
    vi.setSystemTime(at("2027-04-21"));
    expect(await purge(h)).toEqual({ deleted: 1 });
  });

  test("a scan with more rows than a page finishes on a later run, and recent scans are never read into", async () => {
    vi.setSystemTime(at("2026-12-31"));
    const h = await seed();
    const past = { travelEndDate: "2026-09-01", travelStartDate: "2026-08-28" };
    await addScan(h, "large", { job: past, rows: PASSPORT_NAME_SCAN_RESULTS_PER_RUN_PAGE + 1 });
    expect(await report(h)).toEqual({ rows_deleted_run_kept: 1 });
    expect(await purge(h)).toEqual({ rows_deleted_run_kept: 1 });
    expect(await held(h)).toEqual({ applications: 0, rows: 1, runs: ["large"] });
    expect(await report(h)).toEqual({ deleted: 1 });
    expect(await purge(h)).toEqual({ deleted: 1 });
    expect(await held(h)).toEqual({ applications: 0, rows: 0, runs: [] });

    // Four recent scans whose rows together are past the 16 MiB one transaction may read.
    const { runId, jobCardId } = await addScan(h, "recent-0", {
      job: { travelEndDate: "2027-01-30" },
    });
    for (let index = 0; index < 20; index += 1) {
      await h.t.run((ctx) =>
        ctx.db.insert("passportNameScanResults", {
          createdAt: Date.now(),
          detailsCiphertext: "x".repeat(900_000),
          driveFileId: `heavy-${index}`,
          jobCardId,
          ocrStatus: "done",
          ordinal: index + 2,
          reviewRevision: 1,
          reviewStatus: "pending",
          runId,
          updatedAt: Date.now(),
          warnings: [],
        })
      );
    }
    expect(await purge(h)).toEqual({ kept_trip_recent: 1 });
  });

  test("deletes nothing while its control is off", async () => {
    vi.setSystemTime(at("2026-12-31"));
    const h = await seed();
    await addScan(h, "expired", { job: { travelEndDate: "2026-01-01" } });
    await h.t.run(async (ctx) => {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: Date.now(),
        activatedBy: "release-setup",
        activatedByName: "Release setup",
        key: "global",
        reason: "Synthetic activation.",
        revision: 1,
      });
      await ctx.db.insert("operationalControlStates", {
        key: "jobs.purge_passport_name_scans",
        reason: "Paused for this test.",
        revision: 1,
        state: "disabled",
        updatedAt: Date.now(),
        updatedBy: "synthetic-admin",
        updatedByName: "Synthetic Admin",
      });
    });
    const run = () => h.t.action(internal.operationalScheduledJobs.purgePassportNameScans, {});
    expect(await run()).toEqual({ executed: false });
    expect(await held(h)).toEqual({ applications: 1, rows: 1, runs: ["expired"] });
    await h.t.run(async (ctx) => {
      const [control] = await ctx.db.query("operationalControlStates").collect();
      await ctx.db.patch("operationalControlStates", control._id, { state: "enabled" });
    });
    expect(await run()).toEqual({ executed: true });
    expect(await held(h)).toEqual({ applications: 0, rows: 0, runs: [] });
  });

  // A seeded generator (Park and Miller), so a failing seed can be run again.
  const randomFrom = (seedNumber: number) => {
    let state = seedNumber * 7_919_317;
    return () => {
      state = (state * 48_271) % 2_147_483_647;
      return state / 2_147_483_647;
    };
  };
  const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY;
  const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);

  function randomDates(random: () => number, today: number): Dates {
    // Half of the ends land within three days of the edge.
    const daysAgo =
      random() < 0.5 ? 87 + Math.floor(random() * 7) : Math.floor(random() * 300) - 60;
    const end = today - daysAgo;
    const start = end - Math.floor(random() * 10);
    return {
      travelEndDate: random() < 0.8 ? dateOf(end) : undefined,
      travelStartDate: random() < 0.8 ? dateOf(start) : undefined,
    };
  }

  /**
   * The written rule, counted without the shared code: a batch without a start date takes the Job
   * Card's dates, the trip is over when the Job Card and every batch are, and one undated part, the
   * Job Card included, keeps everything.
   */
  function recount(job: Dates, batches: Dates[], today: number) {
    const parts = batches.length > 0 ? batches : [job];
    const ends = parts
      .map((part) => (part.travelStartDate ? part : job))
      .map((part) => part.travelEndDate ?? part.travelStartDate);
    ends.push(job.travelEndDate ?? job.travelStartDate);
    if (ends.includes(undefined)) {
      return "kept_undated";
    }
    return ends.some((end) => end && today - dayOf(end) <= 90) ? "kept_trip_recent" : "deleted";
  }

  test("matches a plain recount over random trips, batches and dates", async () => {
    for (let round = 1; round <= 20; round += 1) {
      const random = randomFrom(round);
      const today = Math.floor(dayOf("2026-01-01") + random() * 800);
      // Any moment of the office day, so the UTC date is often the day before.
      vi.setSystemTime(at(dateOf(today), "00:00:00") + Math.floor(random() * DAY));
      const h = await seed();
      const expected: Record<string, number> = {};
      const survivors: string[] = [];
      for (let index = 0; index < 9; index += 1) {
        const job = randomDates(random, today);
        const batches = Array.from({ length: Math.floor(random() * 4) }, () =>
          randomDates(random, today)
        );
        const { jobCardId } = await addScan(h, `scan-${index}`, {
          batches,
          job,
          startedAt: Date.now() - Math.floor(random() * 400) * DAY,
        });
        const gone = random() < 0.1;
        if (gone) {
          await h.t.run((ctx) => ctx.db.delete("jobCards", jobCardId));
        }
        const outcome = gone ? "deleted" : recount(job, batches, today);
        expected[outcome] = (expected[outcome] ?? 0) + 1;
        if (outcome !== "deleted") {
          survivors.push(`scan-${index}`);
        }
      }
      expect(await report(h), `seed ${round}`).toEqual(expected);
      await purge(h);
      expect(await held(h), `seed ${round}`).toEqual({
        applications: survivors.length,
        rows: survivors.length,
        runs: survivors,
      });
    }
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
            reviewRevision: first.byFile["asha.jpg"].reviewRevision,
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
  test("rows carry an ordinal and the Drive file id; the raw file name never leaves the action", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      id: "file-second",
      mimeType: "image/jpeg",
      name: "Z7654321 Asha 01-01-1990 P<INDVERMA<<ASHA.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA"),
    });
    fake.addFile(FOLDER, {
      id: "file-first",
      mimeType: "image/jpeg",
      name: "A1112223 Rohit passport.jpg",
      ocrText: syntheticMrz("VERMA<<ROHIT"),
    });
    await runScan(h);
    expect((await latest(h)).results.map((row) => [row.ordinal, row.driveFileId])).toEqual([
      [1, "file-first"],
      [2, "file-second"],
    ]);
    const stored = await h.t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("passportNameScanRuns").collect(),
        await ctx.db.query("passportNameScanResults").collect(),
        await ctx.db.query("passportNameScanTempDocs").collect(),
      ])
    );
    for (const forbidden of ["7654321", "1112223", "1990", "P<IND", "<<", "passport.jpg"]) {
      expect(stored).not.toContain(forbidden);
    }
  });
});

describe("temporary Doc cleanup", () => {
  function addStuckFile() {
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      behavior: "delete_fails",
      id: "file-stuck",
      mimeType: "image/jpeg",
      name: "stuck.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA"),
    });
  }

  test("a Doc Drive would not delete stays recorded until the cleanup job deletes it with its account", async () => {
    const h = await seed();
    await connect(h);
    addStuckFile();
    await runScan(h);
    const scan = await latest(h);
    expect(scan.run).toMatchObject({ cleanupPending: 1, namedFiles: 1, status: "completed" });
    expect(scan.byFile["stuck.jpg"]).toMatchObject({ ocrStatus: "done" });
    const [recorded] = await tempDocRows(h);
    expect(recorded).toMatchObject({ accountEmail: "crm-drive@citius.example", generation: 1 });
    expect(fake.liveTempDocs()).toEqual([recorded.driveFileId]);
    // The connected account can delete it, so Admins have nothing to do by hand.
    expect((await connectionStatus(h)).leftoverTempDocs).toEqual([]);
    fake.updateFile("file-stuck", { behavior: "ok" });
    // Too recent: a scan step may still own it.
    await maintain(h);
    expect(fake.liveTempDocs()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    expect(fake.liveTempDocs()).toEqual([]);
    expect(await tempDocRows(h)).toEqual([]);
    expect((await latest(h)).run.cleanupPending).toBe(0);
  });

  /** A scan whose temporary Doc Drive made while the answer never came. */
  async function scanWithLostAnswer(h: Harness) {
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      id: "file-lost",
      mimeType: "image/jpeg",
      name: "lost.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA"),
    });
    fake.state.faults.push({ kind: "lost", match: ({ path }) => path.endsWith("/copy"), times: 1 });
    await runScan(h);
  }

  test("a Doc whose creation answer was lost is found by its mark and deleted, and no other", async () => {
    const h = await seed();
    await connect(h);
    await scanWithLostAnswer(h);
    // Nobody knows its id: that is the fault.
    expect(await tempDocRows(h)).toEqual([]);
    const [lost] = fake.liveTempDocs();
    // A person's copy of it takes its marks along; another Doc only looks like one of ours.
    fake.addTempDoc("persons-copy", "file-lost", {
      appProperties: fake.marksOf(lost),
      isSomebodyElses: true,
    });
    fake.addTempDoc("unmarked", "file-lost");
    // Too recent: whoever made it may be reading it.
    await maintain(h);
    expect(fake.liveTempDocs()).toEqual([lost, "persons-copy", "unmarked"]);
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    expect(fake.liveTempDocs()).toEqual(["persons-copy", "unmarked"]);
    expect(await tempDocRows(h)).toEqual([]);
  });

  test("a lost Doc of another server on the same Google account is left alone, also at a disconnect", async () => {
    const h = await seed();
    await connect(h);
    vi.stubEnv("CONVEX_SITE_URL", "https://live.convex.site");
    await scanWithLostAnswer(h);
    const [live] = fake.liveTempDocs();
    vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    expect(fake.liveTempDocs()).toEqual([live]);
    await disconnect(h);
    expect(await tempDocRows(h)).toEqual([]);
    expect(fake.liveTempDocs()).toEqual([live]);
  });

  test("a lost Doc Drive will not delete is recorded once, and backs off like the others", async () => {
    const h = await seed();
    await connect(h);
    await scanWithLostAnswer(h);
    fake.updateFile("file-lost", { behavior: "delete_fails" });
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    await maintain(h);
    expect(await tempDocRows(h)).toMatchObject([
      { attempts: 1, driveFileId: fake.liveTempDocs()[0], exhausted: false },
    ]);
  });

  test("a disconnect records a lost Doc first, so an Admin sees it in the account left behind", async () => {
    const h = await seed();
    await connect(h);
    await scanWithLostAnswer(h);
    await disconnect(h);
    expect((await connectionStatus(h)).leftoverTempDocs).toEqual([
      { accountEmail: "crm-drive@citius.example", connected: false, count: 1, more: false },
    ]);
  });

  test("a disconnect goes on when Drive cannot be asked for lost Docs", async () => {
    const h = await seed();
    await connect(h);
    fake.state.faults.push({
      kind: "refused",
      match: ({ method, path }) => method === "GET" && path.endsWith("/files"),
      times: 9,
    });
    expect(await disconnect(h)).toEqual({ revoked: true });
  });

  test("a Doc left in an account that is no longer connected is kept and shown to Admins", async () => {
    const h = await seed();
    await connect(h);
    addStuckFile();
    await runScan(h);
    await disconnect(h);
    fake.state.accountEmail = "other-drive@citius.example";
    await connect(h);
    fake.updateFile("file-stuck", { behavior: "ok" });
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    // Never deleted with another account: the record stays until it is deleted in that Drive.
    expect(fake.liveTempDocAccounts()).toEqual([
      { accountEmail: "crm-drive@citius.example", id: "temp-doc-1" },
    ]);
    expect(await tempDocRows(h)).toHaveLength(1);
    expect((await connectionStatus(h)).leftoverTempDocs).toEqual([
      { accountEmail: "crm-drive@citius.example", connected: false, count: 1, more: false },
    ]);
  });

  test("Docs Drive keeps refusing back off, so a deletable Doc behind them is still cleaned up", async () => {
    const h = await seed();
    await connect(h);
    addStuckFile();
    const runId = await runScan(h);
    const record = (driveFileId: string) =>
      h.t.mutation(internal.crm.passportNameScans.recordTempDoc, {
        accountEmail: "crm-drive@citius.example",
        attempt: 1,
        driveFileId,
        generation: 1,
        runId,
      });
    for (let index = 2; index <= 25; index += 1) {
      fake.addTempDoc(`temp-stuck-${index}`, "file-stuck");
      await record(`temp-stuck-${index}`);
    }
    fake.addTempDoc("temp-free", "file-gone");
    await record("temp-free");
    expect(await tempDocRows(h)).toHaveLength(26);
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    await maintain(h);
    // The first run takes 25 Docs Drive will not delete; each now waits before its next try.
    expect(fake.liveTempDocs()).toContain("temp-free");
    vi.setSystemTime(Date.now() + 60 * 1000);
    await maintain(h);
    expect(fake.liveTempDocs()).not.toContain("temp-free");
    const rows = await tempDocRows(h);
    expect(rows).toHaveLength(25);
    expect(rows.every((row) => row.attempts === 1 && !row.exhausted)).toBe(true);
    // After the last automatic try, Admins are told to delete them by hand.
    for (let attempt = 2; attempt <= MAX_AUTOMATIC_REVOKE_ATTEMPTS; attempt += 1) {
      await h.t.mutation(internal.crm.passportNameScans.settleTempDocCleanup, {
        deleted: [],
        failed: rows.map((row) => row._id),
      });
    }
    expect((await connectionStatus(h)).leftoverTempDocs).toEqual([
      { accountEmail: "crm-drive@citius.example", connected: true, count: 25, more: false },
    ]);
    const deletes = () => fake.calls.filter((call) => call.includes("temp-stuck-")).length;
    const before = deletes();
    vi.setSystemTime(Date.now() + 3 * 24 * 60 * 60 * 1000);
    await maintain(h);
    expect(deletes()).toBe(before);
  });

  test("an exact Admin clears a disconnected account's leftover Docs after deleting them in Drive", async () => {
    const h = await seed();
    await connect(h);
    addStuckFile();
    const runId = await runScan(h);
    await disconnect(h);
    fake.state.accountEmail = "other-drive@citius.example";
    await connect(h);
    // A Doc of the connected account that cleanup still owns is never cleared by hand.
    await h.t.mutation(internal.crm.passportNameScans.recordTempDoc, {
      accountEmail: "other-drive@citius.example",
      attempt: 1,
      driveFileId: "temp-owned",
      generation: 3,
      runId,
    });
    const clear = (who: StaffKey, accountEmail: string) =>
      h.as(who).mutation(api.crm.googleDriveConnection.clearLeftoverTempDocs, { accountEmail });
    for (const who of ["ops-head", "operations", "director"] as const) {
      await expect(clear(who, "crm-drive@citius.example")).rejects.toThrow("FORBIDDEN");
    }
    expect(await clear("admin", "other-drive@citius.example")).toEqual({ cleared: 0 });
    expect(await clear("admin", "crm-drive@citius.example")).toEqual({ cleared: 1 });
    expect((await tempDocRows(h)).map((row) => row.driveFileId)).toEqual(["temp-owned"]);
    expect((await connectionStatus(h)).leftoverTempDocs).toEqual([]);
  });

  test("leftover Docs are read per account through the index, bounded in accounts and Docs", async () => {
    const h = await seed();
    const runId = await h.t.run(async (ctx) => {
      const id = await ctx.db.insert("passportNameScanRuns", {
        attempt: 1,
        createdAt: 0,
        createdBy: h.ids.staffIds["ops-head"],
        failedFiles: 0,
        folderId: FOLDER,
        heartbeatAt: 0,
        jobCardId: h.ids.jobA,
        moreThanCap: false,
        namedFiles: 0,
        omittedFiles: 0,
        processedFiles: 0,
        startedAt: 0,
        status: "completed",
        totalFiles: 0,
        updatedAt: 0,
      });
      const doc = (accountEmail: string, index: number) =>
        ctx.db.insert("passportNameScanTempDocs", {
          accountEmail,
          attempts: 0,
          createdAt: 0,
          driveFileId: `${accountEmail}-${index}`,
          exhausted: false,
          generation: 1,
          nextAttemptAt: 0,
          runId: id,
        });
      for (let index = 0; index < 201; index += 1) {
        await doc("a-many@citius.example", index);
      }
      for (let account = 0; account < 12; account += 1) {
        await doc(`b-${String(account).padStart(2, "0")}@citius.example`, 0);
      }
      return id;
    });
    expect(runId).toBeDefined();
    const leftovers = (await connectionStatus(h)).leftoverTempDocs;
    expect(leftovers).toHaveLength(10);
    expect(leftovers[0]).toEqual({
      accountEmail: "a-many@citius.example",
      connected: false,
      count: 200,
      more: true,
    });
    expect(leftovers[9]).toMatchObject({ accountEmail: "b-08@citius.example", count: 1 });
  });

  test("an attempt superseded while its Doc is created never exports it, and the Doc is deleted", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      id: "file-asha",
      mimeType: "image/jpeg",
      name: "asha.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA<KIRAN"),
    });
    const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    await runListingOnly(h);
    let restarted = false;
    fake.state.beforeRequest = async (url) => {
      if (restarted || !new URL(url).pathname.endsWith("/copy")) {
        return;
      }
      // The scan is restarted while Drive creates the first attempt's temporary Doc.
      restarted = true;
      vi.setSystemTime(Date.now() + 6 * 60 * 1000);
      await h.as("ops-head").mutation(api.crm.passportNameScans.restartScan, { runId });
    };
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fake.calls.filter((call) => call.endsWith("/copy"))).toHaveLength(2);
    expect(fake.calls.filter((call) => call.endsWith("/export"))).toHaveLength(1);
    expect(fake.liveTempDocs()).toEqual([]);
    expect(await tempDocRows(h)).toEqual([]);
    expect((await latest(h)).run).toMatchObject({ namedFiles: 1, status: "completed" });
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
    // The seeded trip ends on 12 January 2027; 13 April is the first day past its 90 days.
    vi.setSystemTime(Date.parse("2027-04-13T06:00:00+05:30"));
    expect(await h.t.action(internal.operationalScheduledJobs.purgePassportNameScans, {})).toEqual({
      executed: false,
    });
    expect(await h.t.action(internal.operationalScheduledJobs.maintainGoogleDrive, {})).toEqual({
      executed: false,
    });
    const { missing } = await h.t.query(internal.crm.settings.inspectOperationalControlCatalog, {
      at: Date.now(),
    });
    const migrated = await h.t.mutation(internal.crm.settings.migrateOperationalControlCatalog, {
      ...RELEASE_TARGET,
      addKeys: missing.map(({ key }) => key),
      commandId: "3c3c3c3c-1010-4010-8010-101010101010",
      keepDisabled: [],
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
        reviewRevision: number;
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
        reviewRevision: scan.byFile["blank.pdf"].reviewRevision,
        surname: "VERMA",
        travellerId: h.ids.asha,
      },
      {
        givenNames: "ROHIT",
        resultId: scan.byFile["rohit.png"].id,
        reviewRevision: scan.byFile["rohit.png"].reviewRevision,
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
      reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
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
        reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
        surname: "VERMA",
        travellerId: h.ids.asha,
      },
      {
        givenNames: "ROHIT",
        resultId: scan.byFile["rohit.png"].id,
        reviewRevision: scan.byFile["rohit.png"].reviewRevision,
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
      reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
      surname: "VERMA",
      travellerId: h.ids.asha,
    };
    await apply([first]);
    const second = {
      ...first,
      resultId: scan.byFile["asha-copy.jpg"].id,
      reviewRevision: scan.byFile["asha-copy.jpg"].reviewRevision,
    };
    expect((await apply([second])).outcomes).toEqual([
      { outcome: "refused", reason: "traveller_already_named", resultId: second.resultId },
    ]);
    expect((await apply([{ ...second, reconfirm: true }])).outcomes).toEqual([
      { details: "kept_existing", outcome: "applied", resultId: second.resultId },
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
      reviewRevision: scan.byFile["asha.jpg"].reviewRevision,
      surname: "VERMA",
      travellerId: h.ids.asha,
    };
    expect((await apply([item])).outcomes).toEqual([
      { outcome: "refused", reason: "would_clear_name", resultId: item.resultId },
    ]);
    expect((await apply([{ ...item, confirmClear: true }])).outcomes).toEqual([
      { details: "saved", outcome: "applied", resultId: item.resultId },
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
    const stalled = (await latest(h)).run;
    expect(stalled).toMatchObject({ stalled: true, status: "scanning" });
    // The portal re-evaluates "stalled" from the heartbeat on a timer.
    expect(Date.now() - stalled.heartbeatAt).toBeGreaterThan(PASSPORT_NAME_SCAN_STALL_MS);
    expect((await restart()).runId).toBe(runId);
    const stale = (await latest(h)).byFile["asha.jpg"].id;
    await h.t.mutation(internal.crm.passportNameScans.recordFileOutcome, {
      attempt: 1,
      outcome: { failureCode: "ocr_failed", kind: "failure" },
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
          reviewRevision: first.byFile["asha.jpg"].reviewRevision,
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
    expect(second.byFile["asha.jpg"].previouslyAppliedTravellerId).toBe(h.ids.asha);
    expect(second.byFile["blank.pdf"]).toBeUndefined();
    expect(second.run.totalFiles).toBe(5);
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
        items: [
          {
            givenNames: "X",
            resultId: first.byFile["blank.pdf"].id,
            reviewRevision: first.byFile["blank.pdf"].reviewRevision,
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
        rows.flatMap((row) => [
          ctx.db.patch("passportNameScanResults", row._id, { reviewStatus: "applied" }),
          ctx.db.insert("passportNameScanApplications", {
            appliedAt: Date.now(),
            appliedBy: h.ids.staffIds["ops-head"],
            jobCardId: row.jobCardId,
            resultId: row._id,
            reviewRevision: row.reviewRevision,
            runId: row.runId,
            travellerId: h.ids.asha,
          }),
        ])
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

describe("files that stop a batch", () => {
  test("a batch sends no further file after Drive asks to slow down", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    fake.addFile(FOLDER, {
      behavior: "rate_limited",
      id: "file-a",
      mimeType: "image/jpeg",
      name: "a.jpg",
    });
    for (const name of ["b", "c"]) {
      fake.addFile(FOLDER, {
        id: `file-${name}`,
        mimeType: "image/jpeg",
        name: `${name}.jpg`,
        ocrText: syntheticMrz("VERMA<<ASHA"),
      });
    }
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await runScan(h);
    const batches = log.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith("Passport name scan batch"));
    expect(batches[0]).toContain("1 of 3 files, 1 failed (drive_rate_limited)");
    expect((await latest(h)).run).toMatchObject({ namedFiles: 2, status: "completed" });
  });

  test("a file whose read never finishes is skipped after a restart, and the rest are read", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    // Every read of this file hangs, as a file that wedges the worker would.
    const gate: PausePoint = { reached: false };
    let fail: (error: Error) => void = () => undefined;
    const poisoned = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    poisoned.catch(() => undefined);
    let reads = 0;
    fake.state.beforeRequest = async (url) => {
      if (url.includes("/files/file-asha/copy")) {
        reads += 1;
        gate.reached = true;
        await poisoned;
      }
    };
    const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    await runListingOnly(h);
    // The first batch starts and hangs on the file; it is left running.
    vi.runOnlyPendingTimers();
    await waitFor(async () => gate.reached);
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    await h.as("ops-head").mutation(api.crm.passportNameScans.restartScan, { runId });
    // The restarted attempt runs while the hung batch is still in flight.
    await h.t.action(internal.crm.passportNameScanActions.listFolder, { attempt: 2, runId });
    for (let batch = 0; batch < 6 && (await latest(h)).run.status === "scanning"; batch += 1) {
      await h.t.action(internal.crm.passportNameScanActions.processBatch, { attempt: 2, runId });
    }
    const scan = await latest(h);
    expect(scan.byFile["asha.jpg"]).toMatchObject({
      failureCode: "read_interrupted",
      ocrStatus: "failed",
    });
    expect(scan.run).toMatchObject({ processedFiles: 6, status: "completed" });
    expect(scan.byFile["blank.pdf"]).toMatchObject({ failureCode: "no_name_found" });
    fail(new Error("the hung read gives up"));
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    // Scanning again does not stop on it either: it is not read until it changes in Drive.
    await runScan(h);
    expect((await latest(h)).byFile["asha.jpg"].failureCode).toBe("read_interrupted");
    expect(reads).toBe(1);
    expect((await latest(h)).byFile["asha.jpg"].failureCode).toBe("read_interrupted");
  });
});

describe("binding authority at listing time", () => {
  test("a Job Card deleted before the listing fails the run and binds nothing", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    // The Job Card is gone before its scan lists the folder (the cascade has not reached it).
    await h.t.run((ctx) => ctx.db.delete("jobCards", h.ids.jobA));
    await runListingOnly(h);
    expect(await h.t.run((ctx) => ctx.db.get("passportNameScanRuns", runId))).toMatchObject({
      failureCode: "access_changed",
      status: "failed",
    });
    expect(await bindingRows(h)).toEqual([]);
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fake.calls.some((call) => call.endsWith("/copy"))).toBe(false);
  });

  test("a starter who loses rebind authority during a folder move keeps the old folder bound", async () => {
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
    await runScan(h);
    await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_B,
      jobCardId: h.ids.jobA,
    });
    // Demoted to an Operations executive who still owns the Job Card: scans, cannot rebind.
    await h.t.run(async (ctx) => {
      await ctx.db.patch("staffUsers", h.ids.staffIds["ops-head"], { roles: ["Operations"] });
      await ctx.db.patch("jobCards", h.ids.jobA, {
        operationsOwnerId: h.ids.staffIds["ops-head"],
      });
    });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await latest(h)).run).toMatchObject({
      failureCode: "folder_binding_changed",
      status: "failed",
    });
    expect((await bindingRows(h)).map((row) => [row.folderId, row.jobCardId])).toEqual([
      [FOLDER, h.ids.jobA],
    ]);
    expect(fake.calls.some((call) => call.includes("/files/file-b/copy"))).toBe(false);
  });

  test("a starter who loses passport authority before the listing fails the run", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await h.as("operations").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    await h.t.run((ctx) =>
      ctx.db.patch("staffUsers", h.ids.staffIds.operations, { roles: ["Accounts"] })
    );
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await latest(h)).run).toMatchObject({
      failureCode: "access_changed",
      status: "failed",
    });
    expect(await bindingRows(h)).toEqual([]);
    expect(fake.calls.some((call) => call.endsWith("/copy"))).toBe(false);
  });

  test("deleting a Job Card releases its folder for another Job Card", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    await runScan(h);
    await expect(
      h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
        folder: FOLDER_LINK,
        jobCardId: h.ids.jobB,
      })
    ).rejects.toThrow("already linked to another Job Card");
    await h.as("admin").mutation(api.crm.jobCards.remove, { jobCardId: h.ids.jobA });
    // Released with the deletion itself, not by the later cascade.
    expect(await bindingRows(h)).toEqual([]);
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    await runScan(h, FOLDER_LINK, "ops-head", h.ids.jobB);
    expect((await latest(h, "ops-head", h.ids.jobB)).run.status).toBe("completed");
    expect((await bindingRows(h)).map((row) => [row.folderId, row.jobCardId])).toEqual([
      [FOLDER, h.ids.jobB],
    ]);
  });
});

describe("listing fails closed", () => {
  async function scannedOverTwoPages() {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    for (let index = 0; index < 120; index += 1) {
      const id = String(index).padStart(3, "0");
      fake.addFile(FOLDER, { id: `text-${id}`, mimeType: "text/plain", name: `note-${id}.txt` });
    }
    await runScan(h);
    expect(await removedRows(h)).toEqual([]);
    return h;
  }

  test.each([
    ["error", "google_unavailable"],
    ["malformed", "listing_incomplete"],
    ["oversized", "listing_incomplete"],
    ["truncated", "listing_incomplete"],
  ] as const)(
    "a second page that is %s fails the run (%s) and marks nothing removed",
    async (kind, failureCode) => {
      const h = await scannedOverTwoPages();
      fake.removeFile("text-000");
      fake.state.listingFault = { kind, page: 2 };
      await runScan(h);
      expect((await latest(h)).run).toMatchObject({ failureCode, status: "failed" });
      expect(await removedRows(h)).toEqual([]);
    }
  );

  test("a complete listing over two pages marks a file gone from the folder as removed", async () => {
    const h = await scannedOverTwoPages();
    fake.removeFile("text-000");
    await runScan(h);
    expect((await latest(h)).run).toMatchObject({ status: "completed", totalFiles: 119 });
    expect((await removedRows(h)).map((row) => row.driveFileId)).toEqual(["text-000"]);
  });

  test("a capped listing marks nothing removed and counts the files that did not fit", async () => {
    const h = await seed();
    await connect(h);
    fake.addFolder(FOLDER);
    const old = ["old-a", "old-b", "old-c"];
    const addOld = () => {
      for (const id of old) {
        fake.addFile(FOLDER, { id, mimeType: "text/plain", name: `${id}.txt` });
      }
    };
    addOld();
    await runScan(h);
    // Drive now returns 300 other files first; the old files are still there, past the cap.
    for (const id of old) {
      fake.removeFile(id);
    }
    for (let index = 0; index < 300; index += 1) {
      const id = String(index).padStart(3, "0");
      fake.addFile(FOLDER, { id: `new-${id}`, mimeType: "text/plain", name: `new-${id}.txt` });
    }
    addOld();
    await runScan(h);
    const scan = await latest(h);
    expect(scan.run).toMatchObject({ moreThanCap: true, omittedFiles: 3, status: "completed" });
    expect(old.every((id) => scan.results.some((row) => row.driveFileId === id))).toBe(true);
    expect(await removedRows(h)).toEqual([]);
  });
});

describe("review revisions", () => {
  async function scanned() {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    fake.addFile(FOLDER, {
      id: "file-asha-copy",
      mimeType: "image/jpeg",
      name: "asha-copy.jpg",
      ocrText: syntheticMrz("VERMA<<ASHA<KIRAN"),
    });
    const runId = await runScan(h);
    const apply = (
      row: { id: string; reviewRevision: number },
      fields: { givenNames: string; reconfirm?: boolean; travellerId: Id<"travellers"> }
    ) =>
      h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
        items: [
          { ...fields, resultId: row.id, reviewRevision: row.reviewRevision, surname: "VERMA" },
        ],
        runId,
      });
    return { apply, h };
  }

  test("a review made before the file was read again is refused; the fresh review applies", async () => {
    const { apply, h } = await scanned();
    const reviewerA = (await latest(h)).byFile["asha.jpg"];
    fake.updateFile("file-asha", { ocrText: syntheticMrz("VERMA<<ASHA") });
    await runScan(h);
    const reviewerB = (await latest(h)).byFile["asha.jpg"];
    expect(reviewerB.reviewRevision).toBeGreaterThan(reviewerA.reviewRevision);
    expect(
      (await apply(reviewerA, { givenNames: "ASHA KIRAN", travellerId: h.ids.asha })).outcomes
    ).toEqual([{ outcome: "refused", reason: "review_changed", resultId: reviewerA.id }]);
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha))).toMatchObject({
      fullName: "Asha Verma",
    });
    expect(
      (await apply(reviewerB, { givenNames: "ASHA", travellerId: h.ids.asha })).outcomes
    ).toEqual([{ details: "saved", outcome: "applied", resultId: reviewerB.id }]);
  });

  test("two reviewers of one revision: the second replays the same names or is refused", async () => {
    const { apply, h } = await scanned();
    const row = (await latest(h)).byFile["asha.jpg"];
    await apply(row, { givenNames: "ASHA KIRAN", travellerId: h.ids.asha });
    expect(
      (await apply(row, { givenNames: "ASHA KIRAN", travellerId: h.ids.asha })).outcomes
    ).toEqual([{ outcome: "already_applied", resultId: row.id }]);
    expect((await apply(row, { givenNames: "ASHA", travellerId: h.ids.asha })).outcomes).toEqual([
      { outcome: "refused", reason: "not_pending", resultId: row.id },
    ]);
  });

  test("who applied a row survives a re-read, so another row naming that traveller needs reconfirming", async () => {
    const { apply, h } = await scanned();
    await apply((await latest(h)).byFile["asha.jpg"], {
      givenNames: "ASHA KIRAN",
      travellerId: h.ids.asha,
    });
    fake.updateFile("file-asha", { ocrText: syntheticMrz("VERMA<<ASHA") });
    await runScan(h);
    const scan = await latest(h);
    expect(scan.byFile["asha.jpg"]).toMatchObject({
      previouslyAppliedTravellerId: h.ids.asha,
      reviewStatus: "pending",
    });
    expect(scan.byFile["asha.jpg"].appliedTravellerId).toBeUndefined();
    const copy = scan.byFile["asha-copy.jpg"];
    expect(
      (await apply(copy, { givenNames: "ASHA KIRAN", travellerId: h.ids.asha })).outcomes
    ).toEqual([{ outcome: "refused", reason: "traveller_already_named", resultId: copy.id }]);
    expect(
      (await apply(copy, { givenNames: "ASHA KIRAN", reconfirm: true, travellerId: h.ids.asha }))
        .outcomes
    ).toEqual([{ details: "kept_existing", outcome: "applied", resultId: copy.id }]);
  });
});

describe("what may be stored as a name", () => {
  // Synthetic non-name data: document numbers, dates, MRZ text, contact details, an overlong run.
  const NON_NAMES = [
    { givenNames: "Z1234567", surname: "VERMA" },
    { givenNames: "ASHA", surname: "900101" },
    { givenNames: "P<INDVERMA<<ASHA", surname: "VERMA" },
    { givenNames: "ASHA", surname: "asha@passport-name-scan.test" },
    { givenNames: "ASHA", surname: "https://passport-name-scan.test/x" },
    { givenNames: "ASHA", surname: "Q".repeat(200) },
  ];
  const FORBIDDEN = ["Z1234567", "900101", "P<IND", "asha@", "test/x", "QQQQQQQQQQ"];

  async function storedText(h: Harness) {
    return await h.t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("passportNameScanResults").collect(),
        await ctx.db.query("passportNameScanApplications").collect(),
        await ctx.db.query("travellers").collect(),
        await ctx.db.query("activityLogs").collect(),
      ])
    );
  }

  test("staff-edited names that are not names reach no table and no activity message", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const runId = await runScan(h);
    const row = (await latest(h)).byFile["asha.jpg"];
    const results = await Promise.all(
      NON_NAMES.map((names) =>
        h.as("ops-head").mutation(api.crm.passportNameScans.applyNames, {
          items: [
            {
              ...names,
              resultId: row.id,
              reviewRevision: row.reviewRevision,
              travellerId: h.ids.asha,
            },
          ],
          runId,
        })
      )
    );
    expect(results.map((result) => result.outcomes[0].reason)).toEqual([
      "invalid_name",
      "invalid_name",
      "invalid_name",
      "invalid_name",
      "invalid_name",
      "name_too_long",
    ]);
    const stored = await storedText(h);
    for (const forbidden of FORBIDDEN) {
      expect(stored).not.toContain(forbidden);
    }
    expect(await h.t.run((ctx) => ctx.db.get("travellers", h.ids.asha))).toMatchObject({
      fullName: "Asha Verma",
    });
  });

  test("an OCR result that is not a name is recorded as no name found, never stored", async () => {
    const h = await seed();
    await connect(h);
    addStandardFolder();
    const { runId } = await h.as("ops-head").mutation(api.crm.passportNameScans.startScan, {
      folder: FOLDER_LINK,
      jobCardId: h.ids.jobA,
    });
    await runListingOnly(h);
    const row = (await latest(h)).byFile["asha.jpg"];
    await h.t.mutation(internal.crm.passportNameScans.recordFileOutcome, {
      attempt: 1,
      outcome: {
        givenNames: "Z1234567 900101",
        kind: "name",
        mrzChecksumValid: true,
        possiblyTruncated: false,
        source: "mrz",
        surname: "https://passport-name-scan.test/x",
        warnings: [],
      },
      resultId: row.id,
      runId,
    });
    expect((await latest(h)).byFile["asha.jpg"]).toMatchObject({
      failureCode: "no_name_found",
      ocrStatus: "failed",
    });
    const stored = await storedText(h);
    for (const forbidden of FORBIDDEN) {
      expect(stored).not.toContain(forbidden);
    }
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});
