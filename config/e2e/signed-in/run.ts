import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { CONVEX_E2E_DEPLOYMENT_SOURCE_HASH } from "../../../convex/e2eDeploymentIdentity";
import { seedE2eStaffProfiles } from "../../../e2e/helpers/seed";
import { resolveBuildRevision } from "../../../next.config.mjs";
import { formatCliHelp, parseCliArguments } from "../../commands/cli";
import { coreShare, waitForTurn, workersFor } from "../../test/run-share";
import { computeConvexDeploymentSourceHash } from "../convex-source-fingerprint";
import { type ApprovedE2eTarget, verifyConvexE2eIdentity } from "../target-identity";
import { findBackend, setBackendEnvironment, startBackend } from "./backend";
import { fillCompany, officeOnBackend } from "./company";
import { createRunEnvironment, TARGET_ID } from "./environment";
import {
  clearStoppedRun,
  freePorts,
  isRunning,
  runToEnd,
  startProcess,
  stopStartedProcesses,
  waitUntil,
} from "./processes";

const CLI = {
  command: "bun run test:e2e:signed-in --",
  description:
    "Start a throwaway backend and a production build of this checkout on free loopback ports, " +
    "sign in as every staff profile, run the specs that need a real browser, then stop what was " +
    "started. `bun run test:crm-flows` runs all the others. " +
    "Needs no secret and no outside service.",
  options: [
    { choices: ["browser", "budgets", "pages"], name: "part", type: "string" },
    { name: "grep", type: "string" },
    { name: "shard", type: "string" },
    { name: "workers", type: "string" },
    { name: "serve", type: "boolean" },
  ],
} as const;

/** The Playwright projects of a part. Without one all run but the budgets, which need the machine alone. */
function projectsOf(part: string) {
  if (part === "browser") {
    return ["real browser"];
  }
  return part ? [part] : ["real browser", "pages"];
}

const PREFERRED_PORTS = [4310, 4311, 4300, 4312] as const;
/**
 * The pages behind a sign-in, and every server route. The public pages need no sign-in, some read the
 * live blog while they build, and the Production build check covers them.
 */
const BUILT_PAGES = [
  "app/portal/**/page.*",
  "app/api/**/route.*",
  "app/(auth)/**/page.js",
  "app/(authenticated)/**/page.js",
  "app/tour-feedback/page.tsx",
  "app/(public)/sacred-bharat/leaderboard/page.tsx",
  "app/(public)/sacred-bharat/passport/page.tsx",
  "!app/**/*.test.*",
].join(",");

const root = resolve(import.meta.dir, "../../..");
const folder = join(root, ".scratch/signed-in-crm");
const runFolder = join(folder, "run");
const buildFolder = relative(root, join(folder, "next"));
const bin = (path: string) => join(root, "node_modules", path);

const startedAt = Date.now();
function say(step: string) {
  console.log(`[${((Date.now() - startedAt) / 1000).toFixed(1).padStart(5)}s] ${step}`);
}

/** The run Playwright has open. Its records go with its database, so nothing is left to clean up. */
const forgetRun = () => clearStoppedRun(join(root, ".scratch/e2e/active-run.json"), TARGET_ID);

/** One run at a time in a checkout: its build, logs and sign-ins share one folder. */
function claimCheckout() {
  const claim = join(folder, "running.pid");
  if (existsSync(claim)) {
    const pid = Number(readFileSync(claim, "utf8"));
    if (isRunning(pid)) {
      throw new Error(`Another signed-in run (process ${pid}) uses this checkout. Stop it first.`);
    }
  }
  // A run that was stopped can leave this behind, and the next one would refuse to start.
  forgetRun();
  mkdirSync(folder, { recursive: true });
  writeFileSync(claim, String(process.pid));
  process.once("exit", () => {
    forgetRun();
    rmSync(claim, { force: true });
  });
}

function prepareFolders() {
  claimCheckout();
  rmSync(runFolder, { force: true, recursive: true });
  mkdirSync(runFolder, { recursive: true });
  // The build reads this copy, because Next rewrites the tsconfig it is given.
  writeFileSync(join(folder, "tsconfig.json"), '{ "extends": "../../tsconfig.json" }\n');
}

/** Records the target the specs may write to, as docs/E2E_TESTING.md asks of every signed-in run. */
function approveTarget(target: ApprovedE2eTarget) {
  const manifest = join(root, ".scratch/e2e/signed-in-crm-target.json");
  mkdirSync(join(root, ".scratch/e2e"), { recursive: true });
  writeFileSync(manifest, JSON.stringify({ schemaVersion: 3, targets: [target] }));
  return manifest;
}

/** Fails in the first second instead of after the push, and says what to write. */
function backendSourceHash() {
  const hash = computeConvexDeploymentSourceHash(root);
  if (hash !== CONVEX_E2E_DEPLOYMENT_SOURCE_HASH) {
    throw new Error(
      "The backend source changed (convex/, convex.json, package.json or bun.lock). " +
        `Set CONVEX_E2E_DEPLOYMENT_SOURCE_HASH in convex/e2eDeploymentIdentity.ts to ${hash}`
    );
  }
  return hash;
}

async function prepare() {
  const convexSourceHash = backendSourceHash();
  prepareFolders();
  const [port, sitePort, appPort, privateSitePort] = await freePorts(PREFERRED_PORTS);
  const appUrl = `http://localhost:${appPort}`;
  const backend = await startBackend({
    executable: await findBackend(),
    folder: runFolder,
    port,
    privateSitePort,
    sitePort,
  });
  say(`backend started on ${backend.url}`);
  const revision = resolveBuildRevision();
  const environment = createRunEnvironment({
    addresses: { appUrl, backendSiteUrl: backend.siteUrl, backendUrl: backend.url },
    buildFolder,
    revision,
    root,
    shell: process.env,
  });
  const { app } = environment;
  const target: ApprovedE2eTarget = {
    convexSiteOrigin: backend.siteUrl,
    convexSourceHash,
    frontendOrigin: appUrl,
    id: environment.backend.E2E_TARGET_ID,
    revision,
    target: "development",
  };
  const convexCli = {
    CONVEX_SELF_HOSTED_ADMIN_KEY: backend.adminKey,
    CONVEX_SELF_HOSTED_URL: backend.url,
  };

  const pushAndSeed = async () => {
    await setBackendEnvironment(backend, environment.backend);
    await runToEnd(
      "node",
      [bin("convex/bin/main.js"), "deploy", "--typecheck", "disable", "--codegen", "disable"],
      { env: { ...app, ...convexCli }, log: join(runFolder, "push.log") }
    );
    say("functions pushed");
    await verifyConvexE2eIdentity(target, environment.backend.E2E_SEED_SECRET);
    process.env.E2E_SEED_SECRET = environment.backend.E2E_SEED_SECRET;
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL = backend.siteUrl;
    const seed = await seedE2eStaffProfiles(randomUUID(), target);
    const seedPath = join(runFolder, "seed.json");
    writeFileSync(seedPath, JSON.stringify(seed));
    say("staff accounts seeded");
    await fillCompany(
      officeOnBackend({
        adminKey: backend.adminKey,
        appUrl,
        password: environment.backend.E2E_STAFF_PASSWORD,
        paymentSecret: environment.backend.PAYMENT_MUTATION_SECRET,
        revision,
        siteUrl: backend.siteUrl,
        staffIds: new Map(seed.profiles.map(({ key, staffId }) => [key, staffId])),
        url: backend.url,
      })
    );
    say("made-up company filled in");
    return seedPath;
  };
  const buildAndStart = async () => {
    await runToEnd(
      "node",
      [bin("next/dist/bin/next"), "build", "--debug-build-paths", BUILT_PAGES],
      {
        env: { ...app, CITIUS_TEST_BUILD_WORKERS: String(coreShare()) },
        log: join(runFolder, "build.log"),
      }
    );
    say("app built");
    const server = await startProcess(
      "node",
      [bin("next/dist/bin/next"), "start", "--port", String(appPort), "--hostname", "localhost"],
      { env: app, log: join(runFolder, "app.log") }
    );
    await waitUntil("the app", server, async () => {
      const page = await fetch(`${appUrl}/auth/connect`).catch(() => null);
      return page?.ok ?? false;
    });
    say(`app ready on ${appUrl}`);
  };

  const [seedPath] = await Promise.all([pushAndSeed(), buildAndStart()]);
  return {
    appUrl,
    environment: {
      ...app,
      CITIUS_PLAYWRIGHT_PROFILE: "signed-in",
      PLAYWRIGHT_WORKERS: process.env.PLAYWRIGHT_WORKERS,
      ...convexCli,
      E2E_SEEDED_RUN: seedPath,
      E2E_STRICT: "1",
      E2E_TARGET_MANIFEST: approveTarget(target),
    },
    password: environment.backend.E2E_STAFF_PASSWORD,
  };
}

/** Four browsers do as much as one backend answers at speed. */
const MOST_BROWSERS = 4;

async function runSpecs(environment: NodeJS.ProcessEnv, args: readonly string[]) {
  const specs = await startProcess("node", [bin("@playwright/test/cli.js"), "test", ...args], {
    env: environment,
  });
  return await specs.exited;
}

async function main() {
  const { help, values } = parseCliArguments(process.argv.slice(2), CLI);
  if (help) {
    console.log(formatCliHelp(CLI));
    return 0;
  }
  const asked = values.workers === undefined ? null : Number(values.workers);
  if (asked !== null && !(Number.isInteger(asked) && asked > 0)) {
    throw new Error("--workers takes a whole number above zero");
  }
  // Everything this run starts takes its number from here: the build, and Playwright.
  const releaseTurn = await waitForTurn();
  const workers = workersFor("browser", {
    asked: asked ?? Math.min(MOST_BROWSERS, coreShare()),
  });
  process.env.PLAYWRIGHT_WORKERS = String(workers);
  const { appUrl, environment, password } = await prepare();
  if (values.serve) {
    // It can stay open for hours, and no check should wait that long.
    releaseTurn();
    writeFileSync(join(runFolder, "password"), `${password}\n`, { mode: 0o600 });
    say(`sign in at ${appUrl}/auth/connect; the password is in ${join(runFolder, "password")}`);
    await new Promise(() => undefined);
  }
  const args = [
    // A chosen few run by themselves, also those that otherwise run in memory.
    ...(values.grep
      ? ["--no-deps", "--grep", String(values.grep)]
      : projectsOf(String(values.part ?? "")).flatMap((name) => ["--project", name])),
    ...(values.shard ? ["--shard", String(values.shard)] : []),
    "--workers",
    String(workers),
  ];
  const code = await runSpecs(environment, args);
  say(code === 0 ? "specs passed" : `specs failed; logs are in ${relative(root, runFolder)}`);
  return code;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await stopStartedProcesses();
    process.exit(130);
  });
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await stopStartedProcesses();
  // The proxy in front of the backend would keep this process alive.
  process.exit();
}
