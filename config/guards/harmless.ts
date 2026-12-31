import ts from "typescript";

/**
 * Proves that a change to a code file is of one of three harmless kinds: comments, the layout of
 * the code, and tests that are only added. It reads the whole file before and after as code; what
 * is left without comments and layout must be the same. Words and class names count as code, since
 * no list can tell which of them do harm.
 */
export interface Contents {
  after: string;
  before: string;
}

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** A comment that a tool obeys is not only a comment. */
const OBEYED =
  /@\w|ignore|disable|enable|webpack|turbopack|vite|pure|istanbul|coverage|<reference/i;
/** Files that may hold JSX, and the scripts that hold it under a plain name. */
const MARKUP = /x$|\.[cm]?js$/;
const PLAIN_SCRIPT = /\.[cm]?js$/;
const LINE_BREAK = /\r?\n/;
const QUOTES = /^["'`]|["'`]$/g;
const TEST_CALLS = new Set(["describe", "it", "test"]);
/** Names that switch tests off, run one alone, or replace a module for the tests beside it. */
const WEAKENS = new Set([
  "doMock",
  "failing",
  "fails",
  "mockModule",
  "module",
  "only",
  "skip",
  "skipIf",
  "todo",
  "todoIf",
  "unstable_mockModule",
]);
/** The same, for names that are harmless without the name before them. */
const WEAKENS_AFTER = new Map([
  ["if", new Set(["describe", "it", "test"])],
  ["mock", new Set(["jest", "vi"])],
]);

function parse(path: string, text: string) {
  const kind = MARKUP.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
}

/** The syntax errors TypeScript found while reading. A file it cannot read proves nothing. */
function isBroken(path: string, text: string) {
  const { diagnostics } = ts.transpileModule(text, {
    compilerOptions: { allowJs: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.Latest },
    fileName: path.replace(PLAIN_SCRIPT, ".jsx"),
    reportDiagnostics: true,
  });
  return (diagnostics ?? []).length > 0;
}

function commentsOf(source: ts.SourceFile) {
  const found = new Map<number, string>();
  const add = (ranges: readonly ts.CommentRange[] | undefined) => {
    for (const { end, pos } of ranges ?? []) {
      found.set(pos, source.text.slice(pos, end));
    }
  };
  const visit = (node: ts.Node) => {
    // Inside JSX words `//` is not a comment.
    if (!ts.isJsxText(node)) {
      add(ts.getLeadingCommentRanges(source.text, node.getFullStart()));
      add(ts.getTrailingCommentRanges(source.text, node.getEnd()));
      for (const child of node.getChildren(source)) {
        visit(child);
      }
    }
  };
  visit(source);
  return [...found.values()];
}

/** JSX words as they are shown: a line break and the space around it count for one space or none. */
function shownWords(text: string) {
  const lines = text.split(LINE_BREAK);
  return lines
    .map((line, index) => {
      const start = index === 0 ? line : line.trimStart();
      return index === lines.length - 1 ? start : start.trimEnd();
    })
    .filter(Boolean)
    .join(" ");
}

/** Every token of a piece of code, without comments and layout. */
function tokensOf(source: ts.SourceFile, node: ts.Node = source): string[] {
  if (ts.isJSDoc(node)) {
    return [];
  }
  if (ts.isJsxText(node)) {
    return [shownWords(node.text)].filter(Boolean);
  }
  const children = node.getChildren(source);
  return children.length > 0
    ? children.flatMap((child) => tokensOf(source, child))
    : [node.getText(source)].filter(Boolean);
}

const isSameCode = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((token, index) => token === right[index]);

/** What two lists do not share, counting repeats. */
function differences(left: readonly string[], right: readonly string[]) {
  const counts = new Map<string, number>();
  for (const [items, step] of [
    [left, 1],
    [right, -1],
  ] as const) {
    for (const item of items) {
      counts.set(item, (counts.get(item) ?? 0) + step);
    }
  }
  return [...counts].filter(([, count]) => count !== 0).map(([item]) => item);
}

/** Why a change to a code file is not proven harmless, or null when it is. */
export function codeDoubt(path: string, { after, before }: Contents): string | null {
  if (!CODE.test(path)) {
    return "It is not a kind of file known to be harmless.";
  }
  if (isBroken(path, before) || isBroken(path, after)) {
    return "It cannot be read as code.";
  }
  const [old, next] = [parse(path, before), parse(path, after)];
  if (!isSameCode(tokensOf(old), tokensOf(next))) {
    return "It changes code, words or class names, not only comments or layout.";
  }
  if (differences(commentsOf(old), commentsOf(next)).some((text) => OBEYED.test(text))) {
    return "It changes a comment that a tool obeys.";
  }
  return null;
}

function calledName(node: ts.Expression): string | null {
  if (ts.isCallExpression(node)) {
    return calledName(node.expression);
  }
  if (ts.isPropertyAccessExpression(node)) {
    return calledName(node.expression);
  }
  return ts.isIdentifier(node) ? node.text : null;
}

/** Whether new test code can switch off, run alone or replace what the other tests rely on. */
function weakens(tokens: readonly string[]) {
  const names = tokens.map((token) => token.replace(QUOTES, ""));
  return names.some(
    (name, index) =>
      WEAKENS.has(name) || WEAKENS_AFTER.get(name)?.has(names[index - 2] ?? "") === true
  );
}

const WEAKER = "It adds a test that is switched off, runs alone or replaces a module.";

/** Why a new test file is not proven harmless, or null when it is. */
export function newTestDoubt(path: string, text: string): string | null {
  if (!CODE.test(path) || isBroken(path, text)) {
    return "It adds a test file that cannot be read as code.";
  }
  return weakens(tokensOf(parse(path, text))) ? WEAKER : null;
}

/** A new test, or something only new code can use. Anything that runs by itself is not. */
function isNewTest(statement: ts.Statement) {
  if (ts.isExpressionStatement(statement)) {
    return TEST_CALLS.has(calledName(statement.expression) ?? "");
  }
  if (ts.isImportDeclaration(statement)) {
    return statement.importClause !== undefined;
  }
  return (
    ts.isFunctionDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement)
  );
}

/** The statements in the last function handed to `describe("...", () => { ... })`. */
function groupBody(statement: ts.Statement) {
  if (!(ts.isExpressionStatement(statement) && ts.isCallExpression(statement.expression))) {
    return null;
  }
  const { arguments: args, expression } = statement.expression;
  const body = args.at(-1);
  const isGroup =
    ts.isIdentifier(expression) && expression.text === "describe" && args.length === 2;
  return isGroup && body && ts.isArrowFunction(body) && ts.isBlock(body.body)
    ? { name: args[0]?.getText() ?? "", statements: body.body.statements }
    : null;
}

interface Part {
  source: ts.SourceFile;
  statements: readonly ts.Statement[];
}

/**
 * The tokens of all that is new, when every old statement is still there, unchanged and in order,
 * and all that is new is tests. Null when it is not.
 */
function addedTests(old: Part, next: Part): string[] | null {
  const added: string[] = [];
  let place = 0;
  for (const statement of next.statements) {
    const expected = old.statements[place];
    const tokens = tokensOf(next.source, statement);
    const isSame = expected && isSameCode(tokensOf(old.source, expected), tokens);
    const [group, grown] = [expected ? groupBody(expected) : null, groupBody(statement)];
    const inside =
      !isSame && group && grown && group.name === grown.name
        ? addedTests(
            { source: old.source, statements: group.statements },
            { source: next.source, statements: grown.statements }
          )
        : null;
    if (isSame || inside) {
      place += 1;
      added.push(...(inside ?? []));
    } else if (isNewTest(statement)) {
      added.push(...tokens);
    } else {
      return null;
    }
  }
  return place === old.statements.length ? added : null;
}

/** Why a change to a test file is not proven harmless, or null when it only adds tests. */
export function testDoubt(path: string, { after, before }: Contents): string | null {
  if (!CODE.test(path) || isBroken(path, before) || isBroken(path, after)) {
    return "It changes a test file in a way that cannot be read.";
  }
  const [old, next] = [parse(path, before), parse(path, after)];
  if (differences(commentsOf(old), commentsOf(next)).some((text) => OBEYED.test(text))) {
    return "It changes a comment that a tool obeys.";
  }
  const added = addedTests(
    { source: old, statements: old.statements },
    { source: next, statements: next.statements }
  );
  if (!added) {
    return "It changes a test that is already there, so something may no longer be checked.";
  }
  return weakens(added) ? WEAKER : null;
}
