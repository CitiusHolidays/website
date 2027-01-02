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

/** Every kind of file that is a test or helps one. */
export const TEST_FILE =
  /\.(?:test|spec|contract)\.|\.convex\.integration\.|\.mounted\.|\.fixture\.|^e2e\//;
const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
/** A comment that a tool obeys is not only a comment. */
const OBEYED =
  /@\w|ignore|disable|enable|webpack|turbopack|vite|pure|istanbul|coverage|<reference/i;
/** Files that may hold JSX, and the scripts that hold it under a plain name. */
const MARKUP = /x$|\.[cm]?js$/;
const TYPES_ONLY = /\.d\.ts$/;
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
    // A file of types gives no output to check, so it is read as the code around it.
    fileName: path.replace(TYPES_ONLY, ".ts").replace(PLAIN_SCRIPT, ".jsx"),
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
    return "It changes code, words or class names, not only comments or code formatting.";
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

/** Calls that change the clock, a method or the settings for every test, and what undoes each. */
const CHANGED_BY_CALL = new Map([
  ["setSystemTime", "useRealTimers"],
  ["spyOn", "restore"],
  ["stubEnv", "unstubAllEnvs"],
  ["stubGlobal", "unstubAllGlobals"],
  ["useFakeTimers", "useRealTimers"],
]);
/** Objects that all tests of a run share. */
const SHARED =
  /^(?:process\.env|globalThis|global|window|document|navigator|console|Date|Math|JSON|Object|Array|Promise|[A-Z]\w*\.prototype)\b/;
const ANYTHING = /^/;
const SETTINGS = /^(?:process\.env\b|unstubAllEnvs$)/;
const AFTER_HOOKS = new Set(["afterAll", "afterEach", "onTestFinished"]);
const ASSIGNS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const UNDOES = new Set(CHANGED_BY_CALL.values());
/** What only hands its argument on, seen as another type. */
const HANDS_ON = new Set(["fromAny", "fromPartial"]);
const PATH_START = /[.[]/;
const IN_BRACKETS = /\["(\w+)"\]/g;

/** `process.env` behind a cast, or null when it is anything else, such as a copy. */
function settingsBehind(node: ts.Expression | undefined): boolean {
  if (!node) {
    return false;
  }
  if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) {
    return settingsBehind(node.expression);
  }
  return ts.isCallExpression(node) && HANDS_ON.has(node.expression.getText())
    ? settingsBehind(node.arguments[0])
    : node.getText() === "process.env";
}

/** Every second name a file gives to `process.env`. */
function settingsNames(source: ts.SourceFile) {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && settingsBehind(node.initializer)) {
      names.add(node.name.getText());
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/** A target as it is compared: one name for the settings, one way to write a property. */
function plainTarget(node: ts.Expression, settings: ReadonlySet<string>) {
  const text = node.getText().replace(IN_BRACKETS, ".$1");
  const [name = ""] = text.split(PATH_START, 1);
  return settings.has(name) ? `process.env${text.slice(name.length)}` : text;
}

/** What a piece of code changes that all tests share: `process.env.NAME`, or a call's undoing. */
function sharedChange(node: ts.Node, settings: ReadonlySet<string>): string | null {
  const isChange =
    ts.isDeleteExpression(node) ||
    (ts.isBinaryExpression(node) && ASSIGNS.has(node.operatorToken.kind));
  if (isChange) {
    const target = ts.isDeleteExpression(node) ? node.expression : node.left;
    const isProperty =
      ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target);
    const text = plainTarget(target, settings);
    return isProperty && SHARED.test(text) ? text : null;
  }
  if (!ts.isCallExpression(node)) {
    return null;
  }
  const { arguments: args, expression } = node;
  const name = ts.isPropertyAccessExpression(expression)
    ? expression.name.text
    : expression.getText();
  const [first, key] = args;
  const holder = first ? plainTarget(first, settings) : "";
  if (name === "deleteProperty" && key && SHARED.test(holder)) {
    return ts.isStringLiteralLike(key) ? `${holder}.${key.text}` : `${holder}[${key.getText()}]`;
  }
  if ((name === "assign" || name === "defineProperty") && SHARED.test(holder)) {
    return holder;
  }
  return CHANGED_BY_CALL.get(name) ?? null;
}

/** What a call such as `vi.unstubAllEnvs()` or `spy.mockRestore()` puts back. */
function undoneBy({ arguments: args, expression }: ts.CallExpression) {
  const name = ts.isPropertyAccessExpression(expression)
    ? expression.name.text
    : expression.getText();
  // Without a time it puts the real clock back.
  if (name === "setSystemTime" && args.length === 0) {
    return "useRealTimers";
  }
  const undone = name === "mockRestore" || name === "restoreAllMocks" ? "restore" : name;
  return UNDOES.has(undone) ? undone : null;
}

/** True in a `finally`, in something that runs after the tests, or in a helper those call. */
function runsAfter(node: ts.Node, helpers: ReadonlySet<string>) {
  for (let child = node; !ts.isSourceFile(child); child = child.parent) {
    const { parent } = child;
    const isFinally = ts.isTryStatement(parent) && parent.finallyBlock === child;
    const isHook =
      ts.isCallExpression(parent) &&
      parent.expression !== child &&
      (AFTER_HOOKS.has(parent.expression.getText()) ||
        (ts.isPropertyAccessExpression(parent.expression) &&
          parent.expression.name.text === "finally"));
    if (isFinally || isHook || helpers.has(functionName(child) ?? "")) {
      return true;
    }
  }
  return false;
}

/** The name of `function name() {}` or `const name = () => {}`. */
function functionName(node: ts.Node) {
  if (ts.isFunctionDeclaration(node)) {
    return node.name?.text ?? null;
  }
  const isFunction = ts.isArrowFunction(node) || ts.isFunctionExpression(node);
  return isFunction && ts.isVariableDeclaration(node.parent) ? node.parent.name.getText() : null;
}

/** The functions of a file that are only used to clean up: nothing else names them. */
function cleaningHelpers(source: ts.SourceFile) {
  const after = new Set<string>();
  const elsewhere = new Set<string>();
  const visit = (node: ts.Node) => {
    const isOwnName =
      ts.isFunctionDeclaration(node.parent ?? node) ||
      ts.isVariableDeclaration(node.parent ?? node);
    if (ts.isIdentifier(node) && !isOwnName) {
      (runsAfter(node, new Set()) ? after : elsewhere).add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return new Set(Array.from(after).filter((name) => !elsewhere.has(name)));
}

/** Whether what is put back covers a change: the same property, or any of that object by a key. */
function putsBack(restored: ReadonlySet<string>, change: string) {
  const holder = change.startsWith("process.env") ? "process.env" : change.split(".")[0];
  return Array.from(restored).some(
    (text) => text === change || text === holder || text.startsWith(`${holder}[`)
  );
}

/** The test a piece of code is in, or the whole file when it is in none. */
function testAround(node: ts.Node): ts.Node {
  let around = node;
  while (!ts.isSourceFile(around)) {
    const name = ts.isCallExpression(around) ? calledName(around.expression) : null;
    if (name === "test" || name === "it") {
      return around;
    }
    around = around.parent;
  }
  return around;
}

/** Whether new test code changes something all tests share and does not put it back afterwards. */
function leavesChanged(source: ts.SourceFile, added: readonly ts.Node[], reach = ANYTHING) {
  // What one test puts back says nothing about the test beside it. What runs after each test does.
  const restored = new Map<ts.Node, Set<string>>([[source, new Set()]]);
  const changed: { around: ts.Node; change: string }[] = [];
  const settings = settingsNames(source);
  const helpers = cleaningHelpers(source);
  const visit = (node: ts.Node, isNew: boolean) => {
    const isAdded = isNew || added.includes(node);
    const undone = ts.isCallExpression(node) ? undoneBy(node) : null;
    const change = undone ?? sharedChange(node, settings);
    if (change) {
      const around = testAround(node);
      const isAfterChange =
        ts.isDeleteExpression(node) &&
        changed.some(
          (earlier) => earlier.around === around && putsBack(new Set([change]), earlier.change)
        );
      if (undone || isAfterChange || runsAfter(node, helpers)) {
        restored.set(around, (restored.get(around) ?? new Set()).add(change));
      } else if (isAdded) {
        changed.push({ around, change });
      }
    }
    ts.forEachChild(node, (child) => visit(child, isAdded));
  };
  visit(source, added.includes(source));
  return changed.some(
    ({ around, change }) =>
      reach.test(change) &&
      ![around, source].some((place) => putsBack(restored.get(place) ?? new Set(), change))
  );
}

const WEAKER = "It adds a test that is switched off, runs alone or replaces a module.";
const LEAVES_CHANGED =
  "It adds a test that changes settings, the clock or a global for other tests and does not put it back.";

/** Why a new test file is not proven harmless, or null when it is. */
export function newTestDoubt(path: string, text: string): string | null {
  if (!CODE.test(path) || isBroken(path, text)) {
    return "It adds a test file that cannot be read as code.";
  }
  const source = parse(path, text);
  if (weakens(tokensOf(source))) {
    return WEAKER;
  }
  // Every file runs with its own globals, clock and modules. Only the settings reach the next one.
  return leavesChanged(source, [source], SETTINGS) ? LEAVES_CHANGED : null;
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
 * All that is new, when every old statement is still there, unchanged and in order,
 * and all that is new is tests. Null when it is not.
 */
function addedTests(old: Part, next: Part): ts.Statement[] | null {
  const added: ts.Statement[] = [];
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
      added.push(statement);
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
  if (weakens(added.flatMap((statement) => tokensOf(next, statement)))) {
    return WEAKER;
  }
  return leavesChanged(next, added) ? LEAVES_CHANGED : null;
}
