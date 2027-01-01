/**
 * The signed-in specs that need a real browser on a real backend, and why. Every other spec runs in
 * memory with `bun run test:crm-flows`, so a new spec needs no line here.
 */
export const REAL_BROWSER_SPECS = {
  "auth-smoke.spec.ts": "Real sign-in for every role, and sign-out",
  "customer-account-confirmed-trip.spec.ts": "A customer's own sign-in and page, outside the CRM",
  "customer-account-layout.spec.ts":
    "How a customer's own pages are drawn: a flow opens only the CRM",
  "customer-and-recovery.spec.ts": "A customer's own page, and the real password reset email",
  "journeys/bell.spec.ts": "Where a pop-up opens, which is worked out from the real layout",
  "journeys/earlyTap.spec.ts": "A tap before React has started the server's page",
  "journeys/newButtons.spec.ts": "A press before React has started the server's page",
  "journeys/serverPages.spec.ts":
    "Every page as the server draws it: a flow draws in a browser window only",
  "live-connection.spec.ts": "A live connection: one person saves and another's open page changes",
  "passport-upload.spec.ts":
    "A file through the browser to Convex storage, which refuses a wrong one",
  "sacred-bharat-guest-merge.spec.ts": "A guest's own browser storage, and a customer's sign-in",
  "staff-workspace-performance.spec.ts": "Bytes and times of the production build",
  "tour-photos.spec.ts": "Photos through the browser to Convex storage, from staff and a traveller",
} as const;

/** In no signed-in run. docs/E2E_TESTING.md says why. */
export const UNUSED_SPECS = ["public-interface-accessibility.spec.ts"] as const;

const NOT_IN_MEMORY: readonly string[] = [...Object.keys(REAL_BROWSER_SPECS), ...UNUSED_SPECS];

/** Whether a spec, named from e2e/specs, runs in memory. */
export const runsInMemory = (spec: string) =>
  spec.endsWith(".spec.ts") && !NOT_IN_MEMORY.includes(spec);

const HOLDS_TEST = /^\s*test\(/m;
/** Bun leaves comments out as it reads a file, so a test inside one is none. */
const withoutComments = (source: string) =>
  new globalThis.Bun.Transpiler({ loader: "ts" }).transformSync(source);

/** A spec that nobody runs must not look like one that passed. One in memory says so as it loads. */
export function problemsWithSpecs(files: readonly string[], read: (spec: string) => string) {
  const misnamed = files
    .filter((file) => !file.endsWith(".spec.ts"))
    .map((file) => `${file} does not end in .spec.ts, so nothing runs it`);
  const named = Object.keys(REAL_BROWSER_SPECS).flatMap((spec) => {
    if (!files.includes(spec)) {
      return [`${spec} is named in realBrowserSpecs.ts and is not there`];
    }
    return HOLDS_TEST.test(withoutComments(read(spec))) ? [] : [`${spec} holds no test`];
  });
  return [...misnamed, ...named];
}
