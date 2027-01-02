import { spawnSync } from "node:child_process";
import { takeShare, turnFor, workersFor } from "./run-share";
import { turnInput } from "./turn";

/**
 * `bun config/test/in-turn.ts bun test --parallel=WORKERS ... -- [chosen files]` runs the plain Bun command of package.json
 * with the number of workers that fit now, and in turn with the other checks.
 */
const given = process.argv.slice(2);
const end = given.indexOf("--");
const chosen = given.slice(end + 1);
takeShare(false);
await turnFor(chosen);
const [command = "", ...args] = given
  .slice(0, end)
  .map((argument) => argument.replace("WORKERS", String(workersFor("bun"))));
process.exitCode =
  spawnSync(command, [...args, ...chosen], { stdio: [turnInput(), "inherit", "inherit"] }).status ??
  1;
