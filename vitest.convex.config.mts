import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Convex runs in UTC, and a period starts at midnight there. The test workers take this over.
process.env.TZ = "UTC";
// Every deployment has a key, and saving a guest needs it. This one is made up, for tests alone.
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // As in tsconfig.json: a test may follow a link of the Staff Workspace to the list behind it.
  resolve: { alias: { "@": folder("./src"), "@convex": folder("./convex") } },
  test: {
    environment: "edge-runtime",
    fileParallelism: true,
    include: ["convex/**/*.convex.integration.ts", "src/**/*.convex.integration.ts"],
    pool: "forks",
    setupFiles: ["./config/test/overlapping-database.setup.ts"],
    testTimeout: 15_000,
  },
});
