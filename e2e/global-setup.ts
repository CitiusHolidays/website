import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium, type FullConfig } from "@playwright/test";
import { validateE2ePreflight } from "../config/e2e/preflight";
import {
  readApprovedE2eTarget,
  verifyConvexE2eIdentity,
  verifyFrontendE2eIdentity,
} from "../config/e2e/target-identity";
import { vercelProtectionBrowserHeaders } from "../config/e2e/vercel-protection";
import { E2E_ROLE_PROFILE_KEYS, e2eStaffEmail } from "./fixtures/staffProfiles";
import { cleanupE2eRun, type E2eSeedResult, seedE2eStaffProfiles } from "./helpers/seed";
import { e2eStrictMode } from "./helpers/skip";
import { loadE2eEnv } from "./loadEnv";

loadE2eEnv();

const AUTH_DIR = join(process.cwd(), "e2e", ".auth");
const RUN_STATE_PATH = join(process.cwd(), ".scratch", "e2e", "active-run.json");

/** Sign-ins at a time. Each one hashes the password on the backend, which has few cores to spare. */
const SIGN_IN_LANES = 4;

interface SignIn {
  email: string;
  path: string;
  /** Where the signed-in session is kept for the specs. */
  storagePath: string;
  submit: RegExp;
  /** Where a good sign-in lands. */
  url: RegExp;
}

async function signIn(browser: Browser, baseURL: string, account: SignIn) {
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: vercelProtectionBrowserHeaders(),
  });
  const page = await context.newPage();
  await page.goto(account.path);
  await page.getByLabel(/email/i).fill(account.email);
  await page.getByLabel(/^password$/i).fill(process.env.E2E_STAFF_PASSWORD ?? "");
  await page.getByRole("button", { name: account.submit }).click();
  await page.waitForURL(account.url, { timeout: 30_000 });
  await context.storageState({ path: account.storagePath });
  await context.close();
}

/** Signs every account in through its real form, a few side by side. */
async function signInAll(browser: Browser, baseURL: string, accounts: readonly SignIn[]) {
  const waiting = [...accounts];
  const lane = async () => {
    for (let account = waiting.shift(); account; account = waiting.shift()) {
      await signIn(browser, baseURL, account);
    }
  };
  await Promise.all(Array.from({ length: SIGN_IN_LANES }, lane));
}

/** `bun run test:e2e:signed-in` seeds while the app builds and hands the result over in a file. */
async function readSeededRun(): Promise<E2eSeedResult | null> {
  const path = process.env.E2E_SEEDED_RUN;
  // SAFETY: that command is the sole writer of the file and stores the seed endpoint's own result.
  return path ? (JSON.parse(await readFile(path, "utf8")) as E2eSeedResult) : null;
}

async function globalSetup(config: FullConfig) {
  const baseURL = String(config.projects[0]?.use?.baseURL ?? "http://localhost:3000");
  const preflight = validateE2ePreflight(process.env, baseURL, e2eStrictMode());
  if (preflight.mode === "optional-skip") {
    const message =
      "Optional E2E discovery: authenticated setup was skipped because E2E_STAFF_PASSWORD is unset; this run is not authenticated proof.";
    console.warn(message);
    return;
  }
  const approvedTarget = readApprovedE2eTarget({
    baseUrl: baseURL,
    convexSiteUrl: process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
    manifestPath: process.env.E2E_TARGET_MANIFEST,
    target: preflight.target,
    targetId: process.env.E2E_TARGET_ID,
  });
  await verifyFrontendE2eIdentity(approvedTarget);
  await verifyConvexE2eIdentity(approvedTarget);

  await mkdir(AUTH_DIR, { recursive: true });

  const seeded = await readSeededRun();
  const runId = seeded?.run.runId ?? randomUUID();
  await mkdir(join(process.cwd(), ".scratch", "e2e"), { recursive: true });
  await writeFile(
    RUN_STATE_PATH,
    `${JSON.stringify({ runId, target: approvedTarget.target, targetId: approvedTarget.id }, null, 2)}\n`,
    { flag: "wx", mode: 0o600 }
  );
  let seed: E2eSeedResult;
  let browser: Browser | undefined;
  try {
    seed = seeded ?? (await seedE2eStaffProfiles(runId, approvedTarget));
    if (
      seed.run.runId !== runId ||
      seed.run.target !== approvedTarget.target ||
      seed.run.targetId !== approvedTarget.id
    ) {
      throw new Error("E2E seed returned a different run or target identity");
    }
    process.env.E2E_INCOMPLETE_PROPOSAL_CLIENT = seed.workflowFixtures.clientName;
    process.env.E2E_CEMENT_VISIBLE_CLIENT = seed.workflowFixtures.cementClientName;
    process.env.E2E_CEMENT_HIDDEN_CLIENT = seed.workflowFixtures.nonCementClientName;

    browser = await chromium.launch();
    await signInAll(browser, baseURL, [
      ...E2E_ROLE_PROFILE_KEYS.map((role) => ({
        email: e2eStaffEmail(role),
        path: "/auth/connect",
        storagePath: join(AUTH_DIR, `${role}.json`),
        submit: /sign in/i,
        url: /\/portal/,
      })),
      {
        email: seed.customerFixture.email,
        path: "/auth/guest",
        storagePath: join(AUTH_DIR, "customer.json"),
        submit: /^sign in$/i,
        url: /\/account/,
      },
    ]);
  } catch (error) {
    const cleanup = await cleanupE2eRun(runId, approvedTarget).catch(() => undefined);
    if (cleanup?.complete && cleanup.residualCount === 0) {
      await unlink(RUN_STATE_PATH).catch(() => undefined);
    }
    throw error;
  } finally {
    await browser?.close();
  }
}

export default globalSetup;
