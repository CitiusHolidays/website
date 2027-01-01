import type { SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  calleeName,
  type FunctionNode,
  isFunction,
  memberName,
  resolveVariable,
  unwrap,
} from "../shared/ast.ts";
import { registeredKind } from "../shared/imported-helper.ts";

/** Screens stay subscribed to public queries. An internal one answers an action once, on time. */
const QUERIES = new Set(["convexQuery", "query"]);
const MAX_DEPTH = 5;

/**
 * A query that is told the time as `referenceNow` runs again whenever the screen's clock moves, and
 * may still ask the server's own clock so that a caller cannot stretch a deadline.
 */
const IS_TOLD_THE_TIME = /\breferenceNow\b/;

function isLiveQuery(
  sourceCode: SourceCode,
  filename: string,
  call: AstNode | null | undefined
) {
  return (
    call?.type === "CallExpression" &&
    (QUERIES.has(calleeName(call) ?? "") ||
      registeredKind(sourceCode, filename, call) === "query") &&
    !IS_TOLD_THE_TIME.test(sourceCode.getText(call))
  );
}

function enclosingFunction(node: AstNode): FunctionNode | null {
  let { parent } = node;
  while (parent) {
    if (isFunction(parent)) {
      return parent;
    }
    ({ parent } = parent);
  }
  return null;
}

/** The function is the `handler` of a query, or a function in this file that such a handler runs. */
function runsInQuery(
  sourceCode: SourceCode,
  filename: string,
  fn: FunctionNode,
  seen: Set<AstNode>
): boolean {
  if (seen.has(fn) || seen.size > MAX_DEPTH * MAX_DEPTH) {
    return false;
  }
  seen.add(fn);
  const { parent } = fn;
  if (parent?.type === "Property" && parent.key.type === "Identifier") {
    const call = parent.parent?.parent;
    if (parent.key.name === "handler" && call?.type === "CallExpression") {
      return isLiveQuery(sourceCode, filename, call);
    }
  }
  // A callback runs where it is written.
  if (parent?.type === "CallExpression") {
    const outer = enclosingFunction(fn);
    return outer ? runsInQuery(sourceCode, filename, outer, seen) : false;
  }
  const holder = parent?.type === "VariableDeclarator" ? parent : fn;
  const named = sourceCode
    .getDeclaredVariables(holder)
    .find(({ defs }) => defs[0]?.type !== "Parameter");
  return (named?.references ?? []).some(({ identifier, init }) => {
    if (init) {
      return false;
    }
    const property = identifier.parent;
    if (
      property?.type === "Property" &&
      property.key.type === "Identifier" &&
      property.key.name === "handler"
    ) {
      return isLiveQuery(sourceCode, filename, property.parent?.parent);
    }
    const outer = enclosingFunction(identifier);
    return outer ? runsInQuery(sourceCode, filename, outer, seen) : false;
  });
}

/** `console.warn(...)`, or a block with nothing else in it. */
function isLogLine(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  switch (node.type) {
    case "BlockStatement":
      return node.body.every((statement) => isLogLine(sourceCode, statement));
    case "ExpressionStatement":
      return isLogLine(sourceCode, node.expression);
    case "CallExpression": {
      const callee = unwrap(node.callee);
      return callee.type === "MemberExpression" && sourceCode.getText(callee.object) === "console";
    }
    default:
      return false;
  }
}

/** What only writes a number in another way, on its way to a log line. */
const WRITES_NUMBER = /^(?:JSON\.stringify|Math\.\w+|Number|String)$/;

/** The time goes into a log line, or decides whether one is written, so no answer depends on it. */
function isOnlyLogged(sourceCode: SourceCode, value: AstNode): boolean {
  const { parent } = value;
  switch (parent?.type) {
    case "BinaryExpression":
    case "ObjectExpression":
    case "Property":
    case "TemplateLiteral":
      return isOnlyLogged(sourceCode, parent);
    case "CallExpression":
      return (
        isLogLine(sourceCode, parent) ||
        (WRITES_NUMBER.test(sourceCode.getText(parent.callee)) && isOnlyLogged(sourceCode, parent))
      );
    case "IfStatement":
      return (
        parent.test === value && !parent.alternate && isLogLine(sourceCode, parent.consequent)
      );
    case "LogicalExpression":
      return (
        (parent.left === value && parent.operator === "&&" && isLogLine(sourceCode, parent.right)) ||
        isOnlyLogged(sourceCode, parent)
      );
    case "VariableDeclarator": {
      const reads = sourceCode
        .getDeclaredVariables(parent)
        .flatMap(({ references }) => references.filter(({ init }) => !init));
      return (
        parent.id.type === "Identifier" &&
        reads.length > 0 &&
        reads.every(({ identifier }) => isOnlyLogged(sourceCode, identifier))
      );
    }
    default:
      return false;
  }
}

export const queryClockRule = guardRule(
  {
    docs: { description: "A Convex query is told the time, because it does not run again as it passes." },
    messages: {
      clock:
        "A Convex query does not run again because time passes, so an answer worked out from the clock goes stale on an open screen. Take the time as an argument and check it with assertReferenceNow from convex/crm/referenceTimePolicy.ts, or keep the state in a field that a scheduled mutation changes. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("convex/"),
  ({ context, report }) => {
    function check(node: AstNode) {
      const fn = enclosingFunction(node);
      const isInQuery = fn && runsInQuery(context.sourceCode, context.filename, fn, new Set());
      if (isInQuery && !isOnlyLogged(context.sourceCode, node)) {
        report({
          data: { page: GUARDS_PAGE },
          guard: "query-clock",
          messageId: "clock",
          node,
        });
      }
    }
    const isDate = (value: AstNode) => {
      const node = unwrap(value);
      return (
        node.type === "Identifier" &&
        node.name === "Date" &&
        (resolveVariable(context.sourceCode, node)?.defs.length ?? 0) === 0
      );
    };
    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (
          callee.type === "MemberExpression" &&
          memberName(context.sourceCode, callee) === "now" &&
          isDate(callee.object)
        ) {
          check(node);
        }
      },
      NewExpression(node) {
        if (node.arguments.length === 0 && isDate(node.callee)) {
          check(node);
        }
      },
    };
  }
);
