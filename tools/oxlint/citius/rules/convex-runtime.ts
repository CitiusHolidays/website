import { builtinModules } from "node:module";
import type { ESTree } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import { type AstNode, memberName, resolveVariable, unwrap } from "../shared/ast.ts";
import { runsOnlyInNode } from "../shared/imported-helper.ts";

/**
 * What Convex's own runtime does not list (docs.convex.dev/functions/runtimes, read 31 December
 * 2026): it has the web APIs named there, plus process.env, AsyncLocalStorage and AsyncResource.
 */
const MISSING_GLOBALS = new Set([
  "Buffer",
  "CompressionStream",
  "DOMParser",
  "DecompressionStream",
  "WebSocket",
  "Worker",
  "XMLHttpRequest",
  "__dirname",
  "__filename",
  "clearImmediate",
  "document",
  "localStorage",
  "require",
  "sessionStorage",
  "setImmediate",
  "window",
]);
const MISSING_MEMBERS = new Map([["AbortSignal", new Set(["any", "timeout"])]]);
const NODE_MODULES = new Set(builtinModules.filter((name) => name !== "async_hooks"));

export const convexRuntimeRule = guardRule(
  {
    docs: { description: 'Files without "use node" use only what Convex\'s own runtime has.' },
    messages: {
      missing:
        "Convex's own runtime does not have `{{api}}`, and the tests cannot tell, because they run where it exists. Move this into an action file that starts with \"use node\", or use a web API from docs.convex.dev/functions/runtimes (for bytes Uint8Array and crypto.subtle, for a time limit AbortController with setTimeout). See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("convex/"),
  ({ context, report }) => {
    const flag = (api: string, node: AstNode) =>
      report({
        data: { api, page: GUARDS_PAGE },
        guard: "convex-runtime",
        messageId: "missing",
        node,
      });
    const runsInNode = () => runsOnlyInNode(context.filename, context.cwd);
    const isGlobal = (node: ESTree.IdentifierReference) =>
      (resolveVariable(context.sourceCode, node)?.defs.length ?? 0) === 0;

    function checkModule(source: string, node: AstNode) {
      const name = source.replace(/^node:/, "").split("/")[0];
      if (NODE_MODULES.has(name) && !runsInNode()) {
        flag(source, node);
      }
    }

    return {
      Identifier(node) {
        if (!MISSING_GLOBALS.has(node.name) || node.parent?.type.startsWith("TS")) {
          return;
        }
        const { parent } = node;
        const isName =
          (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) ||
          (parent?.type === "Property" && parent.key === node && !parent.shorthand);
        if (!isName && isGlobal(node) && !runsInNode()) {
          flag(node.name, node);
        }
      },
      ImportDeclaration(node) {
        if (node.importKind !== "type") {
          checkModule(node.source.value, node);
        }
      },
      ImportExpression(node) {
        const source = unwrap(node.source);
        if (source.type === "Literal") {
          checkModule(String(source.value), node);
        }
      },
      MemberExpression(node) {
        const object = unwrap(node.object);
        const root = object.type === "Identifier" ? object.name : null;
        const holder = root ?? memberName(context.sourceCode, object);
        const name = memberName(context.sourceCode, node);
        if (!(holder && name)) {
          return;
        }
        const isMissing =
          MISSING_MEMBERS.get(holder)?.has(name) || (holder === "process" && name !== "env");
        const isShadowed = object.type === "Identifier" && !isGlobal(object);
        if (isMissing && !isShadowed && !runsInNode()) {
          flag(`${holder}.${name}`, node);
        }
      },
    };
  }
);
