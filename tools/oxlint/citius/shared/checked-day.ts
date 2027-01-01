import type { SourceCode } from "@oxlint/plugins";
import { type AstNode, calleeName, isFunction, resolveVariable, unwrap } from "./ast.ts";

const CHECK = "isCalendarDate";

/** What a test proves about a day: `true` when it holds, `false` when it does not hold. */
function proves(sourceCode: SourceCode, test: AstNode, day: string, outcome: boolean): boolean {
  const node = unwrap(test);
  if (node.type === "UnaryExpression" && node.operator === "!") {
    return proves(sourceCode, node.argument, day, !outcome);
  }
  if (node.type === "LogicalExpression") {
    // All parts of `a && b` hold when it holds; all parts of `a || b` fail when it fails.
    return (
      node.operator === (outcome ? "&&" : "||") &&
      [node.left, node.right].some((part) => proves(sourceCode, part, day, outcome))
    );
  }
  const [checked] = node.type === "CallExpression" ? node.arguments : [];
  return Boolean(
    outcome &&
      checked &&
      node.type === "CallExpression" &&
      calleeName(node) === CHECK &&
      sourceCode.getText(checked) === day
  );
}

function leaves(statement: AstNode): boolean {
  if (statement.type === "BlockStatement") {
    const last = statement.body.at(-1);
    return Boolean(last && leaves(last));
  }
  return ["ContinueStatement", "ReturnStatement", "ThrowStatement"].includes(statement.type);
}

/** An earlier `if (!isCalendarDate(day)) { return; }` in the same block. */
function isCheckedBefore(sourceCode: SourceCode, child: AstNode, parent: AstNode, day: string) {
  if (parent.type !== "BlockStatement") {
    return false;
  }
  const earlier = parent.body.slice(0, parent.body.findIndex((statement) => statement === child));
  return earlier.some(
    (statement) =>
      statement.type === "IfStatement" &&
      leaves(statement.consequent) &&
      proves(sourceCode, statement.test, day, false)
  );
}

function isCheckedAround(sourceCode: SourceCode, node: AstNode, day: string) {
  let child = node;
  while (child.parent && !isFunction(child)) {
    const { parent } = child;
    if (parent.type === "ConditionalExpression" || parent.type === "IfStatement") {
      const isYes = parent.consequent === child;
      const isNo = parent.alternate === child;
      if ((isYes || isNo) && proves(sourceCode, parent.test, day, isYes)) {
        return true;
      }
    }
    if (parent.type === "LogicalExpression" && parent.right === child) {
      const outcome = parent.operator === "&&";
      if (parent.operator !== "??" && proves(sourceCode, parent.left, day, outcome)) {
        return true;
      }
    }
    if (isCheckedBefore(sourceCode, child, parent, day)) {
      return true;
    }
    child = parent;
  }
  return false;
}

/**
 * `${day}T00:00:00+05:30` where isCalendarDate has just said that `day` is real. That is the way to
 * the start of a day in India, which calendarDayMs does not give: it counts in UTC.
 */
export function isCheckedDay(sourceCode: SourceCode, text: AstNode, place: AstNode) {
  const node = unwrap(text);
  if (node.type !== "TemplateLiteral" || node.expressions.length !== 1) {
    return false;
  }
  const day = unwrap(node.expressions[0]);
  const isWhole = node.quasis[0]?.value.cooked === "" && node.quasis[1]?.value.cooked?.startsWith("T");
  const isFixed =
    day.type === "Identifier" &&
    resolveVariable(sourceCode, day)?.references.every(
      (reference) => reference.init || !reference.isWrite()
    );
  return Boolean(isWhole && isFixed && isCheckedAround(sourceCode, place, sourceCode.getText(day)));
}
