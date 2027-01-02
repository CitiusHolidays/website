import { takeShare, turnFor } from "./run-share";
import { runConvexSuite } from "./run-target-neutral-tests";

/** `bun run test:convex`, whole or for the files and options after it. A few files do not wait for their turn. */
const chosen = process.argv.slice(2);
takeShare(false);
await turnFor(chosen);
process.exitCode = runConvexSuite(chosen);
