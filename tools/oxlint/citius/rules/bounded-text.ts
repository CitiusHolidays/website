import type { ESTree, SourceCode } from "@oxlint/plugins";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import { type AstNode, isFunction, memberName, resolveVariable, staticText, unwrap, walk } from "../shared/ast.ts";
import { functionText, importedFrom, readModule, registeredKind } from "../shared/imported-helper.ts";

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

/** `for (const text of [args.name, args.title])`, and the same list gone through by a method. */
const GONE_THROUGH =
  /for \((?:const|let) (\w+) of \[([^\]]*)\]|\[([^\]]*)\]\s*\.(?:every|forEach|some)\(\s*\(?(\w+)/g;

/** The names stand in a list, and each of the list is compared with a limit. */
function isLimitedInLoop(text: string, field: string) {
  return Array.from(text.matchAll(GONE_THROUGH)).some((found) => {
    const [whole, looped, loopList, methodList, handed] = found;
    const each = looped ?? handed;
    const isListed = new RegExp(`\\b${field}\\b`).test(loopList ?? methodList ?? "");
    const after = text.slice(found.index + whole.length, found.index + whole.length + 200);
    return isListed && new RegExp(`\\b${each}(?:\\.trim\\(\\))?\\.length\\s*[<>]`).test(after);
  });
}

const WHOLE_PATTERN = String.raw`/\^((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\n])*)\$/([a-z]*)`;

/** `/^[a-z ]{1,80}$/`: the whole text, and no part of it may be repeated without end. */
function hasLongest(pattern: string, flags: string) {
  const bare = pattern.replaceAll(/\\./g, "x").replaceAll(/\[[^\]]*\]/g, "x");
  return !(/[*+|]|\{\d+,\}/.test(bare) || flags.includes("m"));
}

/** The name is held against such a pattern, written there or kept in a constant of the file. */
function isLimitedByPattern(text: string, field: string) {
  const tested = `\\.test\\((?:\\w+[?!]?\\.)*${field}\\b`;
  const inPlace = text.matchAll(new RegExp(`${WHOLE_PATTERN}${tested}`, "g"));
  const named = Array.from(text.matchAll(new RegExp(`\\b(\\w+)${tested}`, "g"))).flatMap(([, name]) =>
    Array.from(text.matchAll(new RegExp(`\\bconst ${name} = ${WHOLE_PATTERN}`, "g")))
  );
  return [...inPlace, ...named].some(([, pattern, flags]) => hasLongest(pattern, flags));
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
  if (
    isLimitedInLoop(text, field) ||
    isLimitedByPattern(text, field) ||
    comparisons.some((limit) => new RegExp(limit).test(text))
  ) {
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

const ASKS = new Set(["eq", "get", "has", "hasOwn", "includes", "indexOf"]);
/** `name.trim().toLowerCase()` is still the name. */
const SAME_TEXT = new Set(["normalize", "toLowerCase", "toUpperCase", "trim"]);

/** The text is asked about and then forgotten: nothing keeps it or sends it on. */
function isForgotten(sourceCode: SourceCode, use: AstNode): boolean {
  const { parent } = use;
  switch (parent?.type) {
    case "BinaryExpression":
      return ["!==", "===", "in"].includes(parent.operator);
    case "SwitchStatement":
      return parent.discriminant === use;
    case "CallExpression":
      return (
        parent.arguments.some((argument) => argument === use) &&
        ASKS.has(memberName(sourceCode, parent.callee) ?? "")
      );
    case "MemberExpression": {
      if (parent.property === use) {
        // `WORDS[name]`, read and not written.
        return parent.parent?.type !== "AssignmentExpression" || parent.parent.left !== parent;
      }
      const call = parent.parent;
      const isSame = SAME_TEXT.has(memberName(sourceCode, parent) ?? "");
      return isSame && call?.type === "CallExpression" && isForgotten(sourceCode, call);
    }
    case "TemplateLiteral":
      // Said back to whoever sent it.
      return /^(?:New|Throw)/.test(parent.parent?.type ?? "");
    case "UnaryExpression":
      return parent.operator === "!";
    case "VariableDeclarator":
      return parent.id.type === "Identifier" && areForgotten(sourceCode, parent);
    default:
      return false;
  }
}

/** Every read of the name that a declaration makes. */
function areForgotten(sourceCode: SourceCode, declaration: AstNode, name?: string) {
  const reads = sourceCode
    .getDeclaredVariables(declaration)
    .filter((variable) => !name || variable.name === name)
    .flatMap(({ references }) => references.filter(({ init }) => !init));
  return reads.length > 0 && reads.every(({ identifier }) => isForgotten(sourceCode, identifier));
}

/** The name a field gets in `{ templateName }` or `{ templateName: wanted }`. */
function nameInPattern(pattern: ESTree.ObjectPattern, field: string) {
  const isOpen = pattern.properties.some(({ type }) => type === "RestElement");
  const property = pattern.properties.find(
    (item) =>
      item.type === "Property" && item.key.type === "Identifier" && item.key.name === field
  );
  return !isOpen && property?.type === "Property" && property.value.type === "Identifier"
    ? property.value.name
    : null;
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
    /** Every use of the name asks a list or compares it. Nothing keeps it or sends it on. */
    function isOnlyLookedUp(definition: ESTree.ObjectExpression, field: string) {
      const handler = definition.properties.find(
        (property) =>
          property.type === "Property" &&
          property.key.type === "Identifier" &&
          property.key.name === "handler"
      );
      const fn = handler?.type === "Property" ? handler.value : null;
      const [, args] = isFunction(fn) ? fn.params : [];
      if (fn && args?.type === "ObjectPattern") {
        const name = nameInPattern(args, field);
        return Boolean(name && areForgotten(context.sourceCode, fn, name));
      }
      const uses =
        args?.type === "Identifier"
          ? (resolveVariable(context.sourceCode, args)?.references ?? [])
          : [];
      const verdicts = uses.map(({ identifier }) => {
        const use = identifier.parent;
        if (use?.type === "MemberExpression" && !use.computed) {
          const isOwn = memberName(context.sourceCode, use) === field;
          return isOwn ? isForgotten(context.sourceCode, use) : null;
        }
        // `const { templateName } = args;`
        const pattern = use?.type === "VariableDeclarator" ? use.id : null;
        const name = pattern?.type === "ObjectPattern" ? nameInPattern(pattern, field) : null;
        return Boolean(use && name && areForgotten(context.sourceCode, use, name));
      });
      return verdicts.includes(true) && !verdicts.includes(false);
    }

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
        const definition = node.arguments[0];
        if (
          definition?.type !== "ObjectExpression" ||
          !PUBLIC.has(registeredKind(context.sourceCode, context.filename, node) ?? "")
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
              !readersOf(definition).some((path) => limitsLength(path, field)) &&
              !isOnlyLookedUp(definition, field)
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
