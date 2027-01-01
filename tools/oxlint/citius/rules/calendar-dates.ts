import type { SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  calleeName,
  initializerOf,
  memberName,
  resolveVariable,
  staticText,
  unwrap,
  walk,
} from "../shared/ast.ts";

/** The one place that turns text into a day and an instant into an India day. */
const HELPER = "convex/crm/referenceTimePolicy.ts";
const LOCAL_FIELDS = new Set([
  "getDate",
  "getDay",
  "getFullYear",
  "getHours",
  "getMinutes",
  "getMonth",
  "setDate",
  "setFullYear",
  "setHours",
  "setMonth",
]);
const DAY_LENGTH = "2030-01-31".length;
const INDIA_OFFSET = /\+\s*(?:IST|INDIA)_OFFSET(?:_MS)?\b/;
/** Helpers that answer with a real YYYY-MM-DD day, so reading it back cannot go wrong. */
const DAY_HELPERS = new Set(["indiaCalendarDate", "shiftCalendarDate"]);
const CUTS = new Set(["slice", "split", "substr", "substring"]);

function isDateClass(sourceCode: SourceCode, value: AstNode) {
  const node = unwrap(value);
  if (node.type === "MemberExpression") {
    return memberName(sourceCode, node) === "Date";
  }
  if (node.type !== "Identifier") {
    return false;
  }
  if (node.name === "Date") {
    return (resolveVariable(sourceCode, node)?.defs.length ?? 0) === 0;
  }
  const initializer = initializerOf(resolveVariable(sourceCode, node));
  return initializer?.type === "Identifier" && initializer.name === "Date";
}

/** `date.toISOString()`, or a constant that holds it. */
function isIsoText(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  if (node.type === "CallExpression") {
    return memberName(sourceCode, node.callee) === "toISOString";
  }
  const initializer =
    node.type === "Identifier" ? initializerOf(resolveVariable(sourceCode, node)) : null;
  return initializer ? isIsoText(sourceCode, initializer) : false;
}

/** A day worked out with `Date.UTC` or read as `${day}T00:00:00Z` has no time zone left in it. */
function isWholeDay(sourceCode: SourceCode, value: AstNode, depth = 0): boolean {
  const node = unwrap(value);
  if (node.type === "Identifier" && depth < 4) {
    const initializer = initializerOf(resolveVariable(sourceCode, node));
    return initializer ? isWholeDay(sourceCode, initializer, depth + 1) : false;
  }
  let found = false;
  walk(sourceCode, node, (inner) => {
    if (inner.type === "CallExpression" && memberName(sourceCode, inner.callee) === "UTC") {
      found = true;
    }
    if (inner.type === "TemplateLiteral" && inner.quasis.at(-1)?.value.cooked?.endsWith("Z")) {
      found = true;
    }
    return !found;
  });
  return found;
}

/** `new Date(now + IST_OFFSET_MS)`: moved to India's clock by hand before the day is cut out. */
function isMovedToIndia(sourceCode: SourceCode, source: AstNode) {
  return INDIA_OFFSET.test(sourceCode.getText(source));
}

/** `.slice(0, 16)` keeps the time as well, so it is a minute and not a day. */
function keepsTheTime(sourceCode: SourceCode, args: readonly AstNode[]) {
  const end = args[1] ? Number(staticText(sourceCode, args[1])) : Number.NaN;
  return end > DAY_LENGTH;
}

/** The date a cut-up ISO text was made from. */
function isoSource(sourceCode: SourceCode, value: AstNode): AstNode | null {
  const node = unwrap(value);
  if (node.type === "Identifier") {
    const initializer = initializerOf(resolveVariable(sourceCode, node));
    return initializer ? isoSource(sourceCode, initializer) : null;
  }
  const callee = node.type === "CallExpression" ? unwrap(node.callee) : null;
  return callee?.type === "MemberExpression" ? callee.object : null;
}

export const calendarDatesRule = guardRule(
  {
    docs: { description: "Days are read strictly and counted in India time, by one helper." },
    messages: {
      localClock:
        "`{{method}}` reads the clock of whichever computer runs this, so the day changes with the time zone. Use indiaCalendarDate(timestamp) for a day, or shiftCalendarDate(day, n) to move one, from {{helper}}. See {{page}}, `{{guard}}`.",
      parse:
        "This turns text into a date without checking it: 2030-02-31 becomes 3 March. Use calendarDayMs(day) for a YYYY-MM-DD day or instantMs(text) for a stored time, from {{helper}}; both answer null for text that is not real. See {{page}}, `{{guard}}`.",
      utcDay:
        "This cuts the day out of a UTC time, so everything before 05:30 in India lands on the day before. Use indiaCalendarDate(timestamp) from {{helper}}. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path !== HELPER,
  ({ context, report }) => {
    const data = { helper: HELPER, page: GUARDS_PAGE };
    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        const method = memberName(context.sourceCode, callee);
        if (callee.type !== "MemberExpression" || !method) {
          return;
        }
        if (LOCAL_FIELDS.has(method)) {
          report({
            data: { ...data, method: `${method}()` },
            guard: "local-clock",
            messageId: "localClock",
            node,
          });
        } else if (CUTS.has(method) && isIsoText(context.sourceCode, callee.object)) {
          const source = isoSource(context.sourceCode, callee.object);
          const isRight =
            keepsTheTime(context.sourceCode, node.arguments) ||
            (source &&
              (isWholeDay(context.sourceCode, source) ||
                isMovedToIndia(context.sourceCode, source)));
          if (!isRight) {
            report({ data, guard: "utc-day", messageId: "utcDay", node });
          }
        }
      },
      MemberExpression(node) {
        if (
          memberName(context.sourceCode, node) !== "parse" ||
          !isDateClass(context.sourceCode, node.object)
        ) {
          return;
        }
        const call = node.parent?.type === "CallExpression" ? node.parent : null;
        const [text] = call?.callee === node ? call.arguments : [];
        // A date written out in the code is checked by whoever reads it.
        const made = text ? unwrap(text) : null;
        const isRealDay =
          made?.type === "CallExpression" && DAY_HELPERS.has(calleeName(made) ?? "");
        if (!(isRealDay || (text && staticText(context.sourceCode, text)?.endsWith("Z")))) {
          report({ data, guard: "raw-date-parse", messageId: "parse", node });
        }
      },
      NewExpression(node) {
        if (!isDateClass(context.sourceCode, node.callee)) {
          return;
        }
        if (node.arguments.length > 1) {
          report({
            data: { ...data, method: "new Date(year, month, day)" },
            guard: "local-clock",
            messageId: "localClock",
            node,
          });
          return;
        }
        const text = node.arguments[0] ? unwrap(node.arguments[0]) : null;
        const isBuilt =
          (text?.type === "TemplateLiteral" && text.expressions.length > 0) ||
          (text?.type === "BinaryExpression" &&
            text.operator === "+" &&
            [text.left, text.right].some((side) => {
              const part = unwrap(side);
              return part.type === "Literal" && Number.isNaN(Number(part.value));
            }));
        if (isBuilt) {
          report({ data, guard: "raw-date-parse", messageId: "parse", node });
        }
      },
      VariableDeclarator(node) {
        if (
          node.id.type === "ObjectPattern" &&
          node.init &&
          isDateClass(context.sourceCode, node.init)
        ) {
          report({ data, guard: "raw-date-parse", messageId: "parse", node });
        }
      },
    };
  }
);
