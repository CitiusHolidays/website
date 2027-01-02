import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHILD_TEST_TIMEOUT_MS, runChild } from "../../test-helpers/runChild";
import { findBloodyTsc, passesQuickly } from "./typecheck";

describe("Quick type check", () => {
  const name = "bloody-tsc-test-build";
  let folder = "";
  let archive = new Uint8Array();
  let server: ReturnType<typeof globalThis.Bun.serve>;
  let asked = 0;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "citius-typecheck-"));
    mkdirSync(join(folder, name));
    // Passes a project called good, and nothing else.
    writeFileSync(
      join(folder, name, "bloody-tsc"),
      '#!/bin/sh\nfor last; do :; done\n[ "$last" = good ]\n',
      { mode: 0o755 }
    );
    const path = join(folder, "made.tar.gz");
    expect((await runChild("tar", ["-czf", path, "-C", folder, name])).status).toBe(0);
    archive = new Uint8Array(readFileSync(path));
    server = globalThis.Bun.serve({
      fetch(request) {
        asked += 1;
        return new URL(request.url).pathname.endsWith(`/v0.2.3/${name}.tar.gz`)
          ? new Response(archive)
          : new Response("none", { status: 404 });
      },
      port: 0,
    });
  }, CHILD_TEST_TIMEOUT_MS);

  afterAll(async () => {
    await server.stop(true);
    rmSync(folder, { force: true, recursive: true });
  });

  const options = (cache: string, build: { name: string; sha256: string }) => ({
    build,
    cache: join(folder, cache),
    releases: String(server.url),
  });
  const right = () => createHash("sha256").update(archive).digest("hex");

  test("Downloads the pinned program once and trusts only its clean pass", async () => {
    const before = asked;
    const program = await findBloodyTsc(options("kept", { name, sha256: right() }));
    expect(await findBloodyTsc(options("kept", { name, sha256: right() }))).toBe(program);
    expect(asked - before).toBe(1);
    if (!program) {
      throw new Error("The program was not kept");
    }
    expect(passesQuickly(program, "good", folder)).toBe(true);
    expect(passesQuickly(program, "bad", folder)).toBe(false);
    expect(passesQuickly(join(folder, "missing"), "good", folder)).toBe(false);
  });

  test("Keeps nothing of a file with another hash, a missing one, or a computer without a build", async () => {
    expect(await findBloodyTsc(options("other", { name, sha256: "0".repeat(64) }))).toBeNull();
    expect(await findBloodyTsc(options("other", { name: "gone", sha256: right() }))).toBeNull();
    expect(readdirSync(join(folder, "other"))).toEqual([]);
    expect(existsSync(join(folder, "other"))).toBe(true);
  });

  test("CI asks TypeScript itself", () => {
    expect(readFileSync(join(import.meta.dir, "typecheck.ts"), "utf8")).toContain(
      "parsed.values.official || process.env.CI"
    );
  });
});
