import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatCliHelp, parseCliArguments } from "../commands/cli";
import { type Contents, codeDoubt, newTestDoubt, TEST_FILE, testDoubt } from "./harmless";
import { testsChangedWithCode, weakerChecks } from "./warning-signs";

/**
 * Says whether a change needs a second reader, why, and which files to read first. It names what is
 * sensitive, and it lets a change go only when every file is of a kind known to be harmless. All
 * else is needed. It decides nothing about merging: the owner approves every merge.
 */
export interface ChangedFile {
  added: readonly string[];
  /** The whole file before and after. Without it nothing about a changed file is proven. */
  contents?: () => Contents;
  path: string;
  /** Where a renamed file was before. */
  previousPath?: string;
  removed: readonly string[];
  status: "added" | "changed" | "deleted" | "renamed";
}

export interface ReviewReason {
  paths: string[];
  risk: string;
  why: string;
}

export interface ReviewAnswer {
  needed: boolean;
  readFirst: string[];
  reasons: ReviewReason[];
}

interface Topic {
  path?: RegExp;
  /** A few words for the one-line answer. */
  risk: string;
  /** Words in the changed lines of product code, for a sensitive change in a plain-looking file. */
  text?: RegExp;
  why: string;
}

/** By risk: what does the most harm comes first, in the answer and in the reading list. */
const TOPICS: readonly Topic[] = [
  {
    path: /payment|cashfree|invoice|refund|expense|booking|money|currency|price|pricing|finance|create-order|receipt/i,
    risk: "money",
    text: /amount|currency|formatMoney|refund|invoice|price|₹|\bINR\b|\bUSD\b|payment|\bpaid\b|balance/i,
    why: "It touches money.",
  },
  {
    path: /auth|sign-?in|login|session|password|permission|role|access|staffUsers|scope|visibility|proxy\.js|security|secret|identity|encrypt|crypto/i,
    risk: "sign-in and permissions",
    text: /permission|requireStaff|\brole|authUserId|identity|password|session|\bsecret|token|canSee|canEdit|canDelete|canManage|FORBIDDEN|UNAUTHORIZED|encrypt/i,
    why: "It touches sign-in, roles or what someone may see.",
  },
  {
    path: /retention|erasure|deletion|delete|purge|cleanup|anonymi/i,
    risk: "deletion and retention",
    text: /db\.delete|storage\.delete|\bremove[A-Z]\w*\(|\bdelete[A-Z]\w*\(|retention|anonymi[sz]|erase|purge/,
    why: "It touches deleting or how long something is kept.",
  },
  {
    path: /passport|traveller|guest|contact|phone|profile|consent|visa/i,
    risk: "personal data",
    text: /passport|phoneNumber|contactNo|\bemail\b|dateOfBirth|birth|homeAddress|marketingConsent/i,
    why: "It touches what we know about a person.",
  },
  {
    path: /email|message|notif|consent|invite|whats?app|sms|sent(?:Api|Dm)|nudge|announcement|outbox/i,
    risk: "messages to people",
    text: /consent|sendEmail|resend|notification|opt-?out|unsubscribe|invite|whatsapp/i,
    why: "It touches messages, notices or consent.",
  },
  {
    path: /schema\.ts$|migration|backfill|repair|recount|projection/i,
    risk: "stored data and migrations",
    text: /defineTable|\.index\(|\bdb\.(?:insert|patch|replace)\(|WithE2eOwnership\(/,
    why: "It changes stored data, its shape or a migration.",
  },
  {
    path: /^tools\/|^config\/|^\.husky\/|^\.claude\/|^test-helpers\/|^AGENTS\.md$|^docs\/agents\/|^docs\/VERIFICATION\.md$|baseline|ratchet|allowance|^(?:biome\.json|oxlint\.config\.ts|knip\.jsonc|doctor\.config\.json|lint-staged\.config\.mjs|tsconfig\.json|playwright\.config\.ts|vitest\.\S+|bunfig\.toml|\.madgerc|\.gitattributes)$|(?:^|\/)(?:\.gitignore|\.prettierrc|eslint\.config\.\w+|tsconfig\.json|bunfig\.toml)$/i,
    risk: "the checks themselves",
    text: /eslint-disable|oxlint-disable|biome-ignore|react-doctor-disable|@ts-(?:ignore|expect-error|nocheck)|\bas any\b/,
    why: "It changes the guards, their lists, the test settings, or switches a check off.",
  },
  {
    path: /import|export|spreadsheet|workbook|ocr|extraction|parser|parse|upload|attachment|file(?:Validation|Policy)/i,
    risk: "imports and files",
    text: /FileReader|arrayBuffer|exceljs|\bparse[A-Z]\w*\(/,
    why: "It reads or writes files or sheets.",
  },
  {
    path: /privacy|terms|policy|policies|legal|faq|pilgrimage|sacred-bharat\/data|src\/data\/|emails\//i,
    risk: "public promises",
    text: /privacy|terms and conditions|guarantee|insur|licen[cs]e|GST\b|per person|cancellation|liabilit|safe(?:ty|st)\b|certified|accredit/i,
    why: "It changes public promises: legal, price or safety text.",
  },
  {
    path: /^\.github\/|^vercel\.json$|^convex\.json$|^next\.config|^src\/proxy|environment|^RELEASE\.md$|^scripts\/|operationalControl|crons\.ts$/i,
    risk: "the live site's settings",
    why: "It changes a workflow, a deploy, a schedule or the settings of the live site.",
  },
  {
    path: /^(?:package\.json|bun\.lock|patches\/|vendor\/|citius-blog\/(?:package\.json|bun\.lock))/,
    risk: "packages",
    why: "It changes the packages the site is built from.",
  },
];

/** The names of the risks, in order. The table in docs/agents/second-reader.md must match. */
export const RISKS = TOPICS.map(({ risk }) => risk);
/** All that goes without a second reader, as the answer and that page both say it. */
export const GOES_WITHOUT =
  "new or edited documents, added tests, or changes to comments or code formatting only";

const PLAIN_DOCUMENT = /^(?:docs|diagrams)\/.*\.(?:md|svg|png|excalidraw)$/;
/** The digest of the backend's source that a test keeps in step. It says nothing by itself. */
const FINGERPRINT = "convex/e2eDeploymentIdentity.ts";
const DIGEST_LINE = /[0-9a-f]{64}/;
/** Even comments and layout deserve a look when this many lines change. */
const MOST_LINES = 80;

/** The words are the site's own. A guard that names `refund` in its text does not touch money. */
const PRODUCT = /^(?:src|convex|citius-blog)\//;

/** A guard named after currency touches the checks, not money. */
const TOOLING = /^(?:tools|config|\.husky|\.claude|test-helpers)\//;
const TOOLING_RISKS = new Set(["packages", "the checks themselves", "the live site's settings"]);

const linesOf = ({ added, removed }: ChangedFile) => [...added, ...removed];
const pathsOf = ({ path, previousPath }: ChangedFile) =>
  previousPath ? [path, previousPath] : [path];

/**
 * Null when the change is proven to be of a harmless kind (harmless.ts names them); otherwise what
 * is not known about it. A kind of change nobody thought of has no proof, so it asks for a reader.
 */
function doubt(file: ChangedFile): string | null {
  if (file.status === "deleted" || file.status === "renamed") {
    return "It moves or removes a file.";
  }
  if (PLAIN_DOCUMENT.test(file.path)) {
    return null;
  }
  const isTest = TEST_FILE.test(file.path);
  if (file.status === "added") {
    // Every line of a new file is an added line.
    return isTest
      ? newTestDoubt(file.path, file.added.join("\n"))
      : "It adds a file that is not a plain test.";
  }
  if (!file.contents) {
    return "It is not a kind of change known to be harmless.";
  }
  if (isTest) {
    return testDoubt(file.path, file.contents());
  }
  return linesOf(file).length > MOST_LINES
    ? "It changes a lot of one file."
    : codeDoubt(file.path, file.contents());
}

function isNewFingerprint(file: ChangedFile) {
  return (
    file.path === FINGERPRINT &&
    file.status === "changed" &&
    linesOf(file).every((line) => DIGEST_LINE.test(line))
  );
}

/** The topics a file belongs to. Outside product code only the path counts, not the words. */
function topicsOf(file: ChangedFile) {
  const isWords = TEST_FILE.test(file.path) || !PRODUCT.test(file.path);
  return TOPICS.filter(({ path, risk, text }) => {
    if (TOOLING.test(file.path) && !TOOLING_RISKS.has(risk)) {
      return false;
    }
    if (path && pathsOf(file).some((name) => path.test(name))) {
      // A test that only gains lines cannot change money or access, whatever it is called.
      return !TEST_FILE.test(file.path) || doubt(file) !== null;
    }
    return Boolean(text && !isWords && linesOf(file).some((line) => text.test(line)));
  });
}

export function reviewAnswer(files: readonly ChangedFile[]): ReviewAnswer {
  const byReason = new Map<string, string[]>();
  const add = (why: string, path: string) =>
    byReason.set(why, [...(byReason.get(why) ?? []), path]);
  const order = new Map(TOPICS.map(({ why }, index) => [why, index]));
  for (const file of files.filter((changed) => !isNewFingerprint(changed))) {
    const topics = topicsOf(file);
    for (const { why } of topics) {
      add(why, file.path);
    }
    const unknown = topics.length === 0 ? doubt(file) : null;
    if (unknown) {
      add(unknown, file.path);
    }
  }
  if (files.length === 0) {
    byReason.set("No change was found, so there is nothing to judge.", []);
  }
  const place = (why: string) => order.get(why) ?? TOPICS.length;
  const riskOf = new Map(TOPICS.map(({ risk, why }) => [why, risk]));
  const reasons = [...byReason]
    .map(([why, paths]) => ({ paths, risk: riskOf.get(why) ?? why, why }))
    .sort((left, right) => place(left.why) - place(right.why));
  const size = new Map(files.map((file) => [file.path, linesOf(file).length]));
  const readFirst = [
    ...new Set(
      reasons.flatMap(({ paths }) =>
        [...paths].sort(
          (left, right) =>
            Number(TEST_FILE.test(left)) - Number(TEST_FILE.test(right)) ||
            (size.get(right) ?? 0) - (size.get(left) ?? 0)
        )
      )
    ),
  ];
  return { needed: reasons.length > 0, readFirst, reasons };
}

const FILE_START = /^diff --git /m;
const HUNK_START = /^(?=@@ )/m;
const BOTH_NAMES = /^a\/(.*?) b\/(.*)$/m;
const RENAMED_FROM = /^rename from (.*)$/m;
const RENAMED_TO = /^rename to (.*)$/m;
const NAME_AFTER = /^\+\+\+ b\/(.*?)\t?$/m;
const BINARY = /^(?:Binary files|GIT binary patch)/m;
const NEW_FILE = /^new file mode/m;
const DELETED_FILE = /^deleted file mode/m;

function changeStatus(head: string, previousPath: string | undefined): ChangedFile["status"] {
  if (previousPath) {
    return "renamed";
  }
  if (NEW_FILE.test(head)) {
    return "added";
  }
  return DELETED_FILE.test(head) ? "deleted" : "changed";
}

/** Reads `git diff --unified=0` with names kept whole. */
export function readDiff(diff: string): ChangedFile[] {
  return diff
    .split(FILE_START)
    .slice(1)
    .map((block) => {
      const [head = "", ...hunks] = block.split(HUNK_START);
      const name = (pattern: RegExp) => pattern.exec(head)?.[1];
      const [, before = "", after = ""] = BOTH_NAMES.exec(head) ?? [];
      const previousPath = name(RENAMED_FROM);
      const lines = hunks.flatMap((hunk) => hunk.split("\n").slice(1));
      const pick = (sign: string) =>
        lines.filter((line) => line.startsWith(sign)).map((line) => line.slice(1));
      return {
        added: BINARY.test(head) ? ["(binary)"] : pick("+"),
        path: name(RENAMED_TO) ?? name(NAME_AFTER) ?? (after || before),
        previousPath,
        removed: pick("-"),
        status: changeStatus(head, previousPath),
      };
    });
}

const ROOT = resolve(import.meta.dir, "../..");
const MOST_LISTED = 12;
const REVIEW_CLI = {
  command: "bun run review:needed --",
  description:
    "Say whether this change needs a second reader, why, and which files to read first. The owner still approves every merge.",
  options: [
    {
      description: "What to compare with (default: origin/main, else main)",
      name: "base",
      type: "string",
    },
    {
      description: "The change to judge (default: what is in this folder now)",
      name: "head",
      type: "string",
    },
    { description: "Answer as JSON", name: "json", type: "boolean" },
  ],
} as const;

function git(args: readonly string[]) {
  const result = spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function mainBranch() {
  const found = ["origin/main", "main"].find((name) => {
    const args = ["rev-parse", "--verify", "--quiet", `${name}^{commit}`];
    return spawnSync("git", args, { cwd: ROOT }).status === 0;
  });
  if (!found) {
    throw new Error("There is no main branch here to compare with. Name one with --base.");
  }
  return found;
}

function changeAgainst(base: string, head: string | undefined) {
  const start = git(["merge-base", base, head ?? "HEAD"]).trim();
  const range = head ? [start, head] : [start];
  const settings = ["-c", "core.quotePath=false", "diff", "--unified=0", "--find-renames"];
  const readAt = (path: string) =>
    head ? git(["show", `${head}:${path}`]) : readFileSync(resolve(ROOT, path), "utf8");
  const diff = git([...settings, "--no-ext-diff", "--no-color", ...range]);
  const files = readDiff(diff).map((file) => ({
    ...file,
    contents: () => ({ after: readAt(file.path), before: git(["show", `${start}:${file.path}`]) }),
  }));
  const isUntracked = head ? "" : git(["ls-files", "--others", "--exclude-standard"]);
  const untracked = isUntracked
    .split("\n")
    .filter(Boolean)
    // A file git does not know yet is read as unknown work.
    .map((path) => ({ added: ["(new file)"], path, removed: [], status: "added" as const }));
  return [...files, ...untracked];
}

const SENTENCE_START = /^It /;
const SENTENCE_END = /\.$/;
/** "It adds a test that is skipped." reads as "adds a test that is skipped" in a list. */
const asPhrase = (risk: string) => risk.replace(SENTENCE_START, "").replace(SENTENCE_END, "");

const MOST_NAMED = 3;
/** One line for a warning sign, which says so too when there is nothing. */
function signLine(sign: string, found: readonly string[]) {
  const more = found.length > MOST_NAMED ? ` and ${found.length - MOST_NAMED} more` : "";
  const named = found.slice(0, MOST_NAMED).join(", ");
  return `${sign}: ${found.length > 0 ? `${found.length} (${named}${more})` : "none"}`;
}

function printAnswer({ needed, readFirst, reasons }: ReviewAnswer, files: readonly ChangedFile[]) {
  const count = files.length;
  console.log(
    needed
      ? "Second reader: NEEDED"
      : `Second reader: not needed. All ${count} files are ${GOES_WITHOUT}.`
  );
  if (reasons.length > 0) {
    const counted = reasons.map(({ paths, risk }) =>
      paths.length > 0 ? `${asPhrase(risk)} (${paths.length})` : risk
    );
    console.log(`Why, by risk: ${counted.join(", ")}`);
  }
  if (readFirst.length > 0) {
    console.log("\nRead first:");
    for (const [index, path] of readFirst.slice(0, MOST_LISTED).entries()) {
      const risk = reasons.find(({ paths }) => paths.includes(path))?.risk ?? "";
      console.log(`${index + 1}. ${path} (${asPhrase(risk)})`);
    }
    if (readFirst.length > MOST_LISTED) {
      console.log(`   and ${readFirst.length - MOST_LISTED} more`);
    }
  }
  console.log(`\n${signLine("Checks switched off or lists raised", weakerChecks(files))}`);
  console.log(signLine("Old tests changed with the code they guard", testsChangedWithCode(files)));
  console.log(
    "\nThis says who should read it, not whether to merge. The owner approves every merge. How: docs/agents/second-reader.md"
  );
}

/** A change that cannot be read cannot be called harmless. */
function judge(base: string | undefined, head: string | undefined) {
  try {
    const files = changeAgainst(base ?? mainBranch(), head);
    return { answer: reviewAnswer(files), files };
  } catch (error) {
    const why = `The change could not be read: ${error instanceof Error ? error.message : error}`;
    const answer = { needed: true, readFirst: [], reasons: [{ paths: [], risk: why, why }] };
    return { answer, files: [] };
  }
}

if (import.meta.main) {
  const parsed = parseCliArguments(process.argv.slice(2), REVIEW_CLI);
  if (parsed.help) {
    console.log(formatCliHelp(REVIEW_CLI));
  } else {
    const { base, head, json } = parsed.values;
    const { answer, files } = judge(
      base ? String(base) : undefined,
      head ? String(head) : undefined
    );
    if (json) {
      const warnings = {
        testsChangedWithCode: testsChangedWithCode(files),
        weakerChecks: weakerChecks(files),
      };
      console.log(JSON.stringify({ ...answer, warnings }));
    } else {
      printAnswer(answer, files);
    }
  }
}
