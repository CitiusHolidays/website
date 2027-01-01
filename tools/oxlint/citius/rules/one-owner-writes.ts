import type { ESTree, SourceCode } from "@oxlint/plugins";
import { ANY_TABLE_WRITERS, DELETE_OWNERS, WRITE_GUARDS } from "../owners.ts";
import { GUARDS_PAGE, guardRule } from "../shared/allowances.ts";
import {
  type AstNode,
  initializerOf,
  memberName,
  resolveVariable,
  staticText,
  unwrap,
} from "../shared/ast.ts";
import { importedHelperLeavesAlone } from "../shared/imported-helper.ts";
import { writtenFields } from "../shared/written-fields.ts";

const WRITES = new Set(["delete", "insert", "patch", "replace"]);
const WRITER_NAME = /^(?:insert|patch|replace)/;
const DATABASE_NAME = /^(?:db|database)$/i;
const GUARDED_TABLES = new Set(WRITE_GUARDS.flatMap(({ tables }) => Object.keys(tables)));

/** `ctx.db`, `db` from `const { db } = ctx`, and a name given to either. */
function isDatabase(sourceCode: SourceCode, value: AstNode): boolean {
  const node = unwrap(value);
  if (node.type === "MemberExpression") {
    return memberName(sourceCode, node) === "db";
  }
  if (node.type !== "Identifier") {
    return false;
  }
  const variable = resolveVariable(sourceCode, node);
  const initializer = initializerOf(variable);
  if (initializer) {
    return isDatabase(sourceCode, initializer);
  }
  const name = variable?.identifiers[0];
  const annotation = name && "typeAnnotation" in name ? name.typeAnnotation : null;
  if (annotation && /^:\s*(?:Map|Set|WeakMap)\b/.test(sourceCode.getText(annotation))) {
    return false;
  }
  const pattern = variable?.defs[0]?.node;
  const property =
    pattern?.type === "VariableDeclarator" && pattern.id.type === "ObjectPattern"
      ? pattern.id.properties.find(
          (item) => item.type === "Property" && item.value === variable?.identifiers[0]
        )
      : null;
  if (property?.type === "Property" && property.key.type === "Identifier") {
    return property.key.name === "db";
  }
  return DATABASE_NAME.test(node.name);
}

/** A value that says "nothing yet" when a record is made: no seat, no amount. */
function isBlank(value: AstNode) {
  const node = unwrap(value);
  return (
    (node.type === "Literal" && (node.value === "" || node.value === 0 || node.value === null)) ||
    (node.type === "Identifier" && node.name === "undefined")
  );
}

interface Write {
  isInsert: boolean;
  table: AstNode;
  value: AstNode | undefined;
}

export const oneOwnerWritesRule = guardRule(
  {
    docs: { description: "Fields that carry a rule are written by the one module that keeps it." },
    messages: {
      detached:
        "Call `ctx.db.patch(...)` where the write happens instead of storing or passing the method: a guard cannot see which table a stored method writes. See {{page}}, `{{guard}}`.",
      deletePath:
        "This is a second way to delete a `{{table}}` record. Only {{owner}} may, because what belongs to the record goes with it there. Call the delete in that file. See {{page}}, `{{guard}}`.",
      hidden:
        "This write to `{{table}}` hides its fields, and `{{table}}` holds {{what}} ({{fields}}), which only {{owner}} may write. Write the fields out here, or build the value in this file, so the guard can read it. See {{page}}, `{{guard}}`.",
      secondPath:
        "This is a second way to write {{what}} (`{{table}}.{{fields}}`). Only {{owner}} may, because it keeps the rules that go with it. Use {{instead}}. See {{page}}, `{{guard}}`.",
      unnamedTable:
        "Name the table in this write, as `ctx.db.{{method}}(\"travellers\", id, ...)`. Without the name no guard can tell what is written. See {{page}}, `{{guard}}`.",
    },
    type: "problem",
  },
  (path) => path.startsWith("convex/"),
  ({ context, path, report }) => {
    /** `insertWithE2eOwnership(ctx, "tickets", {...})` writes as much as `ctx.db.insert` does. */
    function helperWrite(node: ESTree.CallExpression, name: string): Write | null {
      const position = node.arguments.findIndex((argument) =>
        GUARDED_TABLES.has(staticText(context.sourceCode, argument) ?? "")
      );
      if (position < 0) {
        return null;
      }
      const isInsert = name.startsWith("insert");
      return {
        isInsert,
        table: node.arguments[position],
        value: node.arguments[position + (isInsert ? 1 : 2)],
      };
    }

    /** A parameter whose written-out type has none of the fields cannot carry one in. */
    function isTypedWithout(part: AstNode, fields: readonly string[]) {
      let variable =
        part.type === "Identifier" ? resolveVariable(context.sourceCode, part) : null;
      const declared = variable?.defs[0]?.node;
      // `const { seats, ...details } = pnr` is no more than the type of `pnr` says.
      if (
        declared?.type === "VariableDeclarator" &&
        declared.id.type === "ObjectPattern" &&
        declared.init?.type === "Identifier" &&
        declared.id.properties.at(-1)?.type === "RestElement"
      ) {
        variable = resolveVariable(context.sourceCode, declared.init);
      }
      const name = variable?.identifiers[0];
      const annotation = name && "typeAnnotation" in name ? name.typeAnnotation : null;
      if (!annotation) {
        return false;
      }
      const text = context.sourceCode.getText(annotation);
      return (
        /^:\s*(?:Partial<)?(?:Pick<|\{)/.test(text) &&
        !(/\[\w+:/.test(text) || fields.some((field) => new RegExp(`\\b${field}\\b`).test(text)))
      );
    }

    function mayWrite(part: AstNode, fields: readonly string[]) {
      if (isTypedWithout(part, fields)) {
        return false;
      }
      return !(
        part.type === "CallExpression" &&
        importedHelperLeavesAlone(context.sourceCode, context.filename, part, fields)
      );
    }

    function check({ isInsert, table, value }: Write, node: AstNode) {
      const tableName = staticText(context.sourceCode, table);
      if (!(tableName && GUARDED_TABLES.has(tableName))) {
        return;
      }
      const written = value ? writtenFields(context.sourceCode, value) : null;
      for (const guard of WRITE_GUARDS) {
        const guarded = guard.tables[tableName];
        if (!guarded || guard.owner === path()) {
          continue;
        }
        const set = guarded.filter((field) => {
          const field_ = written?.fields.get(field);
          return field_ && !(isInsert && isBlank(field_));
        });
        const data = {
          instead: guard.instead,
          owner: guard.owner,
          page: GUARDS_PAGE,
          table: tableName,
          what: guard.what,
        };
        if (set.length > 0) {
          const fields = set.join(", ");
          report({ data: { ...data, fields }, guard: guard.id, messageId: "secondPath", node });
        } else if (!written || written.hidden.some((part) => mayWrite(part, guarded))) {
          const fields = guarded.join(", ");
          report({ data: { ...data, fields }, guard: guard.id, messageId: "hidden", node });
        }
      }
    }

    return {
      CallExpression(node) {
        const callee = unwrap(node.callee);
        if (callee.type === "Identifier") {
          // Whatever a helper is called, a table's name with an object after it is a write.
          const write = helperWrite(node, callee.name);
          const isPlain = write?.value && unwrap(write.value).type === "ObjectExpression";
          if (write && (isPlain || WRITER_NAME.test(callee.name))) {
            check(write, node);
          }
          return;
        }
        const method = memberName(context.sourceCode, callee);
        if (
          callee.type !== "MemberExpression" ||
          !(method && WRITES.has(method) && isDatabase(context.sourceCode, callee.object))
        ) {
          return;
        }
        const [table] = node.arguments;
        if (method === "delete") {
          const tableName = table ? staticText(context.sourceCode, table) : null;
          if (node.arguments.length === 1) {
            const data = { method, page: GUARDS_PAGE };
            report({ data, guard: "unnamed-table", messageId: "unnamedTable", node });
            return;
          }
          const owner = tableName ? DELETE_OWNERS.get(tableName) : undefined;
          if (tableName && owner && owner !== path()) {
            const data = { owner, page: GUARDS_PAGE, table: tableName };
            report({ data, guard: "record-deletes", messageId: "deletePath", node });
          }
          return;
        }
        const isInsert = method === "insert";
        const isNamed = table && staticText(context.sourceCode, table) !== null;
        if (!(isNamed || ANY_TABLE_WRITERS.has(path()))) {
          const data = { method, page: GUARDS_PAGE };
          report({ data, guard: "unnamed-table", messageId: "unnamedTable", node });
          return;
        }
        check({ isInsert, table, value: node.arguments[isInsert ? 1 : 2] }, node);
      },
      MemberExpression(node) {
        const method = memberName(context.sourceCode, node);
        const isCalled = node.parent?.type === "CallExpression" && node.parent.callee === node;
        if (!isCalled && method && WRITES.has(method)) {
          if (isDatabase(context.sourceCode, node.object)) {
            report({
              data: { page: GUARDS_PAGE },
              guard: "unnamed-table",
              messageId: "detached",
              node,
            });
          }
        }
      },
    };
  }
);
