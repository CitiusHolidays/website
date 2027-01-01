import type { SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  isFunction,
  localFunction,
  memberName,
  resolveVariable,
  returnedValues,
  unwrap,
  walk,
} from "../shared/ast.ts";

/** Work whose failure somebody has to hear about: it changes something, here or elsewhere. */
const CHANGES =
  /^(?:add|approve|assign|attach|book|cancel|commit|confirm|create|delete|finish|insert|invite|mark|move|patch|pay|post|provision|publish|refund|remove|replace|revoke|runAction|runMutation|save|send|set|store|submit|sync|update|upload|upsert)(?:[A-Z]|$)/;
/** State and timers that cannot fail, and closing something that is already finished with. */
const NOT_WORK =
  /^set(?:Timeout|Interval|State|Item|Attribute|Property|Pointer[A-Z]\w*|[A-Z]\w*)$|^remove(?:Item|Child|EventListener)$|^add(?:EventListener)?$|^set$|^create(?:Element|Hash|ImageBitmap|ObjectURL)$|^(?:cancel|delete)$/;
const SHOWS_FAILURE = /\bshowToast\b|\btoast\.error\(|\bconsole\.error\(/;
const STATEMENT = /Statement$|^VariableDeclaration$/;
const SAYS_WHAT_FOLLOWS = /\b(?:fail|fails|failed|failure|failing)\b/i;
const DOES_NOTHING = /^(?:noop|ignore)/i;

/** `url.replace("a", "b")` makes new text. Only the database replaces a record. */
function isTextWork(sourceCode: SourceCode, node: AstNode) {
  const callee = node.type === "CallExpression" ? unwrap(node.callee) : null;
  const name = callee ? memberName(sourceCode, callee) : null;
  return (
    callee?.type === "MemberExpression" &&
    (name === "replaceAll" ||
      (name === "replace" &&
        !/^(?:db|database)$/i.test(
          memberName(sourceCode, callee.object) ?? sourceCode.getText(callee.object)
        )))
  );
}

function calledName(sourceCode: SourceCode, node: AstNode) {
  if (node.type !== "CallExpression") {
    return null;
  }
  const callee = unwrap(node.callee);
  return callee.type === "Identifier" ? callee.name : memberName(sourceCode, callee);
}

function changesSomething(sourceCode: SourceCode, node: AstNode) {
  let found = false;
  walk(sourceCode, node, (inner) => {
    if (inner !== node && isFunction(inner)) {
      return false;
    }
    const name = calledName(sourceCode, inner);
    const isChange = name && CHANGES.test(name) && !NOT_WORK.test(name);
    if (isChange && !isTextWork(sourceCode, inner)) {
      found = true;
    }
    return !found;
  });
  return found;
}

/** `await save(...)`: the work whose failure lands in the `catch`. Reading or trimming text is not. */
function waitsForChange(sourceCode: SourceCode, block: AstNode) {
  let found = false;
  walk(sourceCode, block, (node) => {
    if (isFunction(node)) {
      return false;
    }
    if (node.type === "AwaitExpression" && changesSomething(sourceCode, node.argument)) {
      found = true;
    }
    return !found;
  });
  return found;
}

/** Nothing but an empty answer: the failure leaves no trace. */
function leavesNoTrace(sourceCode: SourceCode, body: AstNode, isUnread = false) {
  let traced = false;
  walk(sourceCode, body, (node) => {
    if (
      node.type === "CallExpression" ||
      node.type === "NewExpression" ||
      node.type === "ThrowStatement" ||
      node.type === "AssignmentExpression" ||
      node.type === "ObjectExpression" ||
      (node.type === "Identifier" && node.name !== "undefined") ||
      (node.type === "Literal" && !isUnread && node.value !== null && node.value !== "")
    ) {
      traced = true;
    }
    return !traced;
  });
  return !(traced || sourceCode.getCommentsInside(body).length > 0);
}

/** `const reply = await cancel().catch(() => null)` keeps the answer, so the code after it decides. */
function isAnswerUsed(node: AstNode): boolean {
  const { parent } = node;
  switch (parent?.type) {
    case "AwaitExpression":
    case "ChainExpression":
    case "ParenthesizedExpression":
      return isAnswerUsed(parent);
    case "ArrowFunctionExpression":
    case "ExpressionStatement":
    case "ReturnStatement":
    case "UnaryExpression":
    case undefined:
      return false;
    default:
      return parent?.type !== "ConditionalExpression" || isAnswerUsed(parent);
  }
}

export const silentFailureRule = guardRule(
  {
    docs: { description: "A change that fails is shown, logged or thrown on." },
    messages: {
      swallowed:
        "If this change fails, nobody finds out. Show it (`toast.error(mapMutationError(error, \"...\"))`), log it (`console.error`), or throw it on. If it is right to carry on, say why in a comment inside the handler. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  () => true,
  ({ context, report }) => {
    const flag = (node: AstNode) =>
      report({
        data: { page: GUARDS_PAGE },
        guard: "silent-failure",
        messageId: "swallowed",
        node,
      });

    /** The work is a function in this file that already shows its own failure. */
    function showsItself(work: AstNode) {
      const node = unwrap(work);
      const callee = node.type === "CallExpression" ? unwrap(node.callee) : null;
      const fn =
        callee?.type === "Identifier"
          ? localFunction(resolveVariable(context.sourceCode, callee))
          : null;
      return Boolean(fn && SHOWS_FAILURE.test(context.sourceCode.getText(fn)));
    }

    function doesNothing(handler: AstNode, isUnread: boolean) {
      const node = unwrap(handler);
      if (node.type === "Identifier") {
        const definition = resolveVariable(context.sourceCode, node)?.defs[0]?.node;
        return isFunction(definition)
          ? leavesNoTrace(context.sourceCode, definition.body ?? definition, isUnread)
          : DOES_NOTHING.test(node.name);
      }
      if (!isFunction(node) || !node.body) {
        return false;
      }
      return node.body.type === "BlockStatement" || returnedValues(context.sourceCode, node).length
        ? leavesNoTrace(context.sourceCode, node.body, isUnread)
        : false;
    }

    /** A comment right above the statement that says what happens when this fails. */
    function isExplainedAbove(node: AstNode) {
      let statement = node;
      while (statement.parent && !STATEMENT.test(statement.type)) {
        statement = statement.parent;
      }
      return context.sourceCode
        .getCommentsBefore(statement)
        .some(({ value }) => SAYS_WHAT_FOLLOWS.test(value));
    }

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        const method = memberName(context.sourceCode, callee);
        const handler = node.arguments[method === "then" ? 1 : 0];
        if (
          callee.type === "MemberExpression" &&
          (method === "catch" || method === "then") &&
          handler &&
          // `.catch(() => false)` says something only to code that reads the answer.
          doesNothing(handler, node.parent?.type === "ExpressionStatement") &&
          changesSomething(context.sourceCode, callee.object) &&
          !(showsItself(callee.object) || isAnswerUsed(node) || isExplainedAbove(node))
        ) {
          flag(node);
        }
      },
      TryStatement(node) {
        const { block, handler } = node;
        if (
          handler &&
          leavesNoTrace(context.sourceCode, handler.body) &&
          waitsForChange(context.sourceCode, block)
        ) {
          flag(handler);
        }
      },
    };
  }
);
