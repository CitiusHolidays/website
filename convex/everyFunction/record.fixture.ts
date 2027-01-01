import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ALL_ROLES } from "../crm/lib/rolePolicy";

/** Set by the scripts that accept a record. It is no setting of the site, so no manifest lists it. */
const SWITCH = "ACCEPT_BACKEND_RECORDS";
const ACCEPT = process.env[SWITCH] === "1";
const SHOWN = 30;

/** Another kind of record, kept beside the test that makes it. */
export interface RecordPlace {
  /** What is accepted with it, after "Run". */
  accept: string;
  /** Whether a difference is written down instead of refused. */
  accepting?: boolean;
  at: URL;
  /** Another test compares the other files of the folder, so one that is not named here is no loss. */
  isPart?: boolean;
  path: string;
  /** Where it says what was accepted. */
  tell?: (words: string) => void;
  who: string;
}

/** Straight to the terminal: a test runner may keep what a passing test logs to itself. */
const say = (words: string) => {
  writeSync(process.stderr.fd, `\n${words}\n`);
};

/** Lines of the record under the function they belong to, so that a difference names it. */
function byFunction(text: string) {
  const parts = new Map<string, string[]>();
  let current: string[] = [];
  for (const line of text.split("\n")) {
    if (line && !line.startsWith(" ")) {
      current = [];
      parts.set(line, current);
    } else if (line) {
      current.push(line);
    }
  }
  return parts;
}

/** The lines of one that the other has not, or has fewer times. */
function without(lines: readonly string[], others: readonly string[]) {
  const left = new Map<string, number>();
  for (const line of others) {
    left.set(line, (left.get(line) ?? 0) + 1);
  }
  return lines.filter((line) => {
    const count = left.get(line) ?? 0;
    left.set(line, count - 1);
    return count <= 0;
  });
}

function differences(before: string, after: string) {
  const [was, is] = [byFunction(before), byFunction(after)];
  const lines: string[] = [];
  for (const name of new Set([...was.keys(), ...is.keys()])) {
    const [old, now] = [was.get(name), is.get(name)];
    const gone = without(old ?? [], now ?? []);
    const come = without(now ?? [], old ?? []);
    if (!(old && now) || gone.length + come.length > 0) {
      lines.push(`${name}${old ? "" : "  (new)"}${now ? "" : "  (gone)"}`);
      lines.push(...gone.map((line) => `  was${line}`), ...come.map((line) => `  now${line}`));
    } else if (old.join("\n") !== now.join("\n")) {
      lines.push(`${name}  (the same lines in another order)`);
    }
  }
  return lines.length > 0 ? lines : ["The same functions in another order"];
}

/** An empty list and no record at all are a polite no: whoever sees something after that is new. */
const LET_IN = /^ {2}yes (?!0 rows\b|nothing\b).*: (?<names>[^:]+)$/;
const EVERY_ROLE = "every role";

/** Everybody a function of the access record gives something to. */
function letIn(lines: readonly string[] = []) {
  const names = lines.flatMap((line) => LET_IN.exec(line)?.groups?.names.split(", ") ?? []);
  return new Set(names.flatMap((name) => (name === EVERY_ROLE ? ALL_ROLES : [name])));
}

/** The difference nobody may read over: who gets in now and did not before. */
function newlyLetIn(before: string, after: string) {
  const [was, is] = [byFunction(before), byFunction(after)];
  return [...is].flatMap(([name, lines]) => {
    const old = letIn(was.get(name));
    const names = [...letIn(lines)].filter((who) => !old.has(who));
    return names.length > 0 ? [`NEWLY LET IN to ${name}: ${names.join(", ")}`] : [];
  });
}

/**
 * Compares what the backend did with the record kept in `records/`. To accept a difference on
 * purpose, run `bun run test:backend-records`: it prints every line it accepts, and first of all
 * whoever is newly let in. Read that as a reviewer would before committing it.
 */
export function compareWithRecord(
  folder: string,
  entries: ReadonlyMap<string, string>,
  { accept, accepting = ACCEPT, at, isPart = false, path, tell = say, who }: RecordPlace = {
    accept: "bun run test:backend-records",
    at: new URL("./records/", import.meta.url),
    path: "convex/everyFunction/records",
    who: "The backend",
  }
) {
  const directory = `${fileURLToPath(at)}${folder}/`;
  if (accepting) {
    mkdirSync(directory, { recursive: true });
  }
  const kept = readdirSync(directory).filter((name) => name.endsWith(".txt"));
  const problems: string[] = [];
  const entered: string[] = [];
  for (const [name, text] of entries) {
    const file = `${name.replaceAll("/", ".")}.txt`;
    const before = kept.includes(file) ? readFileSync(directory + file, "utf8") : "";
    if (before === text) {
      continue;
    }
    problems.push(...differences(before, text));
    entered.push(...newlyLetIn(before, text));
    if (accepting) {
      writeFileSync(directory + file, text);
    }
  }
  const named = new Set([...entries.keys()].map((name) => `${name.replaceAll("/", ".")}.txt`));
  for (const file of isPart ? [] : kept.filter((name) => !named.has(name))) {
    problems.push(`${file}  (gone, with all that was in it)`);
    if (accepting) {
      rmSync(directory + file);
    }
  }
  if (problems.length === 0) {
    return "";
  }
  if (accepting) {
    tell([`Accepted in ${path}/${folder}:`, ...entered, ...problems, ""].join("\n"));
    return "";
  }
  return [
    `${who} no longer does what ${path}/${folder} says:`,
    ...entered,
    ...problems.slice(0, SHOWN),
    ...(problems.length > SHOWN ? [`and ${problems.length - SHOWN} more lines`] : []),
    "",
    `A mistake? Fix the code. On purpose, or something new? Run \`${accept}\`,`,
    "read what it says it accepted as a reviewer would, and commit it with your change.",
  ].join("\n");
}
