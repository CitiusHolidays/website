import ts from "typescript";

/**
 * Plants small faults in a source file, all at once, each behind its own number. Nothing changes until
 * a run switches one number on, so one build serves every fault. See docs/PLANTED_FAULTS.md.
 */
export interface PlantedFault {
  id: number;
  line: number;
  what: string;
}

export interface PlantedSource {
  faults: PlantedFault[];
  source: string;
}

interface Swap {
  /** The faulty text for the node, or null to leave a statement out. */
  text: string | null;
  what: string;
}

const SWAPPED = new Map<ts.SyntaxKind, string>([
  [ts.SyntaxKind.AmpersandAmpersandToken, "||"],
  [ts.SyntaxKind.AsteriskToken, "/"],
  [ts.SyntaxKind.BarBarToken, "&&"],
  [ts.SyntaxKind.EqualsEqualsEqualsToken, "!=="],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken, "==="],
  [ts.SyntaxKind.GreaterThanEqualsToken, ">"],
  [ts.SyntaxKind.GreaterThanToken, ">="],
  [ts.SyntaxKind.LessThanEqualsToken, "<"],
  [ts.SyntaxKind.LessThanToken, "<="],
  [ts.SyntaxKind.MinusToken, "+"],
  [ts.SyntaxKind.PlusToken, "-"],
  [ts.SyntaxKind.SlashToken, "*"],
]);
const SWAPPED_CALLS = new Map([
  ["every", "some"],
  ["some", "every"],
]);
const NOT_WORTH_IT = /^(?:console|performance)\./;

const isText = (node: ts.Expression) =>
  ts.isStringLiteralLike(node) || ts.isTemplateExpression(node);

function swapsOfBinary(node: ts.BinaryExpression): Swap[] {
  const operator = SWAPPED.get(node.operatorToken.kind);
  if (!operator || (operator === "-" && (isText(node.left) || isText(node.right)))) {
    return [];
  }
  const written = node.operatorToken.getText();
  return [
    {
      text: `${node.left.getText()} ${operator} ${node.right.getText()}`,
      what: `"${written}" became "${operator}"`,
    },
  ];
}

function swapsOfCall(node: ts.CallExpression): Swap[] {
  const called = node.expression;
  // Inside a?.b() the parts can't be put in brackets without changing what a missing `a` does.
  if (!ts.isPropertyAccessExpression(called) || ts.isOptionalChain(node)) {
    return [];
  }
  const list = called.expression.getText();
  const name = called.name.text;
  if (name === "filter" && node.arguments.length === 1) {
    return [{ text: list, what: "the filter was left out" }];
  }
  const other = SWAPPED_CALLS.get(name);
  return other
    ? [
        {
          text: `${list}.${other}(${node.arguments.map((argument) => argument.getText()).join(", ")})`,
          what: `"${name}" became "${other}"`,
        },
      ]
    : [];
}

function swapsOfStatement(node: ts.Statement): Swap[] {
  if (ts.isThrowStatement(node)) {
    return [{ text: null, what: "the refusal was left out" }];
  }
  if (!ts.isExpressionStatement(node) || NOT_WORTH_IT.test(node.expression.getText())) {
    return [];
  }
  const { expression } = node;
  const done = ts.isAwaitExpression(expression) ? expression.expression : expression;
  return ts.isCallExpression(done) && done.expression.kind !== ts.SyntaxKind.SuperKeyword
    ? [{ text: null, what: "the call was left out" }]
    : [];
}

function swapsOf(node: ts.Node): Swap[] {
  if (ts.isBinaryExpression(node)) {
    return swapsOfBinary(node);
  }
  if (ts.isCallExpression(node)) {
    return swapsOfCall(node);
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) {
    const other = node.kind === ts.SyntaxKind.TrueKeyword ? "false" : "true";
    return [{ text: other, what: `"${node.getText()}" became "${other}"` }];
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    return [{ text: node.operand.getText(), what: 'the "!" was left out' }];
  }
  return ts.isStatement(node) ? swapsOfStatement(node) : [];
}

/** The condition of an `if` or `? :` never holds: the check behind it is skipped. */
const skippedCheck = (node: ts.Node): Swap[] => {
  const { parent } = node;
  const condition =
    !ts.isSourceFile(node) &&
    ((ts.isIfStatement(parent) && parent.expression === node) ||
      (ts.isConditionalExpression(parent) && parent.condition === node));
  return condition ? [{ text: "false", what: "the check never held" }] : [];
};

/** The source with every fault in it, and the list of them. Only faults on `lines` are planted. */
export function plantFaults(
  file: string,
  source: string,
  lines: ReadonlySet<number>,
  firstId: number
): PlantedSource {
  const kind = file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const faults: PlantedFault[] = [];

  const plant = (node: ts.Node, { what }: Swap) => {
    const id = firstId + faults.length;
    const line = parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    faults.push({ id, line, what });
    return `globalThis.__fault?.(${id})`;
  };

  const render = (node: ts.Node): string => {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      return node.getText();
    }
    const line = parsed.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    const planted = lines.has(line)
      ? [...swapsOf(node), ...skippedCheck(node)].map((swap) => ({ on: plant(node, swap), swap }))
      : [];
    let text = "";
    let position = node.getStart();
    ts.forEachChild(node, (child) => {
      const start = child.getStart();
      if (start < position) {
        return;
      }
      text += source.slice(position, start) + render(child);
      position = child.end;
    });
    text += source.slice(position, node.end);
    for (const { on, swap } of planted) {
      text =
        swap.text === null ? `if (!${on}) { ${text} }` : `(${on} ? (${swap.text}) : (${text}))`;
    }
    return text;
  };

  const start = parsed.getStart();
  const planted = source.slice(0, start) + render(parsed);
  return { faults, source: planted + source.slice(parsed.end) };
}
