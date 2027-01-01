import type { ESTree, SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import { type AstNode, isFunction, memberName, staticText, unwrap, walk } from "../shared/ast.ts";
import { functionText, importedFrom, readModule } from "../shared/imported-helper.ts";

const PUBLIC = new Set(["action", "mutation"]);
/** Names and file types that come from outside and are kept or sent on. */
const OUTSIDE_TEXT = /^(?:contentType|label|mimeType|name|title)$|[a-z]Name$/;
/** The shared helpers, and the MIME check that has refused long types since before them. */
const BOUNDING_HELPER = /^(?:bounded[A-Z]\w*|isAllowedAttachmentMimeType|claimedProofTypeError)$/;
/** A checking function, by the usual words for one. `save(name)` proves nothing about a length. */
const CALLED = /\b((?:check|clean|valid|parse|read|limit|assert)\w*)\(/g;
const HAS_LIMIT = /\blength\s*[<>]|[<>]=?\s*[\w.?!()]+\.length\b|\.slice\(0,/;

/** `v.string()` with nothing around it but `v.optional`. */
function isPlainText(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  if (node.type !== "CallExpression") {
    return false;
  }
  const kind = memberName(sourceCode, node.callee);
  if (kind === "optional") {
    return Boolean(node.arguments[0] && isPlainText(sourceCode, node.arguments[0]));
  }
  return kind === "string";
}

/** Whether a function compares a length, itself or through a function it hands the text to. */
function limits(path: string, name: string, depth = 0): boolean {
  if (BOUNDING_HELPER.test(name)) {
    return true;
  }
  const text = functionText(path, name);
  if (!text || depth > 2) {
    return false;
  }
  return (
    HAS_LIMIT.test(text) ||
    Array.from(text.matchAll(CALLED)).some(
      ([, inner]) => inner !== name && limits(path, inner, depth + 1)
    )
  );
}

/** Whether a file compares this argument's length, or hands it to a function that does. */
function limitsLength(path: string, field: string) {
  const text = readModule(path);
  const value = `\\b${field}[?!]?(?:\\.trim\\(\\))?`;
  const comparisons = [
    `${value}\\.(?:length\\s*[<>]|slice\\(0,)`,
    // `(args.name?.length ?? 0) > LONGEST`, for a name that may be left out.
    `${value}\\.length\\s*\\?\\?\\s*0\\)\\s*[<>]`,
    // `LONGEST < args.name.length` is the same check, written the other way round.
    `[<>]=?\\s*(?:\\w+[?!]?\\.)*${value}\\.length\\b`,
  ];
  if (comparisons.some((limit) => new RegExp(limit).test(text))) {
    return true;
  }
  const calls = text.matchAll(new RegExp(`\\b(\\w+)\\((?:\\w+\\.)*${field}\\b`, "g"));
  for (const [, name] of calls) {
    if (limits(path, name)) {
      return true;
    }
  }
  return false;
}

export const boundedTextRule = guardRule(
  {
    docs: { description: "A name or file type from outside has a longest length." },
    messages: {
      unbounded:
        "Anyone who may call this can send a `{{field}}` of any length, which slips past upload limits and can make the record too big to read or delete. Read it with `boundedText(args.{{field}}, \"What it is\")` or, for a file, `boundedFileName(args.{{field}})` from convex/lib/boundedText.ts; check a file type with isAllowedAttachmentMimeType. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("convex/"),
  ({ context, report }) => {
    /** This file, and the files whose functions are handed the arguments. */
    function readersOf(definition: ESTree.ObjectExpression) {
      const paths = new Set([context.filename]);
      const handler = definition.properties.find(
        (property) =>
          property.type === "Property" &&
          property.key.type === "Identifier" &&
          property.key.name === "handler"
      );
      const addSource = (value: AstNode) => {
        const node = unwrap(value);
        const source =
          node.type === "Identifier"
            ? importedFrom(context.sourceCode, context.filename, node)
            : null;
        if (source) {
          paths.add(source.path);
        }
      };
      if (handler?.type === "Property") {
        addSource(handler.value);
        if (isFunction(handler.value)) {
          walk(context.sourceCode, handler.value, (node) => {
            const isHandedOn =
              node.type === "CallExpression" &&
              node.arguments.some(
                (argument) => argument.type === "Identifier" && argument.name === "args"
              );
            if (isHandedOn && node.type === "CallExpression") {
              addSource(node.callee);
            }
            return true;
          });
        }
      }
      return [...paths];
    }

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        const definition = node.arguments[0];
        if (
          callee.type !== "Identifier" ||
          !PUBLIC.has(callee.name) ||
          definition?.type !== "ObjectExpression"
        ) {
          return;
        }
        const args = definition.properties.find(
          (property) =>
            property.type === "Property" &&
            property.key.type === "Identifier" &&
            property.key.name === "args"
        );
        if (args?.type !== "Property") {
          return;
        }
        walk(context.sourceCode, args.value, (inner) => {
          if (inner.type === "Property") {
            const field =
              inner.key.type === "Identifier"
                ? inner.key.name
                : staticText(context.sourceCode, inner.key);
            if (
              field &&
              OUTSIDE_TEXT.test(field) &&
              isPlainText(context.sourceCode, inner.value) &&
              !readersOf(definition).some((path) => limitsLength(path, field))
            ) {
              const data = { field, page: GUARDS_PAGE };
              report({ data, guard: "bounded-text", messageId: "unbounded", node: inner });
            }
          }
          return true;
        });
      },
    };
  }
);
