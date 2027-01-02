import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BUN_TIMINGS, FIRST_TIMINGS } from "./bun-suite";

/**
 * `bun run test:timings` after a whole `bun run test`: keeps how long each test file took in this checkout as
 * the first timings, which divide the Bun tests between CI's jobs. Files that are gone are left out.
 */
const root = resolve(import.meta.dir, "../..");
const { files, version } = JSON.parse(readFileSync(join(root, BUN_TIMINGS), "utf8"));
const there = Object.entries<number>(files)
  .filter(([file]) => globalThis.Bun.file(join(root, file)).size > 0)
  .sort(([one], [other]) => (one < other ? -1 : 1));
writeFileSync(
  FIRST_TIMINGS,
  `${JSON.stringify({ files: Object.fromEntries(there), version }, null, 2)}\n`
);
console.log(
  `${there.length} files, ${Math.round(there.reduce((sum, [, ms]) => sum + ms, 0) / 1000)} s`
);
