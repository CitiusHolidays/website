import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Glob } from "bun";
import ts from "typescript";

/**
 * Convex keeps every thrown error, with its data, and everything printed in the function log, and the
 * website's server keeps its own. So an error says which field is wrong, never what it holds.
 *
 * `log-values.txt` lists every value that an error or a console call is given, each one read by a
 * person: a label, a limit, a code, an id. A new one fails here until somebody has looked at it.
 */
const REVIEWED = new URL("log-values.txt", import.meta.url).pathname;
const SERVER_CODE = [
  "convex/**/*.ts",
  "src/app/**/*.{ts,tsx,js,jsx}",
  "src/lib/**/*.{ts,tsx,js,jsx}",
];
/** Tests, generated code, and code that only a browser runs. */
const ELSEWHERE =
  /\.test\.|\.integration\.|fixture|_generated|testSupport|\.client\.|^src\/lib\/(?:dev|portal|eventPhotoBooth)\//;
const CONSOLE = /^console\b/;
const ERROR_CLASS = /Error$/;
const KEYWORD = /^(?:true|false|null|undefined)$/;
const CONSTANT = /^[A-Z][A-Z0-9_]*(?:\.\w+)?$/;

const calleeOf = (node: ts.CallExpression | ts.NewExpression, file: ts.SourceFile) =>
  node.expression.getText(file);

/** The values in one expression, without its plain text and the questions it asks. */
function valuesIn(node: ts.Expression, file: ts.SourceFile): string[] {
  const all = (nodes: Iterable<ts.Expression>) => [...nodes].flatMap((one) => valuesIn(one, file));
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) {
    return [];
  }
  if (ts.isTemplateExpression(node)) {
    return all(node.templateSpans.map((span) => span.expression));
  }
  if (ts.isConditionalExpression(node)) {
    return all([node.whenTrue, node.whenFalse]);
  }
  if (ts.isBinaryExpression(node)) {
    return all([node.left, node.right]);
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    return valuesIn(node.expression, file);
  }
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) => {
      if (ts.isPropertyAssignment(property)) {
        return valuesIn(property.initializer, file);
      }
      return ts.isSpreadAssignment(property)
        ? valuesIn(property.expression, file)
        : [property.name?.getText(file) ?? property.getText(file)];
    });
  }
  const text = node.getText(file).replace(/\s+/g, " ");
  if (ts.isCallExpression(node)) {
    const callee = calleeOf(node, file);
    if (callee === "failureName") {
      return [];
    }
    if (callee === "JSON.stringify") {
      return all(node.arguments.slice(0, 1));
    }
  }
  return CONSTANT.test(text) || KEYWORD.test(text) ? [] : [text];
}

/** Every value that a source gives to a new error, to what it throws, or to the console. */
function loggedValues(source: string, path: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const isKept =
        (ts.isNewExpression(node) && ERROR_CLASS.test(calleeOf(node, file))) ||
        CONSOLE.test(calleeOf(node, file)) ||
        ts.isThrowStatement(node.parent);
      if (isKept) {
        found.push(...(node.arguments ?? []).flatMap((value) => valuesIn(value, file)));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.map((value) => `${path}: ${value}`);
}

function valuesOnTheServer() {
  const paths = SERVER_CODE.flatMap((pattern) => [...new Glob(pattern).scanSync()]);
  return [
    ...new Set(
      paths
        .filter((path) => !ELSEWHERE.test(path))
        .flatMap((path) => loggedValues(readFileSync(path, "utf8"), path))
    ),
  ].sort();
}

const reviewed = () =>
  readFileSync(REVIEWED, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));

describe("What the server's errors and logs are given", () => {
  test("is on the reviewed list, and the list names nothing else", () => {
    const found = valuesOnTheServer();
    const known = new Set(reviewed());
    // New: say which field is wrong instead of what it holds, or add the line after reading it.
    expect(found.filter((line) => !known.has(line))).toEqual([]);
    expect([...known].filter((line) => !found.includes(line))).toEqual([]);
  });

  test.each([
    [
      "a name in a sentence",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the source under test
      "throw new ConvexError(`${guest.fullName} is a minor`)",
      "guest.fullName",
    ],
    [
      "data on an error",
      'throw new ConvexError({ code: "TAKEN", now: saved.phone })',
      "saved.phone",
    ],
    ["an error made first", "const error = new Error(reason); throw error", "reason"],
    ["a helper that is thrown", "throw refusal(409, typed)", "typed"],
    ["a caught error", 'console.error("Row failed:", error)', "error"],
    ["a log in JSON", 'console.log(JSON.stringify({ email, event: "sent" }))', "email"],
    ["a name by choice", 'throw new Error(one ? person.name : "Somebody")', "person.name"],
  ])("finds %s", (_what, source, value) => {
    expect(loggedValues(source, "form.ts")).toEqual([`form.ts: ${value}`]);
  });

  test("lets plain words, constants and the kind of an error through", () => {
    const source = `
      throw new ConvexError("Guest not found");
      throw new ConvexError(late ? TOO_LATE : ERRORS.closed);
      console.error("Row failed:", failureName(error));
    `;
    expect(loggedValues(source, "form.ts")).toEqual([]);
  });
});

if (process.env.LIST_LOG_VALUES) {
  process.stdout.write(`${valuesOnTheServer().join("\n")}\n`);
}
