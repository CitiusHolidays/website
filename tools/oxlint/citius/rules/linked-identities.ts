import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  calleeName,
  type FunctionNode,
  initializerOf,
  isFunction,
  memberName,
  resolveVariable,
  staticText,
  unwrap,
} from "../shared/ast.ts";

/** canonicalAuthUserId and legacyAuthUserId are the link itself, so reading those is following it. */
const IDENTITY_FIELD =
  /^(?:authUserId|(?!canonical|legacy)[a-zA-Z]+AuthUserId|recipientUserId|userId)$/;
const EACH = new Set([
  "every",
  "filter",
  "find",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
]);
const LINK_FIELDS = new Set(["canonicalAuthUserId", "legacyAuthUserId"]);
/** They answer with the account as it is today, after its links. */
const FOLLOWING_HELPERS = new Set(["passportOwnerOf"]);
/** These answer with the canonical id after following or making the link, or hold no link. */
const FOLLOWS_LINKS = new Set(["convex/lib/customerIdentityAccess.ts"]);

function ownerFunction(variable: Variable): { fn: FunctionNode; position: number } | null {
  const definition = variable.defs[0];
  if (definition?.type !== "Parameter" || !isFunction(definition.node)) {
    return null;
  }
  const position = definition.node.params.findIndex(
    (parameter) => parameter.type === "Identifier" && parameter.name === variable.name
  );
  return position < 0 ? null : { fn: definition.node, position };
}

/** The id comes off the link itself, or from a helper that has followed it. */
function isFollowed(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  const name = memberName(sourceCode, node);
  if (node.type !== "MemberExpression" || !name) {
    return false;
  }
  if (LINK_FIELDS.has(name)) {
    return true;
  }
  const holder = unwrap(node.object);
  const made =
    holder.type === "Identifier" ? initializerOf(resolveVariable(sourceCode, holder)) : null;
  const call = made ? unwrap(made) : null;
  return call?.type === "CallExpression" && FOLLOWING_HELPERS.has(calleeName(call) ?? "");
}

/** True when the id is one of a list being gone through: every id of the person, one at a time. */
function isOneOfMany(sourceCode: SourceCode, value: AstNode, depth = 0): boolean {
  const node = unwrap(value);
  if (node.type !== "Identifier" || depth > 4) {
    return false;
  }
  const variable = resolveVariable(sourceCode, node);
  const definition = variable?.defs[0];
  if (!(variable && definition)) {
    return false;
  }
  if (definition.type === "Variable") {
    if (definition.parent?.parent?.type === "ForOfStatement") {
      return true;
    }
    const initializer = initializerOf(variable);
    return initializer ? isOneOfMany(sourceCode, initializer, depth + 1) : false;
  }
  const owner = ownerFunction(variable);
  if (!owner) {
    return false;
  }
  const { fn, position } = owner;
  const call = fn.parent;
  if (call?.type === "CallExpression" && call.arguments.some((argument) => argument === fn)) {
    return EACH.has(memberName(sourceCode, call.callee) ?? "");
  }
  // A lookup helper is fine when every caller in this file goes through all the ids.
  const calls = callsOf(sourceCode, fn);
  return (
    calls.length > 0 &&
    calls.every((made) => {
      const argument = made?.arguments[position];
      return argument ? isOneOfMany(sourceCode, argument, depth + 1) : false;
    })
  );
}

function callsOf(sourceCode: SourceCode, fn: FunctionNode): (ESTree.CallExpression | null)[] {
  const holder = fn.parent?.type === "VariableDeclarator" ? fn.parent : fn;
  const named = sourceCode
    .getDeclaredVariables(holder)
    .find(({ defs }) => defs[0]?.type !== "Parameter");
  return (named?.references ?? [])
    .filter(({ init }) => !init)
    .map(({ identifier }) =>
      identifier.parent?.type === "CallExpression" && identifier.parent.callee === identifier
        ? identifier.parent
        : null
    );
}

export const linkedIdentitiesRule = guardRule(
  {
    docs: { description: "A person is looked up by every sign-in id linked to them." },
    messages: {
      bareId:
        "This looks a person up by one sign-in id, but the same person can have an older linked id, so their rows would be missed or taken for someone else's. In a request use `authorizedCustomerIdentityIds(ctx, identity)` from convex/lib/customerIdentityAccess.ts, for a stored id use `linkedIdentities(ctx, id)` from convex/lib/linkedIdentities.ts, and look up every id it answers with. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("convex/") && !FOLLOWS_LINKS.has(path),
  ({ context, report }) => ({
    CallExpression(node) {
      const [field, value] = node.arguments;
      if (memberName(context.sourceCode, node.callee) !== "eq" || !(field && value)) {
        return;
      }
      // `q.field("userId")` in a filter names the same field as an index does.
      const asked = unwrap(field);
      const [inFilter] =
        asked.type === "CallExpression" && memberName(context.sourceCode, asked.callee) === "field"
          ? asked.arguments
          : [];
      const name = staticText(context.sourceCode, inFilter ?? field);
      if (!(name && IDENTITY_FIELD.test(name)) || staticText(context.sourceCode, value) !== null) {
        return;
      }
      if (!(isOneOfMany(context.sourceCode, value) || isFollowed(context.sourceCode, value))) {
        report({
          data: { page: GUARDS_PAGE },
          guard: "linked-identities",
          messageId: "bareId",
          node,
        });
      }
    },
  })
);
