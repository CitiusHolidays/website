import { posix } from "node:path";
import ts from "typescript";
import { TEST_FILE, testDoubt } from "./harmless";
import type { ChangedFile } from "./review-needed";

/** Two signs that the checks are getting weaker: docs/agents/second-reader.md says what they mean. */

/** A comment that switches a check off. A quote before it means it is only text. */
const SWITCHED_OFF =
  /^[^"'`]*(?:\/\/|\/\*)\s*((?:eslint-disable|oxlint-disable|biome-ignore|react-doctor-disable|@ts-(?:ignore|expect-error|nocheck)).*)/;
/** A slow loop gives no wrong result. This rule alone is switched off in most large changes. */
const ONLY_SPEED = /^biome-ignore(?:-\w+)? lint\/performance\//;
const SKIPPED =
  /^[^"'`]*\b((?:describe|it|test)(?:\.\w+)*\.(?:failing|if|only|skip|skipIf|todo|todoIf)\b.*)/;
/** The reviewed lists of what the checks let pass, and where in the file each one is. */
const LISTS = new Map([
  ["config/release/deadcode-baseline.json", "fingerprints"],
  ["config/release/lint-baseline.json", "diagnostics"],
  ["doctor.config.json", ""],
  ["knip.jsonc", ""],
  ["src/components/portal/actionParity/knownGaps.ts", ""],
  ["tools/oxlint/citius/allowances.json", ""],
]);

/** Every number, and every text in an array, under a name that stays when others come or go. */
function entriesOf(path: string, text: string) {
  const entries = new Map<string, number>();
  const only = LISTS.get(path) ?? "";
  const nameOf = (node: ts.ObjectLiteralExpression) => {
    const named = node.properties.find((property) =>
      ["gap", "rules"].includes(property.name?.getText().replaceAll('"', "") ?? "")
    );
    return named?.getText() ?? "";
  };
  const readList = (node: ts.ArrayLiteralExpression, name: string) => {
    for (const item of node.elements) {
      if (ts.isStringLiteralLike(item)) {
        entries.set(`${name}/${item.getText()}`, 1);
      } else {
        const own = ts.isObjectLiteralExpression(item) ? nameOf(item) : item.getText();
        read(item, `${name}/${own}`);
      }
    }
  };
  const read = (node: ts.Node, name: string) => {
    if (ts.isNumericLiteral(node)) {
      entries.set(name, Number(node.text));
    } else if (ts.isArrayLiteralExpression(node)) {
      readList(node, name);
    } else {
      const own = ts.isPropertyAssignment(node) ? `${name}/${node.name.getText()}` : name;
      ts.forEachChild(node, (child) => read(child, own));
    }
  };
  const isCode = path.endsWith(".ts");
  const whole = isCode ? text : `(${text}\n)`;
  read(ts.createSourceFile("list.ts", whole, ts.ScriptTarget.Latest, true), "");
  return new Map([...entries].filter(([name]) => name.startsWith(only && `/"${only}"`)));
}

function isListRaised({ contents, path }: ChangedFile) {
  if (!contents) {
    return true;
  }
  const { after, before } = contents();
  const old = entriesOf(path, before);
  return [...entriesOf(path, after)].some(([name, count]) => count > (old.get(name) ?? 0));
}

function switchedOff(path: string, lines: readonly string[]) {
  return lines.flatMap((line) => {
    const found = SWITCHED_OFF.exec(line) ?? (TEST_FILE.test(path) ? SKIPPED.exec(line) : null);
    return found?.[1] && !ONLY_SPEED.test(found[1]) ? [found[1].trim()] : [];
  });
}

/** The files in which a check was switched off or a list rose. One that only moved does not count. */
export function weakerChecks(files: readonly ChangedFile[]): string[] {
  const gone = files.flatMap(({ path, removed }) => switchedOff(path, removed));
  const weaker = files.filter((file) => {
    const fresh = switchedOff(file.path, file.added).filter((text) => {
      const place = gone.indexOf(text);
      if (place >= 0) {
        gone.splice(place, 1);
      }
      return place < 0;
    });
    const isList = LISTS.has(file.path) && file.status === "changed";
    return fresh.length > 0 || (isList && isListRaised(file));
  });
  return weaker.map(({ path }) => path);
}

const ENDING =
  /(?:\.(?:test|spec|contract|fixture|mounted|first|convex\.integration))*\.[cm]?[jt]sx?$/;
const IMPORTED = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
const CALLED_ON_SERVER = /\b(?:api|internal)\.(\w+(?:\.\w+)+)/g;
const plainPath = (path: string) => path.replace(ENDING, "");

/** The files a test is about: its twin by name, what it imports, and the server code it calls. */
function guardedBy(path: string, text: string) {
  const imported = [...text.matchAll(IMPORTED)].map(([, source = ""]) => {
    if (source.startsWith("@/")) {
      return `src/${source.slice(2)}`;
    }
    return source.startsWith("@convex/")
      ? `convex/${source.slice("@convex/".length)}`
      : posix.join(posix.dirname(path), source);
  });
  const called = [...text.matchAll(CALLED_ON_SERVER)].map(
    ([, name = ""]) => `convex/${name.split(".").slice(0, -1).join("/")}`
  );
  return new Set([plainPath(path), ...imported.map(plainPath), ...called]);
}

/** Whether something that was already tested is now tested in another way or not at all. */
function isOldTestChanged({ contents, path, removed, status }: ChangedFile) {
  if (!TEST_FILE.test(path) || status === "added" || removed.length === 0) {
    return false;
  }
  return status !== "changed" || !contents || testDoubt(path, contents()) !== null;
}

/** Every old test that changed together with the code it guards, as `a.test.ts with a.ts`. */
export function testsChangedWithCode(files: readonly ChangedFile[]): string[] {
  const code = files.filter(({ path }) => !TEST_FILE.test(path) && ENDING.test(path));
  return files.filter(isOldTestChanged).flatMap((file) => {
    const before = file.status === "changed" ? file.contents?.().before : null;
    const guarded = guardedBy(file.previousPath ?? file.path, before ?? file.removed.join("\n"));
    const found = code.find(({ path }) => guarded.has(plainPath(path)));
    return found ? [`${file.path} with ${posix.basename(found.path)}`] : [];
  });
}
