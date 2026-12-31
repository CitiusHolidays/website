import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

export type AstNode = ESTree.Node;
export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

const FUNCTION_TYPES = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
]);

export function isFunction(node: AstNode | null | undefined): node is FunctionNode {
  return Boolean(node && FUNCTION_TYPES.has(node.type));
}

/** Strips casts, parentheses, `await` and `?.` wrappers, which never change what a value is. */
export function unwrap(node: AstNode): AstNode {
  switch (node.type) {
    case "AwaitExpression":
      return unwrap(node.argument);
    case "ChainExpression":
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSNonNullExpression":
    case "TSSatisfiesExpression":
    case "TSTypeAssertion":
      return unwrap(node.expression);
    default:
      return node;
  }
}

export function resolveVariable(
  sourceCode: SourceCode,
  identifier: ESTree.IdentifierReference
): Variable | null {
  let scope: Scope | null = sourceCode.getScope(identifier);
  while (scope !== null) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) {
      return variable;
    }
    scope = scope.upper;
  }
  return null;
}

/** The value a `const x = value` binding holds, when the binding is that simple. */
export function initializerOf(variable: Variable | null): AstNode | null {
  const definition = variable?.defs[0];
  if (definition?.type !== "Variable" || definition.node.type !== "VariableDeclarator") {
    return null;
  }
  return definition.node.id.type === "Identifier" ? (definition.node.init ?? null) : null;
}

/** The text of a literal, a plain template, or a constant that holds one. */
export function staticText(sourceCode: SourceCode, value: AstNode, depth = 0): string | null {
  const node = unwrap(value);
  if (node.type === "Literal") {
    return node.value === null || node.value === undefined ? null : String(node.value);
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  if (node.type === "Identifier" && depth < 4) {
    const initializer = initializerOf(resolveVariable(sourceCode, node));
    return initializer ? staticText(sourceCode, initializer, depth + 1) : null;
  }
  return null;
}

/** `x.name` and `x["name"]` both answer `name`. */
export function memberName(sourceCode: SourceCode, value: AstNode): string | null {
  const node = unwrap(value);
  if (node.type !== "MemberExpression") {
    return null;
  }
  if (node.computed) {
    return staticText(sourceCode, node.property);
  }
  return node.property.type === "Identifier" ? node.property.name : null;
}

export function calleeName(node: ESTree.CallExpression): string | null {
  const callee = unwrap(node.callee);
  return callee.type === "Identifier" ? callee.name : null;
}

/** Visits `node` and everything below it. Return false to stay out of a branch. */
export function walk(
  sourceCode: SourceCode,
  node: AstNode,
  visit: (node: AstNode) => boolean | undefined
) {
  if (visit(node) === false) {
    return;
  }
  const children = new Map(Object.entries(node));
  for (const key of sourceCode.visitorKeys[node.type] ?? []) {
    const child: AstNode | (AstNode | null)[] | null | undefined = children.get(key);
    for (const item of Array.isArray(child) ? child : [child]) {
      if (item) {
        walk(sourceCode, item, visit);
      }
    }
  }
}

/** What a function answers with, leaving out the functions written inside it. */
export function returnedValues(sourceCode: SourceCode, fn: FunctionNode): AstNode[] {
  if (!fn.body) {
    return [];
  }
  if (fn.body.type !== "BlockStatement") {
    return [fn.body];
  }
  const values: AstNode[] = [];
  walk(sourceCode, fn.body, (node) => {
    if (isFunction(node)) {
      return false;
    }
    if (node.type === "ReturnStatement" && node.argument) {
      values.push(node.argument);
    }
    return true;
  });
  return values;
}

/** The function a name stands for, when it is written in the same file. */
export function localFunction(variable: Variable | null): FunctionNode | null {
  const definition = variable?.defs[0];
  if (definition?.type === "FunctionName" && isFunction(definition.node)) {
    return definition.node;
  }
  const initializer = initializerOf(variable);
  return isFunction(initializer) ? initializer : null;
}
