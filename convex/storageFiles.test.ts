import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * Convex refuses a file without a type from a Node action, and convex-test takes it: every passport
 * save broke that way once while its tests were green. So each Blob made in one names its type.
 */
const FOLDER = import.meta.dirname;
const NOT_SOURCE = /\.(?:test|fixture|integration|d)\.|_generated|betterAuth\//;
const USES_NODE = /^["']use node["']/m;

function untypedBlobs(file: string, source: string) {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isNewExpression(node) && node.expression.getText() === "Blob") {
      const [, options] = node.arguments ?? [];
      const type =
        options &&
        ts.isObjectLiteralExpression(options) &&
        options.properties.find((property) => property.name?.getText() === "type");
      if (!type || (ts.isPropertyAssignment(type) && type.initializer.getText() === '""')) {
        found.push(`${file}:${parsed.getLineAndCharacterOfPosition(node.pos).line + 1}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return found;
}

test("Every file a Node action makes names its type", () => {
  const files = readdirSync(FOLDER, { encoding: "utf8", recursive: true });
  const nodeActions = files
    .filter((file) => file.endsWith(".ts") && !NOT_SOURCE.test(file))
    .map((file) => ({ file, source: readFileSync(join(FOLDER, file), "utf8") }))
    .filter(({ source }) => USES_NODE.test(source));
  expect(nodeActions.length).toBeGreaterThan(5);
  const untyped = nodeActions.flatMap(({ file, source }) => untypedBlobs(file, source));
  expect(
    untyped,
    'Write new Blob([bytes], { type: "application/octet-stream" }): Convex refuses to store a file without a type, though convex-test takes it. See docs/BAD_INPUT.md.'
  ).toEqual([]);
});

test("A Blob without a type is seen", () => {
  expect(untypedBlobs("a.ts", "store(new Blob([bytes]));")).toEqual(["a.ts:1"]);
  expect(untypedBlobs("a.ts", 'store(new Blob([bytes], { type: "" }));')).toEqual(["a.ts:1"]);
  expect(untypedBlobs("a.ts", "store(new Blob([bytes], { type }));")).toEqual([]);
});
