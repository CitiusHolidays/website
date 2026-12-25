import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** What the processes of a run may take from the shell that started it. */
const INHERITED = [
  "CI",
  "GITHUB_ACTIONS",
  "GITHUB_STEP_SUMMARY",
  "GITHUB_WORKSPACE",
  "HOME",
  "LANG",
  "PATH",
  "PLAYWRIGHT_BROWSERS_PATH",
  "TMPDIR",
  "USER",
] as const;
const ENV_FILE_PATTERN = /^\.env(?:\..+)?$/;
const ENV_NAME_PATTERN = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm;

export interface RunAddresses {
  appUrl: string;
  backendSiteUrl: string;
  backendUrl: string;
}

/** Names set by the checkout's `.env` files, which may hold real keys or a cloud backend. */
export function envFileNames(root: string) {
  return readdirSync(root)
    .filter((name) => ENV_FILE_PATTERN.test(name))
    .flatMap((name) => [...readFileSync(join(root, name), "utf8").matchAll(ENV_NAME_PATTERN)])
    .flatMap(([, name]) => name ?? []);
}

/**
 * The whole environment of a run: a few shell values, throwaway secrets and loopback addresses.
 * Next, the Convex CLI and Playwright read `.env` files too but keep a value that is already set,
 * so every name in those files is blanked first.
 */
export function createRunEnvironment(options: {
  addresses: RunAddresses;
  buildFolder: string;
  revision: string;
  root: string;
  shell: NodeJS.ProcessEnv;
}) {
  const { addresses, buildFolder, revision, root, shell } = options;
  const { appUrl, backendSiteUrl, backendUrl } = addresses;
  const secret = () => randomBytes(32).toString("hex");
  const shared = {
    BETTER_AUTH_SECRET: secret(),
    BETTER_AUTH_URL: appUrl,
    E2E_PROVISIONING_TARGET: "development",
    E2E_SEED_SECRET: secret(),
    E2E_STAFF_PASSWORD: secret(),
    E2E_TARGET_ID: "development-local-signed-in-crm",
    SITE_URL: appUrl,
  };
  const inherited = INHERITED.flatMap((name) => {
    const value = shell[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  const app: NodeJS.ProcessEnv = {
    ...Object.fromEntries(envFileNames(root).map((name) => [name, ""])),
    ...Object.fromEntries(inherited),
    ...shared,
    BROWSER_SMOKE_BASE_URL: appUrl,
    CITIUS_BUILD_REVISION: revision,
    CITIUS_TEST_BUILD_DIR: buildFolder,
    E2E_TARGET_REVISION: revision,
    NEXT_PUBLIC_APP_URL: appUrl,
    NEXT_PUBLIC_CONVEX_SITE_URL: backendSiteUrl,
    NEXT_PUBLIC_CONVEX_URL: backendUrl,
    NEXT_PUBLIC_SITE_URL: appUrl,
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_ENV: "production",
  };
  const backend = { ...shared, ENCRYPTION_KEY: randomBytes(32).toString("base64") };
  return { app, backend };
}
