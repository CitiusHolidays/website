import type { SourceCode } from "@oxlint/plugins";
import { type AstNode, calleeName, initializerOf, isFunction, resolveVariable, unwrap } from "./ast.ts";

/** Whether one plain test, with this outcome, proves what a rule wants to know. */
type Proof = (test: AstNode, outcome: boolean) => boolean;

/** A name that is given its value once. What was checked about it stays true. */
function isFixed(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  if (node.type === "MemberExpression") {
    return !node.computed && isFixed(sourceCode, node.object);
  }
  const variable = node.type === "Identifier" ? resolveVariable(sourceCode, node) : null;
  return Boolean(
    variable?.references.every((reference) => reference.init || !reference.isWrite())
  );
}

/** What a test proves when it holds (`outcome` true) or does not, through `!`, `&&`, `||` and names. */
function proves(sourceCode: SourceCode, test: AstNode, outcome: boolean, proof: Proof): boolean {
  const node = unwrap(test);
  if (proof(node, outcome)) {
    return true;
  }
  if (node.type === "UnaryExpression" && node.operator === "!") {
    return proves(sourceCode, node.argument, !outcome, proof);
  }
  if (node.type === "LogicalExpression" && node.operator !== "??") {
    const sides = [node.left, node.right].map((side) => proves(sourceCode, side, outcome, proof));
    // Every part of `a && b` holds when it holds. Of `a || b` only one has to.
    return node.operator === (outcome ? "&&" : "||") ? sides.some(Boolean) : sides.every(Boolean);
  }
  const made =
    node.type === "Identifier" && isFixed(sourceCode, node)
      ? initializerOf(resolveVariable(sourceCode, node))
      : null;
  return made ? proves(sourceCode, made, outcome, proof) : false;
}

function leaves(statement: AstNode): boolean {
  if (statement.type === "BlockStatement") {
    const last = statement.body.at(-1);
    return Boolean(last && leaves(last));
  }
  return ["ContinueStatement", "ReturnStatement", "ThrowStatement"].includes(statement.type);
}

/** An earlier `if (!isReal) { return; }` in the same block. */
function isLeftBefore(sourceCode: SourceCode, child: AstNode, parent: AstNode, proof: Proof) {
  if (parent.type !== "BlockStatement") {
    return false;
  }
  const earlier = parent.body.slice(0, parent.body.findIndex((statement) => statement === child));
  return earlier.some(
    (statement) =>
      statement.type === "IfStatement" &&
      leaves(statement.consequent) &&
      proves(sourceCode, statement.test, false, proof)
  );
}

/** Whether the code around a place, or what left before it, has already proven something there. */
export function holdsAt(sourceCode: SourceCode, place: AstNode, proof: Proof) {
  let child = place;
  while (child.parent && !isFunction(child)) {
    const { parent } = child;
    if (parent.type === "ConditionalExpression" || parent.type === "IfStatement") {
      const isYes = parent.consequent === child;
      const isNo = parent.alternate === child;
      if ((isYes || isNo) && proves(sourceCode, parent.test, isYes, proof)) {
        return true;
      }
    }
    if (
      parent.type === "LogicalExpression" &&
      parent.right === child &&
      parent.operator !== "??" &&
      proves(sourceCode, parent.left, parent.operator === "&&", proof)
    ) {
      return true;
    }
    if (isLeftBefore(sourceCode, child, parent, proof)) {
      return true;
    }
    child = parent;
  }
  return false;
}

/** These answer with a real day, or refuse what is none. */
const REAL_DAY_HELPERS = new Set(["assertReferenceDate", "indiaCalendarDate", "shiftCalendarDate"]);
const isRealDayCall = (node: AstNode) =>
  node.type === "CallExpression" && REAL_DAY_HELPERS.has(calleeName(node) ?? "");
const MAY_BE_MISSING = /\s*\?\?\s*""$/;

/** `row?.date ?? ""` and `row.date` are the same day to a check. */
function dayText(sourceCode: SourceCode, value: AstNode) {
  return sourceCode.getText(unwrap(value)).replace(MAY_BE_MISSING, "").replaceAll("?.", ".");
}

/** The day at the start of `${day}T00:00:00+05:30` or of `day + "T00:00:00Z"`. */
function dayAtStart(value: AstNode): AstNode | null {
  const node = unwrap(value);
  if (node.type === "TemplateLiteral") {
    const [before, after] = node.quasis;
    const isDay = before?.value.cooked === "" && after?.value.cooked?.startsWith("T");
    return isDay ? unwrap(node.expressions[0]) : null;
  }
  const time = node.type === "BinaryExpression" ? unwrap(node.right) : null;
  return node.type === "BinaryExpression" &&
    time?.type === "Literal" &&
    String(time.value).startsWith("T")
    ? unwrap(node.left)
    : null;
}

/** The function around a place writes the day back and compares it, which proves it by itself. */
function isWrittenBack(sourceCode: SourceCode, place: AstNode, day: string) {
  let around = place;
  while (around.parent && !isFunction(around)) {
    around = around.parent;
  }
  const compared = sourceCode.getText(around).split(/toISOString\(\)\.slice\(0, ?10\)\s*[!=]==\s*/);
  return compared.slice(1).some((rest) => rest.startsWith(day) && !/^[\w.]/.test(rest.slice(day.length)));
}

/**
 * Text that starts with a day somebody has just proven real. `${day}T00:00:00+05:30` is then the way
 * to the start of a day in India, which calendarDayMs does not give: it counts in UTC.
 */
export function isCheckedDay(sourceCode: SourceCode, text: AstNode, place: AstNode) {
  const day = dayAtStart(text);
  if (day && isRealDayCall(day)) {
    return true;
  }
  if (!(day && isFixed(sourceCode, day))) {
    return false;
  }
  const made = day.type === "Identifier" ? initializerOf(resolveVariable(sourceCode, day)) : null;
  const name = dayText(sourceCode, day);
  return (
    (made && isRealDayCall(unwrap(made))) ||
    isWrittenBack(sourceCode, place, name) ||
    holdsAt(
      sourceCode,
      place,
      (test, outcome) =>
        outcome &&
        test.type === "CallExpression" &&
        calleeName(test) === "isCalendarDate" &&
        Boolean(test.arguments[0]) &&
        dayText(sourceCode, test.arguments[0]) === name
    )
  );
}
