import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";
import { REAL_BROWSER_SPECS, UNUSED_SPECS } from "./config/e2e/signed-in/realBrowserSpecs";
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

/** Opens every page as every role. It takes as long as all the others, so it is a part of its own. */
const PAGES_SPEC = "**/journeys/serverPages.spec.ts";
/** Measures bytes and times, so nothing else may run beside it, and it has a run of its own. */
const BUDGET_SPEC = "**/staff-workspace-performance.spec.ts";
const inSpecs = (names: readonly string[]) => names.map((name) => `**/specs/${name}`);

/**
 * `bun run test:e2e:signed-in`: the specs that need a real sign-in, backend or browser. The others run
 * in memory (`bun run test:crm-flows`), and one of them opens here only when `--grep` names it. It
 * never retries, because a press that works only the second time is a fault.
 */
function createSignedInConfig(environment: NodeJS.ProcessEnv): PlaywrightTestConfig {
  const { projects, ...shared } = createDefaultConfig(environment);
  const [chromium] = projects ?? [];
  const real = inSpecs(Object.keys(REAL_BROWSER_SPECS));
  return {
    ...shared,
    fullyParallel: true,
    projects: [
      { ...chromium, name: "real browser", testIgnore: [BUDGET_SPEC, PAGES_SPEC], testMatch: real },
      {
        ...chromium,
        name: "pages",
        testMatch: PAGES_SPEC,
        use: { ...chromium?.use, trace: "off" },
      },
      {
        ...chromium,
        name: "budgets",
        testMatch: BUDGET_SPEC,
        workers: 1,
      },
      { ...chromium, name: "in memory otherwise", testIgnore: [...real, ...inSpecs(UNUSED_SPECS)] },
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
