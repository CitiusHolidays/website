import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Glob } from "bun";
import ts from "typescript";

/**
 * A `dynamic` or `lazy` part whose file does not arrive replaces the whole page with the failure page,
 * and a half-filled form with it. So every late part that a visitor or customer can reach goes through
 * `loadOrElse` (the page does without it) or `useLatePart` (it is asked for again), or stands here.
 */
const SRC = join(import.meta.dir, "../..");
/** Files that catch a lost download themselves: how many they have, and what is there instead. */
const CATCHES = {
  "app/(public)/mice/DubaiScene.tsx": [1, "the painting stays still"],
  "components/eventPhotoBooth/useBoothEditor.ts": [1, "the booth says the photo did not open"],
  "components/pilgrimage/KailashScene.tsx": [1, "the picture under the scene stays"],
  "components/sacredBharat/JourneyPlannerPanel.js": [1, "the page stays, the plan keeps waiting"],
  "components/sacredBharat/map/stage.ts": [2, "the list beside the map works without it"],
  "components/sacredBharat/passport/GameSession.tsx": [1, "the game says so and offers a retry"],
  "components/ui/Chatbot.js": [1, "the button comes back to be pressed again"],
} satisfies Record<string, [count: number, instead: string]>;
const ENDS = ["", ".tsx", ".ts", ".jsx", ".js", "/index.tsx", "/index.ts", "/index.js"];
const TEST = /\.test\./;
const CODE = /\.[jt]sx?$/;
const REPLACES_THE_PAGE = new Set(["dynamic", "lazy", "React.lazy"]);
const CURES = new Set(["loadOrElse", "useLatePart"]);

function fileOf(name: string, from: string) {
  const base = name.startsWith("@/") ? join(SRC, name.slice(2)) : join(dirname(from), name);
  return name.startsWith("@/") || name.startsWith(".")
    ? ENDS.map((end) => `${base}${end}`).find(
        (file) => CODE.test(file) && existsSync(file) && statSync(file).isFile()
      )
    : undefined;
}

interface Found {
  /** Late files that no cure is wrapped around. */
  bare: number;
  /** `dynamic` and `lazy` parts without a cure. */
  deadly: number;
  names: string[];
}

/** The modules one file asks for, and its late parts that have no cure. */
function readSource(source: string, path: string): Found {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: Found = { bare: 0, deadly: 0, names: [] };
  const called = (node: ts.Node) =>
    ts.isCallExpression(node) ? node.expression.getText(file) : undefined;
  /** Functions of this file that are handed to a cure by name. */
  const cured = new Set<string>();
  const isCured = (node: ts.Node): boolean => {
    if (CURES.has(called(node) ?? "")) {
      return true;
    }
    if (ts.isVariableDeclaration(node) && cured.has(node.name.getText(file))) {
      return true;
    }
    return node.parent ? isCured(node.parent) : false;
  };
  const visit = (node: ts.Node, look: (node: ts.Node) => void) => {
    look(node);
    ts.forEachChild(node, (child) => visit(child, look));
  };
  visit(file, (node) => {
    if (ts.isCallExpression(node) && CURES.has(called(node) ?? "")) {
      for (const argument of node.arguments.filter(ts.isIdentifier)) {
        cured.add(argument.text);
      }
    }
  });
  visit(file, (node) => {
    if (
      (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) ||
      (ts.isExportDeclaration(node) && !node.isTypeOnly)
    ) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        found.names.push(node.moduleSpecifier.text);
      }
    } else if (ts.isCallExpression(node)) {
      const [first] = node.arguments;
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        if (first && ts.isStringLiteralLike(first)) {
          found.names.push(first.text);
        }
        found.bare += isCured(node) ? 0 : 1;
      } else if (
        REPLACES_THE_PAGE.has(called(node) ?? "") &&
        !CURES.has(called(first ?? node) ?? "")
      ) {
        found.deadly += 1;
      }
    }
  });
  return found;
}

/** Every file that a page outside the Staff Workspace can load. */
function reachable() {
  const pages = [...new Glob("app/**/*.{js,jsx,ts,tsx}").scanSync(SRC)]
    .filter(
      (file) => !(TEST.test(file) || file.startsWith("app/portal/") || file.startsWith("app/api/"))
    )
    .map((file) => join(SRC, file));
  const seen = new Map<string, Found>();
  const waiting = [...pages];
  for (let file = waiting.pop(); file; file = waiting.pop()) {
    if (!seen.has(file)) {
      const found = readSource(readFileSync(file, "utf8"), file);
      seen.set(file, found);
      for (const name of found.names) {
        const next = fileOf(name, file);
        if (next) {
          waiting.push(next);
        }
      }
    }
  }
  return new Map([...seen].map(([file, found]) => [relative(SRC, file), found]));
}

test("No late part of a page for visitors or customers can take the page away", () => {
  const files = reachable();
  // The walk reached the parts it is for: the header, the chat and the game.
  expect([...files.keys()]).toContain("components/layout/HeaderPortalAccess.js");
  expect([...files.keys()]).toContain("components/sacredBharat/passport/LeaderboardLive.tsx");
  const deadly = [...files].filter(([, found]) => found.deadly > 0).map(([file]) => file);
  // Put `loadOrElse` inside the `dynamic`, or use `useLatePart` when somebody needs the part.
  expect(deadly).toEqual([]);
});

test("Every other late file is caught where it is asked for, and stands in the list above", () => {
  const bare = [...reachable()]
    .filter(([, found]) => found.bare > 0)
    .map(([file, found]) => [file, found.bare]);
  const known = Object.entries(CATCHES).map(([file, [count]]) => [file, count]);
  expect(Object.fromEntries(bare)).toEqual(Object.fromEntries(known));
});

test.each([
  ['dynamic(() => import("./Part"), { ssr: false })', 1, 1],
  ['const load = () => import("./Part"); const Part = lazy(load)', 1, 1],
  ['const load = () => import("./Part"); load().then(show)', 0, 1],
  ['dynamic(loadOrElse("the part", () => import("./Part"), Nothing))', 0, 0],
  ['const load = () => import("./Part"); function Box() { useLatePart("the part", load); }', 0, 0],
])("The check reads %s", (source, deadly, bare) => {
  expect(readSource(source, "part.tsx")).toEqual({ bare, deadly, names: ["./Part"] });
});
