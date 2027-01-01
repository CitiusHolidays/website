import { fileURLToPath } from "node:url";
import { transformWithOxc } from "vite";
import { defineConfig } from "vitest/config";
import { workersFor } from "./config/test/run-share";

// The test workers take these over. Convex runs in UTC, and a period starts at midnight there.
// React's production build is the one staff use, and draws a step in less time.
Object.assign(process.env, {
  NEXT_PUBLIC_APP_URL: "https://citius.test",
  NODE_ENV: "production",
  TZ: "UTC",
});

const folder = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Next.js reads JSX in a `.js` file. Vite has to be told. */
const jsxInJs = {
  enforce: "pre" as const,
  name: "jsx-in-js",
  transform: (code: string, id: string) =>
    id.includes("/src/") && id.endsWith(".js")
      ? transformWithOxc(code, id, { jsx: { runtime: "automatic" }, lang: "jsx" })
      : null,
};

export default defineConfig({
  // The site's own PostCSS plugins are for Next.js. A CSS module needs only its class names here.
  css: { postcss: { plugins: [] } },
  plugins: [jsxInJs],
  resolve: { alias: { "@": folder("./src"), "@convex": folder("./convex") } },
  test: {
    environment: "happy-dom",
    environmentOptions: {
      happyDOM: { height: 800, url: "https://citius.test/portal", width: 1280 },
    },
    include: ["src/flows/**/*.flow.tsx"],
    maxWorkers: workersFor("flows"),
    setupFiles: ["src/flows/browserGaps.ts"],
    testTimeout: 30_000,
  },
});
