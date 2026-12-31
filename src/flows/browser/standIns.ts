import { fileURLToPath } from "node:url";
import { modulesThatRequire } from "./convexRuntime";
import { modulesThatRemember } from "./pageState";

const NEXT_HEADERS = /node_modules\/next\/headers\.js$/;
const NEXT_NAVIGATOR = /next\/dist\/client\/components\/navigator\.js$/;
const NEXT_LINKS = /next\/dist\/client\/components\/links\.js$/;
const NEXT_LINK = /node_modules\/next\/link\.js$/;
const NEXT_DYNAMIC = /node_modules\/next\/dynamic\.js$/;
const NEXT_CONNECTION = /node_modules\/next\/dist\/server\/request\/connection\.js$/;

/**
 * What a flow swaps, and nothing else: the parts of the app that need a server request, a socket or
 * Next.js's own router. Each stand-in says why in its file. Runs before anything imports the app.
 */
const HERE = {
  authServer: import.meta.resolve("./stand-ins/authServer.ts"),
  backend: import.meta.resolve("./stand-ins/backend.ts"),
  convexClientProvider: import.meta.resolve("./stand-ins/convexClientProvider.tsx"),
  convexNextjs: import.meta.resolve("./stand-ins/convexNextjs.ts"),
  nextHeaders: import.meta.resolve("./stand-ins/nextHeaders.ts"),
  nextLinks: import.meta.resolve("./stand-ins/nextLinks.ts"),
  nextNavigator: import.meta.resolve("./stand-ins/nextNavigator.ts"),
};

const SWAPPED: ReadonlyArray<readonly [RegExp, string]> = [
  [/src\/lib\/auth-server\.js$/, fileURLToPath(HERE.authServer)],
  [/e2e\/helpers\/backend\.ts$/, fileURLToPath(HERE.backend)],
  [/node_modules\/convex\/dist\/(?:esm|cjs)\/nextjs\/index\.js$/, fileURLToPath(HERE.convexNextjs)],
  [
    /src\/components\/providers\/ConvexClientProvider\.js$/,
    fileURLToPath(HERE.convexClientProvider),
  ],
];

/** Matches these files and no others. */
const anyOf = (paths: Iterable<string>) =>
  new RegExp(
    `^(?:${[...paths].map((path) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`
  );

export function installStandIns() {
  const remembering = modulesThatRemember(process.cwd());
  const requiring = modulesThatRequire(process.cwd());
  globalThis.Bun.plugin({
    name: "flow stand-ins",
    setup(build) {
      for (const [filter, path] of SWAPPED) {
        build.onLoad({ filter }, () => ({
          contents: `export * from ${JSON.stringify(path)};`,
          loader: "js",
        }));
      }
      build.onLoad({ filter: anyOf(remembering.keys()) }, ({ path }) => {
        const module = remembering.get(path);
        if (!module) {
          throw new Error(`${path} was not read before it was loaded`);
        }
        return module;
      });
      if (requiring.size > 0) {
        build.onLoad({ filter: anyOf(requiring.keys()) }, ({ path }) => ({
          contents: requiring.get(path) ?? "",
          loader: "ts",
        }));
      }
      build.onLoad({ filter: NEXT_HEADERS }, () => ({
        contents: `export * from ${JSON.stringify(fileURLToPath(HERE.nextHeaders))};`,
        loader: "js",
      }));
      build.onLoad({ filter: NEXT_NAVIGATOR }, () => ({
        contents: `module.exports = require(${JSON.stringify(fileURLToPath(HERE.nextNavigator))});`,
        loader: "js",
      }));
      build.onLoad({ filter: NEXT_LINKS }, () => ({
        contents: `module.exports = require(${JSON.stringify(fileURLToPath(HERE.nextLinks))});`,
        loader: "js",
      }));
      // The bundler gives an App Router page these two. The files Node finds are the older router's.
      build.onLoad({ filter: NEXT_LINK }, () => ({
        contents: `module.exports = require("./dist/client/app-dir/link");`,
        loader: "js",
      }));
      build.onLoad({ filter: NEXT_DYNAMIC }, () => ({
        contents: `module.exports = require("./dist/shared/lib/app-dynamic");`,
        loader: "js",
      }));
      build.onLoad({ filter: NEXT_CONNECTION }, () => ({
        contents: "exports.connection = () => Promise.resolve();",
        loader: "js",
      }));
      build.module("pdfjs-dist", async () => ({
        exports: await import("./stand-ins/pdfjs"),
        loader: "object",
      }));
      build.module("@playwright/test", async () => ({
        exports: await import("./testApi"),
        loader: "object",
      }));
    },
  });
}
