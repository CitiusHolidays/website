import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBuildRevision } from "../../next.config.mjs";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import { createRunEnvironment } from "../e2e/signed-in/environment";
import {
  freePorts,
  runToEnd,
  startProcess,
  stopStartedProcesses,
  waitUntil,
} from "../e2e/signed-in/processes";
import { coreShare, waitForTurn, workersFor } from "../test/run-share";

const CLI = {
  command: "bun run test:layout --",
  description:
    "Draw every public page in a real browser at 390 and 1440 pixels and look for what is too wide, cut " +
    "off, hidden, on top of something else or too small to press, and press every button and link. " +
    "Builds the site on free loopback ports with a made-up blog. Needs no secret. The CRM is drawn by " +
    "`bun run test:crm-flows`, and the Customer Account by `bun run test:e2e:signed-in`.",
  options: [
    {
      choices: ["public"],
      description: "The pages without a sign-in, which are all this command has",
      name: "part",
      type: "string",
    },
  ],
} as const;

const root = resolve(import.meta.dir, "../..");
const folder = join(root, ".scratch/layout");
const bin = (path: string) => join(root, "node_modules", path);
const PUBLIC_PAGES = [
  "app/(public)/**/page.*",
  "app/(auth)/**/page.js",
  "app/app/**/page.*",
  "app/tour-feedback/page.*",
  "!app/**/*.test.*",
].join(",");

/** Three browsers do as much as one server answers at speed. */
const MOST_BROWSERS = 3;

async function lookAtPublicPages() {
  await waitForTurn();
  const workers = workersFor("browser", { asked: Math.min(MOST_BROWSERS, coreShare()) });
  mkdirSync(folder, { recursive: true });
  // The build reads this copy, because Next rewrites the tsconfig it is given.
  writeFileSync(join(folder, "tsconfig.json"), '{ "extends": "../../tsconfig.json" }\n');
  const [port, nobody] = await freePorts([4400, 4410]);
  const appUrl = `http://localhost:${port}`;
  // No backend answers these pages, which is how a visitor sees them who is not signed in.
  const backendUrl = `http://127.0.0.1:${nobody}`;
  const { app } = createRunEnvironment({
    addresses: { appUrl, backendSiteUrl: backendUrl, backendUrl },
    buildFolder: ".scratch/layout/next",
    revision: resolveBuildRevision(),
    root,
    shell: process.env,
  });
  const env = {
    ...app,
    NEXT_PUBLIC_SANITY_DATASET: "production",
    NEXT_PUBLIC_SANITY_PROJECT_ID: "madeup00",
    NODE_OPTIONS: `--require ${fileURLToPath(import.meta.resolve("./madeUpBlog.cjs"))}`,
  };
  await runToEnd(
    "node",
    [bin("next/dist/bin/next"), "build", "--debug-build-paths", PUBLIC_PAGES],
    {
      env: { ...env, CITIUS_TEST_BUILD_WORKERS: String(coreShare()) },
      log: join(folder, "build.log"),
    }
  );
  const server = await startProcess(
    "node",
    [bin("next/dist/bin/next"), "start", "--port", String(port), "--hostname", "localhost"],
    { env, log: join(folder, "app.log") }
  );
  await waitUntil("the site", server, async () => {
    const page = await fetch(`${appUrl}/about`).catch(() => null);
    return page?.ok ?? false;
  });
  const specs = await startProcess(
    "node",
    [
      bin("@playwright/test/cli.js"),
      "test",
      "e2e/public",
      "--grep",
      "@layout",
      "--workers",
      String(workers),
    ],
    { env: { ...app, CITIUS_PLAYWRIGHT_PROFILE: "public-instant" } }
  );
  const code = await specs.exited;
  await stopStartedProcesses();
  return code;
}

async function main() {
  const { help } = parseCliArguments(process.argv.slice(2), CLI);
  if (help) {
    console.log(formatCliHelp(CLI));
    return 0;
  }
  return (await lookAtPublicPages()) === 0 ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await stopStartedProcesses();
}
