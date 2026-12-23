import { defineConfig } from "vitest/config";

// Convex runs in UTC, and a period starts at midnight there. The test workers take this over.
process.env.TZ = "UTC";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    fileParallelism: false,
    include: ["convex/**/*.convex.integration.ts"],
  },
});
