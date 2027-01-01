import type { ESTree, SourceCode } from "@oxlint/plugins";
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
import { isCheckedDay } from "../shared/holds.ts";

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
/** What a date is usually called, for one that is handed in without a type. */
const CALLED_A_DATE = /(?:^|[a-z])(?:at|changed|clock|date|day|end|now|probe|start|time|today|when)$/i;
/** Ways of writing a date that put the year first, used to cut a day out of the local clock. */
const YEAR_FIRST = new Set(["en-CA", "sv-SE"]);
const ISO_TEXTS = new Set(["toISOString", "toJSON"]);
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
    return ISO_TEXTS.has(memberName(sourceCode, node.callee) ?? "");
  }
  const initializer =
    node.type === "Identifier" ? initializerOf(resolveVariable(sourceCode, node)) : null;
  return initializer ? isIsoText(sourceCode, initializer) : false;
}

/** `new Date()`, a name for one, or a name typed as one. Null when nothing here says what it is. */
function isDateValue(sourceCode: SourceCode, holder: AstNode, depth = 0): boolean | null {
  const node = unwrap(holder);
  if (node.type === "NewExpression") {
    return isDateClass(sourceCode, node.callee);
  }
  if (node.type !== "Identifier" || depth > 3) {
    return null;
  }
  const variable = resolveVariable(sourceCode, node);
  const name = variable?.identifiers[0];
  const annotation = name && "typeAnnotation" in name ? name.typeAnnotation : null;
  if (annotation) {
    return /\bDate\b/.test(sourceCode.getText(annotation));
  }
  const made = initializerOf(variable);
  if (!made) {
    return null;
  }
  return /\bnew Date\b/.test(sourceCode.getText(made)) || isDateValue(sourceCode, made, depth + 1);
}

/** A picker and a calendar have `setDate` and `getMonth` too, and those read no clock. */
function readsLocalClock(sourceCode: SourceCode, method: string, call: ESTree.CallExpression) {
  const callee = unwrap(call.callee);
  const holder = callee.type === "MemberExpression" ? unwrap(callee.object) : null;
  const known = holder ? isDateValue(sourceCode, holder) : null;
  if (known !== null || method.startsWith("set")) {
    return known === true;
  }
  // `api.getDay(id)` asks for something. A date's own getters take nothing.
  const name = holder?.type === "Identifier" ? holder.name : null;
  return call.arguments.length === 0 && (name === null || CALLED_A_DATE.test(name));
}

/** Options that say a time zone, or that this file does not spell out. */
function mayNameZone(sourceCode: SourceCode, options: AstNode): boolean {
  const node = unwrap(options);
  if (node.type === "Identifier") {
    const made = initializerOf(resolveVariable(sourceCode, node));
    return made ? mayNameZone(sourceCode, made) : node.name !== "undefined";
  }
  return (
    node.type !== "ObjectExpression" ||
    /\btimeZone\b/.test(sourceCode.getText(node)) ||
    node.properties.some(
      (property) =>
        property.type === "SpreadElement" && mayNameZone(sourceCode, property.argument)
    )
  );
}

/** `toLocaleDateString("en-CA")` without a time zone is the local clock's day as YYYY-MM-DD. */
function isLocalDayText(sourceCode: SourceCode, method: string, args: readonly AstNode[]) {
  const [locale, options] = args;
  return (
    method === "toLocaleDateString" &&
    YEAR_FIRST.has((locale && staticText(sourceCode, locale)) ?? "") &&
    !(options && mayNameZone(sourceCode, options))
  );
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
    if (inner.type === "CallExpression") {
      found ||=
        memberName(sourceCode, inner.callee) === "UTC" || calleeName(inner) === "calendarDayMs";
    }
    // `calendarDayMs(day)` kept in a constant, with whole days added to it.
    if (inner.type === "Identifier" && inner !== node && depth < 4) {
      const made = initializerOf(resolveVariable(sourceCode, inner));
      const call = made ? unwrap(made) : null;
      found ||= call?.type === "CallExpression" && calleeName(call) === "calendarDayMs";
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

/** `.slice(0, 16)`, `.slice(0, -1)` and `.slice(11)` keep the time, so they make no day. */
function keepsTheTime(sourceCode: SourceCode, call: ESTree.CallExpression) {
  const [start, end] = call.arguments.map((argument) => Number(sourceCode.getText(argument)));
  if (memberName(sourceCode, call.callee) === "split") {
    const { parent } = call;
    const isPart = parent?.type === "MemberExpression" && parent.object === call && parent.computed;
    return isPart && sourceCode.getText(parent.property) === "1";
  }
  const isLong = end === undefined ? false : end > DAY_LENGTH || (end < 0 && end > -DAY_LENGTH);
  return start >= DAY_LENGTH || isLong;
}

/** `new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day` asks whether a day is real. */
function isAskedBack(sourceCode: SourceCode, source: AstNode, call: AstNode) {
  const [text] = source.type === "NewExpression" ? source.arguments : [];
  return Boolean(text && isCheckedDay(sourceCode, text, call));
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
        "This turns text into a date without checking it: 2030-02-31 becomes 3 March. Use calendarDayMs(day) for a YYYY-MM-DD day counted in UTC, or instantMs(text) for a stored time, from {{helper}}; both answer null for text that is not real. For the moment a day starts in India, ask isCalendarDate(day) first and then read `${day}T00:00:00+05:30`. See {{page}}, `{{guard}}`.",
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
        const isLocal = LOCAL_FIELDS.has(method)
          ? readsLocalClock(context.sourceCode, method, node)
          : isLocalDayText(context.sourceCode, method, node.arguments);
        if (isLocal) {
          report({
            data: { ...data, method: `${method}()` },
            guard: "local-clock",
            messageId: "localClock",
            node,
          });
        } else if (CUTS.has(method) && isIsoText(context.sourceCode, callee.object)) {
          const source = isoSource(context.sourceCode, callee.object);
          const isRight =
            keepsTheTime(context.sourceCode, node) ||
            (source &&
              (isAskedBack(context.sourceCode, unwrap(source), node) ||
                isWholeDay(context.sourceCode, source) ||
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
          (made?.type === "CallExpression" && DAY_HELPERS.has(calleeName(made) ?? "")) ||
          (made && call && isCheckedDay(context.sourceCode, made, call));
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
        if (isBuilt && !(text && isCheckedDay(context.sourceCode, text, node))) {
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
