import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { hasOwnKey } from "../../../src/lib/runtimeValues";
import { runToEnd, type StartedProcess, startProcess, waitUntil } from "./processes";
import { startSiteProxy } from "./siteProxy";

const VERSION = "precompiled-2026-10-22-1447815";
const INSTANCE_NAME = "citius-signed-in-crm";
const EXECUTABLE = "convex-local-backend";
const RELEASES = "https://github.com/get-convex/convex-backend/releases/download";

/** Official release files this command may download, by `platform-arch`, with their SHA-256. */
const PINNED_RELEASES = {
  "linux-x64": {
    file: "convex-local-backend-x86_64-unknown-linux-gnu.zip",
    sha256: "7be627d8a8c9175b66a55cf6c4ab63c5f6bde1c412f59fbbe93f64a24a11bd13",
  },
} as const;

export interface LocalBackend {
  adminKey: string;
  process: StartedProcess;
  siteUrl: string;
  url: string;
}

export function assertPinnedDownload(archive: Uint8Array, sha256: string) {
  const actual = createHash("sha256").update(archive).digest("hex");
  if (actual !== sha256) {
    throw new Error(`The Convex backend download has SHA-256 ${actual}, expected ${sha256}`);
  }
}

async function downloadBackend(folder: string) {
  const platform = `${process.platform}-${process.arch}`;
  if (!hasOwnKey(PINNED_RELEASES, platform)) {
    throw new Error(
      `No pinned Convex backend for ${platform}. Run \`bunx convex dev\` once ` +
        `so the Convex CLI installs ${VERSION}, or set CONVEX_LOCAL_BACKEND to its path.`
    );
  }
  const release = PINNED_RELEASES[platform];
  const response = await fetch(`${RELEASES}/${VERSION}/${release.file}`);
  if (!response.ok) {
    throw new Error(`The Convex backend download returned HTTP ${response.status}`);
  }
  const archive = new Uint8Array(await response.arrayBuffer());
  assertPinnedDownload(archive, release.sha256);
  mkdirSync(folder, { recursive: true });
  const archivePath = join(folder, "download.zip");
  writeFileSync(archivePath, archive);
  const unpacked = join(folder, "unpacked");
  await runToEnd("unzip", ["-oq", archivePath, "-d", unpacked], {
    env: process.env,
    log: join(folder, "unzip.log"),
  });
  // Moved into place whole, so a stopped download never looks like a finished one.
  renameSync(join(unpacked, EXECUTABLE), join(folder, EXECUTABLE));
  chmodSync(join(folder, EXECUTABLE), 0o755);
}

/** The backend program: the one named by CONVEX_LOCAL_BACKEND, the Convex CLI's, or the pinned download. */
export async function findBackend() {
  const named = process.env.CONVEX_LOCAL_BACKEND;
  if (named) {
    return named;
  }
  const cache = join(homedir(), ".cache");
  const fromCli = join(cache, "convex/binaries", VERSION, EXECUTABLE);
  if (existsSync(fromCli)) {
    return fromCli;
  }
  const downloaded = join(cache, "citius-signed-in-crm", VERSION, EXECUTABLE);
  if (!existsSync(downloaded)) {
    await downloadBackend(dirname(downloaded));
  }
  return downloaded;
}

async function answers(url: string) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

/** Starts an empty database on loopback only, with keys that exist for this run alone. */
export async function startBackend(options: {
  executable: string;
  folder: string;
  port: number;
  /** Where the backend answers HTTP, behind the proxy on `sitePort`. */
  privateSitePort: number;
  sitePort: number;
}): Promise<LocalBackend> {
  const { executable, folder, port, privateSitePort, sitePort } = options;
  const url = `http://127.0.0.1:${port}`;
  const siteUrl = `http://127.0.0.1:${sitePort}`;
  const instanceSecret = randomBytes(32).toString("hex");
  const keyFile = join(folder, "admin.key");
  await runToEnd(
    executable,
    ["keygen", "admin-key", "--instance-name", INSTANCE_NAME, "--instance-secret", instanceSecret],
    { env: process.env, log: keyFile }
  );
  const adminKey = readFileSync(keyFile, "utf8").trim().split("\n").at(-1) ?? "";
  const started = await startProcess(
    executable,
    [
      "--interface",
      "127.0.0.1",
      "--port",
      String(port),
      "--site-proxy-port",
      String(privateSitePort),
      "--convex-origin",
      url,
      "--convex-site",
      siteUrl,
      "--instance-name",
      INSTANCE_NAME,
      "--instance-secret",
      instanceSecret,
      "--local-storage",
      join(folder, "files"),
      "--disable-beacon",
      join(folder, "database.sqlite3"),
    ],
    {
      // Convex stops a read after one second, which a machine this busy can pass without a fault.
      env: { ...process.env, DATABASE_UDF_USER_TIMEOUT_SECONDS: "10" },
      log: join(folder, "backend.log"),
    }
  );
  startSiteProxy({ port: sitePort, target: `http://127.0.0.1:${privateSitePort}` });
  await waitUntil("the Convex backend", started, () => answers(`${url}/version`));
  return { adminKey, process: started, siteUrl, url };
}

/** Sets the functions' environment over loopback, so no value shows in a process list. */
export async function setBackendEnvironment(
  backend: LocalBackend,
  values: Readonly<Record<string, string>>
) {
  const changes = Object.entries(values).map(([name, value]) => ({ name, value }));
  const response = await fetch(`${backend.url}/api/update_environment_variables`, {
    body: JSON.stringify({ changes }),
    headers: { authorization: `Convex ${backend.adminKey}`, "content-type": "application/json" },
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`Setting the backend environment returned HTTP ${response.status}`);
  }
}
