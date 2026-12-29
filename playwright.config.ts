import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";
import {
  vercelProtectionBrowserHeaders,
  vercelProtectionHeaders,
} from "./config/e2e/vercel-protection";
import { loadE2eEnv } from "./e2e/loadEnv";

export type PlaywrightProfile = "default" | "preview-public" | "public-instant" | "signed-in";

function parseWorkers(environment: NodeJS.ProcessEnv) {
  const configuredWorkers = Number.parseInt(environment.PLAYWRIGHT_WORKERS ?? "", 10);
  return Number.isFinite(configuredWorkers) && configuredWorkers > 0 ? configuredWorkers : 1;
}

function createDefaultConfig(environment: NodeJS.ProcessEnv): PlaywrightTestConfig {
  loadE2eEnv();
  const baseURL = environment.BROWSER_SMOKE_BASE_URL ?? "http://localhost:3000";
  const isCi = Boolean(environment.CI);
  const workers = parseWorkers(environment);

  return {
    expect: { timeout: 15_000 },
    forbidOnly: isCi,
    fullyParallel: workers > 1,
    globalSetup: "./e2e/global-setup.ts",
    globalTeardown: "./e2e/global-teardown.ts",
    outputDir: ".scratch/playwright-results",
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
    reporter: isCi
      ? [["github"], ["html", { open: "never" }], ["./e2e/reporters/evidenceReporter.ts"]]
      : [["list"], ["./e2e/reporters/evidenceReporter.ts"]],
    retries: isCi ? 1 : 0,
    testDir: "./e2e",
    // Journeys read the made-up company, which only the signed-in profile has.
    testIgnore: "specs/journeys/**",
    testMatch: "**/*.spec.ts",
    timeout: 60_000,
    use: {
      baseURL,
      extraHTTPHeaders: vercelProtectionBrowserHeaders(),
      screenshot: "only-on-failure",
      trace: "retain-on-failure",
      video: "retain-on-failure",
      viewport: { height: 1000, width: 1440 },
    },
    workers,
  };
}

const JOURNEYS = "**/journeys/*.spec.ts";
/** The four below are split by how long they take, so that CI's jobs end at about the same time. */
const PHONE_JOURNEYS = [
  "**/journeys/phoneButtons.spec.ts",
  "**/journeys/sidebar.spec.ts",
  "**/journeys/tabButtons.spec.ts",
];
const BUTTON_JOURNEYS = "**/journeys/everyButton.spec.ts";
const OWN_BUTTON_JOURNEYS = ["**/journeys/notices.spec.ts", "**/journeys/ownButtons.spec.ts"];
/** Opens pages and saves no record, so it needs no made-up company and runs beside the workflows. */
const PHONE_MENU_JOURNEY = "**/journeys/phoneMenu.spec.ts";
/** Changes records of the made-up company, so it runs once nothing else reads them. */
const WRITE_JOURNEYS = "**/journeys/writes.spec.ts";
/**
 * Saves 120 passengers one by one. Each save of a made-up person also counts on the run's one row, so
 * a save of another spec beside it loses that row again and again and can time out. It runs alone.
 */
const PASSENGER_IMPORT_SPEC = "**/passenger-import-export-resume.spec.ts";
/** These leave travellers on the Job Card whose passengers the import counts, so they come after it. */
const TRAVELLER_SPECS = ["**/passport-modal.spec.ts", "**/workflow-convex-delete.spec.ts"];
/** Counts what Contracting has not read, so nothing else may give that person work beside it. */
const UNREAD_COUNT_SPEC = "**/notification-inbox.spec.ts";
/** Measures bytes and times, so nothing else may run beside it. */
const BUDGET_SPEC = "**/staff-workspace-performance.spec.ts";

/**
 * `bun run test:e2e:signed-in`: every signed-in spec against a throwaway backend, in five groups that
 * CI runs as five jobs. It never retries, because a press that works only the second time is a fault.
 */
function createSignedInConfig(environment: NodeJS.ProcessEnv): PlaywrightTestConfig {
  const { projects, ...shared } = createDefaultConfig(environment);
  const [chromium] = projects ?? [];
  return {
    ...shared,
    fullyParallel: true,
    projects: [
      {
        ...chromium,
        name: "journeys",
        testIgnore: [
          ...PHONE_JOURNEYS,
          BUTTON_JOURNEYS,
          ...OWN_BUTTON_JOURNEYS,
          PHONE_MENU_JOURNEY,
          WRITE_JOURNEYS,
        ],
        testMatch: JOURNEYS,
      },
      { ...chromium, name: "buttons", testMatch: BUTTON_JOURNEYS },
      { ...chromium, name: "phone", testMatch: PHONE_JOURNEYS },
      { ...chromium, name: "own buttons", testMatch: OWN_BUTTON_JOURNEYS },
      {
        ...chromium,
        name: "workflows",
        testIgnore: [
          JOURNEYS,
          PASSENGER_IMPORT_SPEC,
          ...TRAVELLER_SPECS,
          UNREAD_COUNT_SPEC,
          BUDGET_SPEC,
          // Needs no sign-in, and its pilgrimage page reads the live blog.
          "**/public-interface-accessibility.spec.ts",
          // No page shows the guest banner it reads any more; docs/E2E_TESTING.md has the question.
          "**/sacred-bharat-guest-merge.spec.ts",
        ],
      },
      { ...chromium, name: "phone menu", testMatch: PHONE_MENU_JOURNEY },
      {
        ...chromium,
        dependencies: ["workflows", "phone menu"],
        name: "passenger import",
        testMatch: PASSENGER_IMPORT_SPEC,
      },
      {
        ...chromium,
        dependencies: ["passenger import"],
        name: "travellers",
        testMatch: TRAVELLER_SPECS,
      },
      {
        ...chromium,
        dependencies: ["passenger import"],
        name: "unread counts",
        testMatch: UNREAD_COUNT_SPEC,
      },
      {
        ...chromium,
        dependencies: ["phone"],
        name: "budgets",
        testMatch: BUDGET_SPEC,
        workers: 1,
      },
      {
        ...chromium,
        dependencies: ["own buttons"],
        name: "writes",
        testMatch: WRITE_JOURNEYS,
      },
    ],
    retries: 0,
    testDir: "./e2e/specs",
    testIgnore: [],
    use: {
      ...shared.use,
      // Steps, page snapshots and requests. The film strip and the video would slow every spec.
      trace: { mode: "retain-on-failure", screenshots: false, snapshots: true, sources: false },
      video: "off",
    },
    workers: Number(environment.PLAYWRIGHT_WORKERS) || 4,
  };
}

function createPublicInstantConfig(environment: NodeJS.ProcessEnv): PlaywrightTestConfig {
  const baseURL = environment.BROWSER_SMOKE_BASE_URL ?? "http://localhost:3000";

  return {
    expect: { timeout: 15_000 },
    forbidOnly: Boolean(environment.CI),
    fullyParallel: false,
    outputDir: ".scratch/e2e-public/results",
    projects: [{ name: "public-chromium", use: { ...devices["Desktop Chrome"] } }],
    reporter: [["list"], ["html", { open: "never", outputFolder: ".scratch/e2e-public/report" }]],
    retries: environment.CI ? 1 : 0,
    testDir: "./e2e/public",
    testMatch: "**/*.spec.ts",
    timeout: 60_000,
    use: {
      baseURL,
      screenshot: "only-on-failure",
      trace: "retain-on-failure",
      video: "retain-on-failure",
      viewport: { height: 900, width: 1440 },
    },
    webServer: {
      command: "bun run dev",
      reuseExistingServer: true,
      timeout: 120_000,
      url: baseURL,
    },
    workers: 1,
  };
}

function createPreviewPublicConfig(environment: NodeJS.ProcessEnv): PlaywrightTestConfig {
  const baseURL = environment.BROWSER_SMOKE_BASE_URL;
  if (!baseURL) {
    throw new Error("BROWSER_SMOKE_BASE_URL is required for Preview public evidence");
  }

  return {
    expect: { timeout: 15_000 },
    forbidOnly: true,
    fullyParallel: false,
    outputDir: ".scratch/e2e-preview-public/results",
    projects: [{ name: "preview-public-chromium", use: { ...devices["Desktop Chrome"] } }],
    reporter: [["list"], ["./e2e/reporters/evidenceReporter.ts"]],
    retries: 1,
    testDir: "./e2e/specs",
    testMatch: "public-interface-accessibility.spec.ts",
    timeout: 60_000,
    use: {
      baseURL,
      extraHTTPHeaders: vercelProtectionHeaders(),
      screenshot: "only-on-failure",
      trace: "retain-on-failure",
      video: "retain-on-failure",
      viewport: { height: 1000, width: 1440 },
    },
    workers: 1,
  };
}

export function createPlaywrightConfig(
  selectedProfile: PlaywrightProfile,
  environment: NodeJS.ProcessEnv = process.env
): PlaywrightTestConfig {
  switch (selectedProfile) {
    case "default":
      return createDefaultConfig(environment);
    case "preview-public":
      return createPreviewPublicConfig(environment);
    case "public-instant":
      return createPublicInstantConfig(environment);
    case "signed-in":
      return createSignedInConfig(environment);
    default:
      throw new Error(`Unsupported Playwright profile: ${selectedProfile}`);
  }
}

function resolveProfile(value: string | undefined): PlaywrightProfile {
  if (value === undefined || value === "default") {
    return "default";
  }
  if (value === "preview-public" || value === "public-instant" || value === "signed-in") {
    return value;
  }
  throw new Error(`Unknown CITIUS_PLAYWRIGHT_PROFILE: ${value}`);
}

const profile = resolveProfile(process.env.CITIUS_PLAYWRIGHT_PROFILE);
export default defineConfig(createPlaywrightConfig(profile));
