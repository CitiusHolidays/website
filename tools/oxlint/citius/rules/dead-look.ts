import type { ESTree, SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  initializerOf,
  isFunction,
  localFunction,
  resolveVariable,
  staticText,
  unwrap,
  walk,
} from "../shared/ast.ts";

/** Classes that make a control look switched off. */
const OFF_LOOK = /(?:^|\s)(?:cursor-not-allowed|pointer-events-none)(?:\s|$)/;

function attributeValue(element: ESTree.JSXOpeningElement, name: string): AstNode | null {
  const attribute = element.attributes.find(
    (item) => item.type === "JSXAttribute" && item.name.type === "JSXIdentifier" && item.name.name === name
  );
  if (attribute?.type !== "JSXAttribute" || !attribute.value) {
    return null;
  }
  return attribute.value.type === "JSXExpressionContainer"
    ? unwrap(attribute.value.expression)
    : attribute.value;
}

/** The names a condition asks, and what those names stand for: `const off = busy || isEmpty`. */
function namesIn(sourceCode: SourceCode, value: AstNode, names = new Set<string>()) {
  walk(sourceCode, value, (node) => {
    if (node.type === "Identifier" && node.name !== "undefined" && !names.has(node.name)) {
      names.add(node.name);
      const made = initializerOf(resolveVariable(sourceCode, node));
      if (made && !isFunction(made) && made.type !== "CallExpression") {
        namesIn(sourceCode, made, names);
      }
    }
    return true;
  });
  return names;
}

/** What decides the off look in `className={cx("a", busy && "cursor-not-allowed")}` and its like. */
function offLookTest(sourceCode: SourceCode, className: AstNode): AstNode | null {
  let test: AstNode | null = null;
  const looksOff = (value: AstNode) => OFF_LOOK.test(staticText(sourceCode, value) ?? "");
  walk(sourceCode, className, (node) => {
    if (node.type === "ConditionalExpression" && looksOff(node.consequent) !== looksOff(node.alternate)) {
      ({ test } = node);
    }
    if (node.type === "LogicalExpression" && node.operator === "&&" && looksOff(node.right)) {
      test = node.left;
    }
    return !test;
  });
  return test;
}

export const deadLookRule = guardRule(
  {
    docs: { description: "A button that looks switched off is switched off." },
    messages: {
      works:
        "This button looks switched off but a press still works. Set `disabled` with the same condition, or keep `aria-disabled` and return early from the press while it holds. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("src/"),
  ({ context, report }) => {
    /** The press reads one of the names that switch the look off, here or in a function it calls. */
    function pressAsks(handler: AstNode, names: ReadonlySet<string>, depth = 0): boolean {
      const node = unwrap(handler);
      if (node.type === "Identifier") {
        const fn = localFunction(resolveVariable(context.sourceCode, node));
        // A press handed in from outside is judged where it is written.
        return fn ? pressAsks(fn, names, depth + 1) : true;
      }
      if (!isFunction(node)) {
        return true;
      }
      let asks = false;
      walk(context.sourceCode, node, (inner) => {
        if (inner.type === "Identifier" && names.has(inner.name)) {
          asks = true;
        }
        if (inner.type === "CallExpression" && inner.callee.type === "Identifier" && depth < 3) {
          const fn = localFunction(resolveVariable(context.sourceCode, inner.callee));
          asks ||= Boolean(fn && fn !== node && pressAsks(fn, names, depth + 1));
        }
        return !asks;
      });
      return asks;
    }

    return {
      JSXOpeningElement(node) {
        const press = attributeValue(node, "onClick");
        if (node.name.type !== "JSXIdentifier" || node.name.name !== "button" || !press) {
          return;
        }
        if (attributeValue(node, "disabled")) {
          return;
        }
        const className = attributeValue(node, "className");
        const state =
          attributeValue(node, "aria-disabled") ??
          (className ? offLookTest(context.sourceCode, className) : null);
        const isNever = state?.type === "Literal" && (state.value === false || state.value === "false");
        if (state && !isNever && !pressAsks(press, namesIn(context.sourceCode, state))) {
          report({ data: { page: GUARDS_PAGE }, guard: "dead-look", messageId: "works", node });
        }
      },
    };
  }
);
