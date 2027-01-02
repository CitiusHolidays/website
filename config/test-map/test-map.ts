import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import { discoverConvexRegistrations } from "../release/convex-registration-inventory";

/**
 * How far the tests go, read from the code each time it is asked. "yes": a test runs this very thing
 * by name. "part": a test only loads it on the way to something else. "no": nothing does.
 * "yes" does not say that a fault there is caught. Only breaking the code on purpose shows that.
 */
export type Reach = "no" | "part" | "yes";

export interface MapEntry {
  kind: string;
  name: string;
  reach: Reach;
}

const CLI = {
  command: "bun run test:map --",
  description: "Show which pages, forms, functions, jobs and routes the tests run, and which not.",
  options: [
    { description: "List every entry that is not fully run", name: "gaps", type: "boolean" },
    {
      description: "Keep the functions that no test names today as known gaps",
      name: "accept",
      type: "boolean",
    },
    { description: "Emit machine-readable output", name: "json", type: "boolean" },
  ],
} as const;

const CODE = /\.(?:[jt]sx?|mjs)$/;
const ENDING = /\.[jt]sx?$/;
const TEST = /\.test\.[jt]sx?$|\.convex\.integration\.ts$|\.flow\.tsx$/;
const NOT_READ = /node_modules|_generated|\.next/;
const IMPORT = /(?:from|import|import\()\s*["']([^"']+)["']/g;
const COMMENT = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
const OURS = /^@\//;
const OUR_BACKEND = /^@convex\//;
const NEARBY = /^\.\.?\//;
const ENDINGS = ["", ".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js"];
const PAGE = /^src\/app\/.*\/page\.(?:js|tsx)$/;
const ROUTE = /^src\/app\/.*\/route\.(?:js|ts)$/;
/** The flows that fill in a form, or leave it, take it from this list. */
const LISTED_FORMS = "src/flows/staffForms.ts";
const FORM = /<form\b|<PortalForm\b/;
/** Words and pictures of one email, or a call that hands an email over to be sent. */
const EMAIL = /\bhtml\b[\s\S]*\bsubject\b|\bsubject\b[\s\S]*\bhtml\b/;
const SITE_OR_BACKEND = /^(?:convex|src\/(?:app\/api|lib))\//;
const STAFF_SCREENS = "src/components/portal/";
const JOB = /scheduledJob\("([^"]+)"\)/g;
const WEB_ROUTE = /http\.route\(\{\s*handler: (\w+)[\s\S]*?path(?:Prefix)?: ("[^"]+"|\w+)/g;
const RECORDS = "convex/everyFunction/records";
const FACTORIES = new Set(["crm/commercialFiles.ts:mutationWithAccess"]);

function filesIn(root: string, folder: string): string[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = `${folder}/${entry.name}`;
    if (NOT_READ.test(path)) {
      return [];
    }
    return entry.isDirectory() ? filesIn(root, path) : [path];
  });
}

/** The file that an import names, when it is one of ours. */
function resolveImport(from: string, target: string, known: ReadonlyMap<string, string>) {
  const path = target
    .replace(OURS, "src/")
    .replace(OUR_BACKEND, "convex/")
    .replace(NEARBY, (dots) => `${dirname(from)}/${dots}`);
  const place = normalize(path);
  return ENDINGS.map((ending) => place + ending).find((candidate) => known.has(candidate));
}

/** Tests that read a folder and run all that is in it, a new file too. */
const RUN_BY_FOLDER = [
  { of: /^src\/app\/.*route\.(?:js|ts)$/, test: "src/app/everyRoute.test.ts" },
  { of: /^src\/app\/.*page\.(?:js|tsx)$/, test: "src/app/everyPage.test.ts" },
];

/** Files that a test imports itself, and all that they load in turn. */
function reachOfTests(sources: ReadonlyMap<string, string>) {
  const imports = new Map<string, string[]>();
  for (const [file, source] of sources) {
    const found = [...source.matchAll(IMPORT)].flatMap(([, target]) => {
      const resolved = resolveImport(file, target, sources);
      return resolved ? [resolved] : [];
    });
    imports.set(file, found);
  }
  const direct = new Set<string>();
  const loaded = new Set<string>();
  const visit = (file: string) => {
    if (!loaded.has(file)) {
      loaded.add(file);
      for (const next of imports.get(file) ?? []) {
        visit(next);
      }
    }
  };
  for (const file of sources.keys()) {
    if (TEST.test(file)) {
      for (const next of imports.get(file) ?? []) {
        direct.add(next);
      }
      visit(file);
    }
  }
  const inFolder = (file: string) =>
    RUN_BY_FOLDER.some(({ of, test }) => of.test(file) && sources.has(test));
  return (file: string): Reach => {
    if (direct.has(file) || inFolder(file)) {
      return "yes";
    }
    return loaded.has(file) ? "part" : "no";
  };
}

/** Backend functions: run by the records, or called by their name in a test. */
function backendEntries(
  root: string,
  sources: ReadonlyMap<string, string>,
  reach: (file: string) => Reach
): MapEntry[] {
  const records = existsSync(join(root, RECORDS))
    ? filesIn(root, RECORDS)
        .map((file) => readFileSync(join(root, file), "utf8"))
        .join("\n")
    : "";
  const ran = new Set(
    [...records.matchAll(/^(?:\s+(?:then|sends) )?([\w/]+:\w+)/gm)].map(([, id]) => id)
  );
  const tests = [...sources]
    .filter(([file]) => TEST.test(file))
    .map(([, source]) => source.replace(COMMENT, ""));
  const called = new Set(
    tests.flatMap((source) => [
      ...[...source.matchAll(/\b(?:api|internal)\.([\w.]+)/g)].map(([, path]) => {
        const parts = path.split(".");
        return `${parts.slice(0, -1).join("/")}:${parts.at(-1)}`;
      }),
      ...[...source.matchAll(/["'`]([\w/]+:\w+)["'`]/g)].map(([, id]) => id),
    ])
  );
  const words = new Set(tests.flatMap((source) => source.match(/\b[a-z]\w{5,}\b/g) ?? []));
  return discoverConvexRegistrations(join(root, "convex"), FACTORIES)
    .filter(({ module }) => !module.startsWith("crm/e2e"))
    .map(({ kind, module, name }) => {
      const id = `${module}:${name}`;
      const loaded: Reach =
        words.has(name) || reach(`convex/${module}.ts`) !== "no" ? "part" : "no";
      return {
        kind: kind.startsWith("internal") ? "backend, inside" : "backend, public",
        name: id,
        reach: ran.has(id) || called.has(id) ? "yes" : loaded,
      };
    });
}

export function readTestMap(root: string): MapEntry[] {
  const files = ["src", "convex", "test-helpers"].flatMap((folder) => filesIn(root, folder));
  const sources = new Map(
    files
      .filter((file) => CODE.test(file))
      .map((file) => [file, readFileSync(join(root, file), "utf8")])
  );
  const reach = reachOfTests(sources);
  const own = [...sources].filter(([file]) => !TEST.test(file));
  const backend = backendEntries(root, sources, reach);
  const runsAFunctionOf = (file: string) => {
    const module = file.replace("convex/", "").replace(ENDING, "");
    return backend.some(({ name, reach: ran }) => name.startsWith(`${module}:`) && ran === "yes");
  };
  const reachOf = (id: string) => backend.find(({ name }) => name === id)?.reach ?? "no";
  const jobs = [...(sources.get("convex/crons.ts") ?? "").matchAll(JOB)].map(([, id]) => id);
  const webPaths = new Map(
    [...(sources.get("convex/http.ts") ?? "").matchAll(WEB_ROUTE)].map(([, name, path]) => [
      name,
      path.replaceAll('"', ""),
    ])
  );
  const testText = [...sources]
    .filter(([file]) => TEST.test(file) || file === LISTED_FORMS)
    .map(([, source]) => source);
  /** A flow that opens a form through its page names the form's file. */
  const isNamed = (file: string) =>
    testText.some((source) => source.includes(`"${file.replace(STAFF_SCREENS, "")}": (`));
  const pick = (kind: string, matches: (file: string, source: string) => boolean): MapEntry[] =>
    own
      .filter(([file, source]) => matches(file, source))
      .map(([file]) => ({ kind, name: file, reach: isNamed(file) ? "yes" : reach(file) }));
  return [
    ...pick("page", (file) => PAGE.test(file)),
    ...pick("web route", (file) => ROUTE.test(file)),
    ...pick("form", (file, source) => FORM.test(source) && !TEST.test(file)),
    ...pick("email", (file, source) => SITE_OR_BACKEND.test(file) && EMAIL.test(source)).map(
      (entry) => (runsAFunctionOf(entry.name) ? { ...entry, reach: "yes" as const } : entry)
    ),
    ...backend,
    ...jobs.map((id): MapEntry => ({ kind: "scheduled job", name: id, reach: reachOf(id) })),
    ...[...webPaths.keys()].map(
      (name): MapEntry => ({
        kind: "backend web route",
        name,
        reach: testText.some((source) => source.includes(webPaths.get(name) ?? name))
          ? "yes"
          : "part",
      })
    ),
  ];
}

const KNOWN_GAPS = join(import.meta.dir, "known-gaps.json");

/** Backend functions that other functions run in tests, but that no test calls by name. */
export const gapsIn = (entries: readonly MapEntry[]) =>
  entries.filter(({ reach }) => reach !== "yes").map(({ kind, name }) => `${kind} ${name}`);

export const readKnownGaps = (): string[] => JSON.parse(readFileSync(KNOWN_GAPS, "utf8"));

export function formatTestMap(entries: readonly MapEntry[], withGaps: boolean) {
  const kinds = [...new Set(entries.map(({ kind }) => kind))];
  const lines = [
    "| What | All | Run by name | Only loaded | Not at all |",
    "|---|---|---|---|---|",
  ];
  for (const kind of kinds) {
    const count = (reach: Reach) =>
      entries.filter((entry) => entry.kind === kind && entry.reach === reach).length;
    const all = entries.filter((entry) => entry.kind === kind).length;
    lines.push(`| ${kind} | ${all} | ${count("yes")} | ${count("part")} | ${count("no")} |`);
  }
  const gaps = entries.filter(({ reach }) => reach !== "yes");
  return withGaps
    ? [...lines, "", ...gaps.map(({ kind, name, reach }) => `- ${reach}: ${kind} ${name}`)].join(
        "\n"
      )
    : lines.join("\n");
}

if (import.meta.main) {
  const { help, values } = parseCliArguments(process.argv.slice(2), CLI);
  const entries = help ? [] : readTestMap(join(import.meta.dir, "../.."));
  if (values.accept) {
    writeFileSync(KNOWN_GAPS, `${JSON.stringify(gapsIn(entries).sort(), null, 2)}\n`);
  }
  const text = values.json
    ? JSON.stringify(entries, null, 2)
    : formatTestMap(entries, Boolean(values.gaps));
  process.stdout.write(`${help ? formatCliHelp(CLI) : text}\n`);
}
