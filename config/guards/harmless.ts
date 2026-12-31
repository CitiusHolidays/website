import ts from "typescript";

/**
 * Proves that a change to a code file is of one of four harmless kinds: its layout and comments,
 * plain words outside anything a person presses, class names that only change size, space or color,
 * and tests that are only added. It compares the whole file before and after with those parts taken
 * out. Whatever is left must be the same, so a kind of change nobody thought of is never let through.
 */
export interface Contents {
  after: string;
  before: string;
}

/** What was taken out of a file, for the few things in it that still matter. */
interface Reading {
  classes: string[];
  code: string;
  comments: string[];
  words: string[];
}

const CODE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const SEPARATOR = "\u0001";
/** Elements whose words only inform. Words on a button, a link or a label say what it will do. */
const PLAIN_ELEMENTS = new Set(
  "article aside blockquote div em figcaption footer h1 h2 h3 h4 h5 h6 header li main ol p section small span strong ul".split(
    " "
  )
);
const PRESSED = /button|link|^a$|label|option|menu|select|summary|tab|trigger|switch|dialog|modal/i;
const CLASS_HELPERS = new Set(["clsx", "cn", "cx", "twMerge"]);
/** Size, space, letters, corners and color, with values that still show something. */
const PLAIN_CLASS =
  /^(?:[a-z-]+:)*(?:p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|space-x|space-y|leading|tracking|rounded|font|text|bg|border|shadow)(?:-(?!0(?:$|\/)|transparent|white$|inherit|current)[a-z0-9./-]+)?$/;
/** A comment that a tool obeys is not only a comment. */
const OBEYED =
  /@\w|ignore|disable|enable|webpack|turbopack|vite|pure|istanbul|coverage|<reference/i;
/** Files that may hold JSX, and the scripts that hold it under a plain name. */
const MARKUP = /x$|\.[cm]?js$/;
const PLAIN_SCRIPT = /\.[cm]?js$/;
const ACTIVE_ATTRIBUTE = /^(?:on[A-Z]|role|htmlFor|href|\{)/;
const SPACE = /\s+/;
const NUMBER = /\d+/g;
const WEAKER_TEST = /\.(?:skip|todo|fails|failing|only|skipIf|if)\b/;
const TEST_CALLS = new Set(["describe", "it", "test"]);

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

function tagName(node: ts.Node) {
  return ts.isJsxElement(node) ? node.openingElement.tagName.getText() : null;
}

/** Words a person only reads: directly in a plain element, with nothing pressable around it. */
function isPlainWords(text: ts.JsxText) {
  const nearest = tagName(text.parent);
  if (!(nearest && PLAIN_ELEMENTS.has(nearest))) {
    return false;
  }
  for (let node: ts.Node = text.parent; !ts.isSourceFile(node); node = node.parent) {
    const name = tagName(node);
    if (name && PRESSED.test(name)) {
      return false;
    }
    if (ts.isJsxElement(node)) {
      const attributes = node.openingElement.attributes.properties.map((item) => item.getText());
      if (attributes.some((item) => ACTIVE_ATTRIBUTE.test(item))) {
        return false;
      }
    }
  }
  return true;
}

/** A string that is a class name and nothing else: never a condition, a key or an argument. */
function isClassName(text: ts.Node) {
  let node = text;
  while (!ts.isJsxAttribute(node.parent)) {
    const { parent } = node;
    const isPassedOn =
      ts.isJsxExpression(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isArrayLiteralExpression(parent) ||
      (ts.isConditionalExpression(parent) && parent.condition !== node) ||
      (ts.isBinaryExpression(parent) &&
        parent.right === node &&
        parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) ||
      (ts.isCallExpression(parent) &&
        parent.expression !== node &&
        CLASS_HELPERS.has(parent.expression.getText()));
    if (!isPassedOn) {
      return false;
    }
    node = parent;
  }
  return node.parent.name.getText() === "className";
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

type Tokens = Omit<Reading, "comments" | "code"> & { tokens: string[] };

function readWords(node: ts.JsxText, { tokens, words }: Tokens) {
  const text = node.text.trim();
  if (!text) {
    // A line break between elements shows nothing; a space does.
    tokens.push(...(node.text.includes("\n") ? [] : ["(space)"]));
  } else if (isPlainWords(node)) {
    tokens.push("(words)");
    words.push(node.text);
  } else {
    tokens.push(text.split(SPACE).join(" "));
  }
}

function readTokens(node: ts.Node, source: ts.SourceFile, into: Tokens) {
  if (ts.isJSDoc(node)) {
    return;
  }
  if (ts.isJsxText(node)) {
    readWords(node, into);
    return;
  }
  if (ts.isStringLiteral(node) && isClassName(node)) {
    into.tokens.push("(classes)");
    into.classes.push(node.text);
    return;
  }
  const children = node.getChildren(source);
  if (children.length === 0) {
    const text = node.getText(source);
    into.tokens.push(...(text ? [text] : []));
  }
  for (const child of children) {
    readTokens(child, source, into);
  }
}

/** Every token of a piece of code, with plain words and class names replaced by a mark. */
function read(source: ts.SourceFile, from: ts.Node = source): Omit<Reading, "comments"> {
  const into: Tokens = { classes: [], tokens: [], words: [] };
  readTokens(from, source, into);
  return { classes: into.classes, code: into.tokens.join(SEPARATOR), words: into.words };
}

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

const numbersIn = (words: readonly string[]) => words.flatMap((text) => text.match(NUMBER) ?? []);
const namesIn = (classes: readonly string[]) =>
  classes.flatMap((text) => text.split(SPACE).filter(Boolean));

/** Why a change to a code file is not proven harmless, or null when it is. */
export function codeDoubt(path: string, { after, before }: Contents): string | null {
  if (!CODE.test(path)) {
    return "It is not a kind of file known to be harmless.";
  }
  if (isBroken(path, before) || isBroken(path, after)) {
    return "It cannot be read as code.";
  }
  const [old, next] = [parse(path, before), parse(path, after)];
  const [was, is] = [read(old), read(next)];
  if (was.code !== is.code) {
    return "It changes what the code does, not only words, class names or comments.";
  }
  if (differences(numbersIn(was.words), numbersIn(is.words)).length > 0) {
    return "It changes a number people read.";
  }
  if (
    differences(namesIn(was.classes), namesIn(is.classes)).some((name) => !PLAIN_CLASS.test(name))
  ) {
    return "It changes a class name that can hide, cover or move something.";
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

/** Every old statement is still there, unchanged and in order, and all that is new is tests. */
function onlyAddsTests(
  old: { source: ts.SourceFile; statements: readonly ts.Statement[] },
  next: { source: ts.SourceFile; statements: readonly ts.Statement[] }
): boolean {
  let place = 0;
  for (const statement of next.statements) {
    const expected = old.statements[place];
    const isSame =
      expected && read(old.source, expected).code === read(next.source, statement).code;
    const [group, grown] = [expected ? groupBody(expected) : null, groupBody(statement)];
    const isGrown =
      group &&
      grown &&
      group.name === grown.name &&
      onlyAddsTests(
        { source: old.source, statements: group.statements },
        { source: next.source, statements: grown.statements }
      );
    if (isSame || isGrown) {
      place += 1;
    } else if (!isNewTest(statement)) {
      return false;
    }
  }
  return place === old.statements.length;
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
  const isAdded = onlyAddsTests(
    { source: old, statements: old.statements },
    { source: next, statements: next.statements }
  );
  if (!isAdded) {
    return "It changes a test that is already there, so something may no longer be checked.";
  }
  return (after.match(new RegExp(WEAKER_TEST, "g")) ?? []).length >
    (before.match(new RegExp(WEAKER_TEST, "g")) ?? []).length
    ? "It adds a test that is skipped, expected to fail or run only at times."
    : null;
}
