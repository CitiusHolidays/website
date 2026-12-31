/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { crossEveryStep, letActionsCross } from "../../test-helpers/actionCrossings";
import { createFakeGoogleDrive } from "../../test-helpers/fakeGoogleDrive";
import {
  type Cross,
  finalRefusalsAreFinal,
  underEveryFault,
} from "../../test-helpers/faultHarness";
import {
  commitRows,
  type Harness,
  installImportEncryptionKey,
  setup,
  sheetRow,
  travellersOf,
} from "../../test-helpers/passengerImportHarness";
import { api, components, internal } from "../_generated/api";
import betterAuthSchema from "../betterAuth/schema";
import schema from "../schema";
import { modules } from "../test.setup";
import { PASSPORT_NAME_SCAN_STALL_MS } from "./passportNameScanValidators";

/**
 * The work on main that runs in steps, broken at every step and started again. Synthetic data only.
 * How to connect more: docs/FAULT_HARNESS.md.
 */
letActionsCross(modules);
installImportEncryptionKey();

const HOUR = 3_600_000;
const { clearInterval: stopReal, setInterval: everyReal } = globalThis;
let clock: ReturnType<typeof setInterval>;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-26T06:00:00Z") });
  // A second goes by in a few milliseconds, for work that waits between its tries.
  clock = everyReal(() => vi.advanceTimersByTime(250), 1);
  // Broken steps are logged, which is right.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  stopReal(clock);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const row = (surname: string, givenName: string, number: string, sourceRowNumber: number) => ({
  ...sheetRow(surname, givenName, number),
  sourceRowNumber,
});
const ROWS = [
  row("RAO", "MEERA", "Z7654321", 2),
  row("SHAH", "KIRAN", "", 3),
  row("DAS", "ILA", "", 4),
];

/** The sheet is imported, broken at every step in these words, and imported again. */
const importUnderFaults = (lost: string) =>
  underEveryFault<Harness>({
    check: async (world) => {
      const guests = await travellersOf(world);
      expect(guests.map(({ fullName }) => fullName).sort()).toEqual([
        "DAS ILA",
        "RAO MEERA",
        "SHAH KIRAN",
      ]);
      const passports = await world.t.run((ctx) => ctx.db.query("passportDetails").collect());
      expect(passports).toHaveLength(1);
    },
    // The broken try holds its batch for a while, so that two people cannot import it at once.
    later: () => {
      vi.setSystemTime(Date.now() + HOUR);
    },
    lost,
    start: () => setup(),
    work: (world, cross) =>
      crossEveryStep(cross, async () => {
        await commitRows(world, ROWS);
      }),
  });

test("A guest sheet broken at any step and imported again adds each guest once", async () => {
  const steps = await importUnderFaults("network connection lost");
  expect(steps.length).toBeGreaterThan(5);
});

/**
 * A fault on main, for its owner to fix: `classifyImportError` calls these words final, so the same
 * sheet never adds the guest. This starts to fail once they are retryable: then drop `.fails`.
 */
test.fails.each(["fetch failed", "Your request couldn't be completed. Try again later."])(
  'A guest whose save was lost with "%s" comes in with the next import',
  async (words) => {
    await importUnderFaults(words);
  }
);

test("A row refused because two guests share its name goes in once one is renamed", async () => {
  await finalRefusalsAreFinal<Harness>({
    attempt: async (world) => {
      const { batches, updated } = await commitRows(world, [row("RAO", "MEERA", "", 2)]);
      const [refused] = batches.flatMap(({ errors }) => errors);
      if (updated === 1) {
        return "accepted";
      }
      return refused?.kind === "retryable" ? "refused for now" : "refused for good";
    },
    remedies: {
      "rename one of the guests": async ({ ids, t }) => {
        await t.run((ctx) => ctx.db.patch("travellers", ids[0], { fullName: "Another Name" }));
      },
    },
    start: () => setup({ fullName: "RAO MEERA" }, { fullName: "RAO MEERA" }),
  });
});

const EMAIL = "new.hire@citius.test";
const STRANGER_PASSWORD = "stranger-chose-this";
const betterAuthModules = import.meta.glob([
  "../betterAuth/**/*.ts",
  "!../betterAuth/**/*.test.ts",
]);

/** Somebody else signed up with the address before the office added the person. */
async function strangerCameFirst() {
  const t = convexTest({ modules, schema });
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  rateLimiterTest.register(t, "rateLimiter");
  const post = (path: string, body: Record<string, string>) =>
    t.fetch(`/api/auth${path}`, {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      method: "POST",
    });
  await post("/sign-up/email", { email: EMAIL, name: "Stranger", password: STRANGER_PASSWORD });
  const staffId = await t.run((ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      createdAt: Date.now(),
      email: EMAIL,
      emailNormalized: EMAIL,
      name: "New Hire",
      pendingPasswordSetup: true,
      roles: ["Sales"],
      updatedAt: Date.now(),
    })
  );
  return { post, staffId, t };
}

test("Staff sign-in broken at any step never lets the stranger in, and links one account", async () => {
  vi.stubEnv("BETTER_AUTH_SECRET", "step-faults-test-secret-0123456789abcdef");
  vi.stubEnv("SITE_URL", "http://localhost:3000");
  const steps = await underEveryFault({
    check: async ({ post, staffId, t }) => {
      const users = await t.query(components.betterAuth.adapter.findMany, {
        model: "user",
        paginationOpts: { cursor: null, numItems: 10 },
        where: [{ field: "email", value: EMAIL }],
      });
      expect(users.page).toHaveLength(1);
      const staff = await t.run((ctx) => ctx.db.get("staffUsers", staffId));
      expect(staff?.authUserId).toContain(String(users.page[0]?._id));
      expect(staff?.pendingPasswordSetup).toBe(true);
      // The person verifies the address: now a password of the stranger's would work.
      await t.mutation(components.betterAuth.adapter.updateOne, {
        input: {
          model: "user",
          update: { emailVerified: true },
          where: [{ field: "email", value: EMAIL }],
        },
      });
      const opened = await post("/sign-in/email", { email: EMAIL, password: STRANGER_PASSWORD });
      expect(opened.status).not.toBe(200);
    },
    start: strangerCameFirst,
    work: ({ staffId, t }, cross) =>
      crossEveryStep(cross, async () => {
        await t.action(internal.crm.staffAction.provisionStaffUser, {
          email: EMAIL,
          name: "New Hire",
          staffId,
        });
      }),
  });
  expect(steps.length).toBeGreaterThan(5);
});

const FOLDER = "folderAAAAAAAAAAAAAA";
const DRIVE_ISSUER = "https://step-faults.test";

async function driveWithOnePassport() {
  const drive = createFakeGoogleDrive();
  vi.stubGlobal("fetch", drive.fetch);
  drive.addFolder(FOLDER);
  drive.addFile(FOLDER, {
    id: "file-asha",
    mimeType: "image/jpeg",
    name: "asha.jpg",
    ocrText: "Surname\nVERMA\nGiven Name(s)\nASHA",
  });
  const t = convexTest({ modules, schema });
  const jobCardId = await t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: `${DRIVE_ISSUER}|admin`,
      createdAt: now,
      legacyAuthUserId: "admin",
      status: "linked",
      updatedAt: now,
    });
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "admin",
      createdAt: now,
      email: "admin@step-faults.test",
      emailNormalized: "admin@step-faults.test",
      name: "Admin",
      roles: ["Admin"],
      updatedAt: now,
    });
    return await ctx.db.insert("jobCards", {
      clientName: "Acme",
      confirmedPax: 1,
      createdAt: now,
      createdBy: "someone",
      jobCode: "JC-1",
      status: "Open",
      updatedAt: now,
    });
  });
  const admin = t.withIdentity({
    email: "admin@step-faults.test",
    issuer: DRIVE_ISSUER,
    subject: "admin",
    tokenIdentifier: `${DRIVE_ISSUER}|admin`,
  });
  const { authorizationUrl } = await admin.action(
    api.crm.googleDriveConnectionActions.startConnection,
    {}
  );
  await t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
    code: "good-code",
    state: new URL(authorizationUrl).searchParams.get("state") ?? "",
  });
  return { admin, copies: { answered: 0, made: 0 }, drive, jobCardId, t };
}

test("A passport scan broken at any step can be run again, and leaves no copy in Drive", async () => {
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_ID", "synthetic-client-id");
  vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "synthetic-client-secret");
  vi.stubEnv("CONVEX_SITE_URL", "https://synthetic.convex.site");
  vi.stubEnv("SITE_URL", "https://crm.citius.test");
  const steps = await underEveryFault({
    check: async ({ admin, copies, drive, jobCardId, t }) => {
      const scan = await admin.query(api.crm.passportNameScans.getLatestScan, { jobCardId });
      expect(scan?.run.status).toBe("completed");
      // A file that broke a try is set aside, so that it cannot break every one: staff are told to
      // replace it (docs/passport-name-scan-invariants.md). Any other failure is read again.
      expect(["read", "read_interrupted"]).toContain(scan?.results[0]?.failureCode ?? "read");
      expect(scan?.results).toHaveLength(1);
      // The hourly clean-up takes away what a broken try left behind.
      vi.setSystemTime(Date.now() + HOUR);
      await t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
      // A copy whose answer never came is not known here, and nothing sweeps Drive for it
      // (docs/passport-name-scan-invariants.md, 14). Every other copy is gone.
      expect(drive.liveTempDocs()).toHaveLength(copies.made - copies.answered);
    },
    later: () => {
      vi.setSystemTime(Date.now() + PASSPORT_NAME_SCAN_STALL_MS + 1000);
    },
    start: driveWithOnePassport,
    work: ({ admin, copies, jobCardId, t }, cross) => {
      const countingCopies: Cross = async (step, run, faults) => {
        if (!step.endsWith("/copy")) {
          return await cross(step, run, faults);
        }
        const answer = await cross(step, () => {
          copies.made += 1;
          return run();
        });
        copies.answered += 1;
        return answer;
      };
      return crossEveryStep(countingCopies, async () => {
        const scan = await admin.query(api.crm.passportNameScans.getLatestScan, { jobCardId });
        await (scan?.run.stalled
          ? admin.mutation(api.crm.passportNameScans.restartScan, { runId: scan.run.id })
          : admin.mutation(api.crm.passportNameScans.startScan, { folder: FOLDER, jobCardId }));
        await t.finishAllScheduledFunctions(vi.runAllTimers);
      });
    },
  });
  expect(steps.length).toBeGreaterThan(5);
});
