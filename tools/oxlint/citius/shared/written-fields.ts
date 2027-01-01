import type { SourceCode, Variable } from "@oxlint/plugins";
import {
  type AstNode,
  calleeName,
  initializerOf,
  isFunction,
  localFunction,
  memberName,
  resolveVariable,
  returnedValues,
  staticText,
  unwrap,
} from "./ast.ts";

const MAX_DEPTH = 8;
/** Helpers that hand back the fields they are given, and which argument holds those. */
const HANDS_BACK = new Map([
  ["withChangeMarks", 2],
  ["withoutIdleTime", 1],
]);

/** The fields a database write sets, and the parts of it this file does not spell out. */
export interface WrittenFields {
  fields: Map<string, AstNode>;
  hidden: AstNode[];
}

/** Reads a write's value through spreads, helpers in the same file, and later `patch.x = ...`. */
export function writtenFields(sourceCode: SourceCode, value: AstNode): WrittenFields {
  const fields = new Map<string, AstNode>();
  const hidden: AstNode[] = [];
  const seen = new Set<AstNode | Variable>();

  /** `for (const [field, value] of Object.entries(source))` names the fields of `source`. */
  function readLoopKey(key: AstNode, depth: number) {
    const name = unwrap(key);
    const variable = name.type === "Identifier" ? resolveVariable(sourceCode, name) : null;
    const loop = variable?.defs[0]?.node.parent?.parent;
    const list = loop?.type === "ForOfStatement" ? unwrap(loop.right) : null;
    const source = list?.type === "CallExpression" ? list.arguments[0] : null;
    if (list?.type === "CallExpression" && source && isObjectCall(list.callee, "entries")) {
      read(source, depth + 1);
      return;
    }
    hidden.push(key);
  }

  function isObjectCall(callee: AstNode, method: string) {
    const target = unwrap(callee);
    return (
      target.type === "MemberExpression" &&
      target.object.type === "Identifier" &&
      target.object.name === "Object" &&
      memberName(sourceCode, target) === method
    );
  }

  /** Everything done to an object after it was made: `x.a = 1`, `x[key] = 1`, `Object.assign(x, y)`. */
  function readChanges(variable: Variable, depth: number) {
    if (seen.has(variable) || depth > MAX_DEPTH) {
      return;
    }
    seen.add(variable);
    for (const { identifier } of variable.references) {
      const { parent } = identifier;
      if (parent?.type === "MemberExpression" && parent.object === identifier) {
        const isTarget =
          parent.parent?.type === "AssignmentExpression" && parent.parent.left === parent;
        if (isTarget) {
          const name = memberName(sourceCode, parent);
          if (name) {
            fields.set(name, parent.parent.right);
          } else {
            readLoopKey(parent.property, depth);
          }
        }
      } else if (parent?.type === "CallExpression") {
        const position = parent.arguments.findIndex((argument) => argument === identifier);
        if (position === 0 && isObjectCall(parent.callee, "assign")) {
          for (const source of parent.arguments.slice(1)) {
            read(source, depth + 1);
          }
        } else if (position >= 0) {
          readParameter(parent, position, depth);
        }
      }
    }
  }

  /** A helper in this file that is handed the object may fill in more of it. */
  function readParameter(call: AstNode, position: number, depth: number) {
    if (call.type !== "CallExpression" || call.callee.type !== "Identifier") {
      return;
    }
    const fn = localFunction(resolveVariable(sourceCode, call.callee));
    const parameter = fn?.params[position];
    if (fn && parameter?.type === "Identifier") {
      const variable = sourceCode
        .getDeclaredVariables(fn)
        .find(({ name }) => name === parameter.name);
      if (variable) {
        readChanges(variable, depth + 1);
      }
    }
  }

  /**
   * A parameter of a helper only this file can call holds what its callers hand over. Read all of
   * them, or answer false when something else may call it too.
   */
  function readCallers(variable: Variable, depth: number) {
    const fn = variable.defs[0]?.type === "Parameter" ? variable.defs[0].node : null;
    if (!isFunction(fn) || fn.type !== "FunctionDeclaration" || !fn.id) {
      return false;
    }
    const position = fn.params.findIndex((parameter) => parameter === variable.identifiers[0]);
    const helper = resolveVariable(sourceCode, fn.id);
    if (position < 0 || !helper || fn.parent.type !== "Program") {
      return false;
    }
    if (seen.has(variable)) {
      return true;
    }
    const given = helper.references.map(({ identifier }) => {
      const { parent } = identifier;
      const isCall = parent?.type === "CallExpression" && parent.callee === identifier;
      return isCall ? parent.arguments[position] : null;
    });
    if (given.length === 0 || !given.every((argument) => argument)) {
      return false;
    }
    for (const argument of given) {
      if (argument) {
        read(argument, depth + 1);
      }
    }
    readChanges(variable, depth);
    return true;
  }

  /** The calls a value comes from, such as `row ? await copiesOf(row) : null`. Null when unsure. */
  function callsBehind(target: AstNode, depth = 0): AstNode[] | null {
    const node = unwrap(target);
    if (depth > MAX_DEPTH) {
      return null;
    }
    if (node.type === "CallExpression") {
      return [node];
    }
    if (node.type === "Literal") {
      return [];
    }
    if (node.type === "ConditionalExpression") {
      const [first, second] = [node.consequent, node.alternate].map((side) =>
        callsBehind(side, depth + 1)
      );
      return first && second ? [...first, ...second] : null;
    }
    const made =
      node.type === "Identifier" ? initializerOf(resolveVariable(sourceCode, node)) : null;
    return made ? callsBehind(made, depth + 1) : null;
  }

  /** One part of an answer, `copies.marks` or `const { marks } = ...`, is judged by who answers. */
  function readPart(part: AstNode, whole: AstNode | null | undefined) {
    hidden.push(...((whole && callsBehind(whole)) ?? [part]));
  }

  function readCall(node: AstNode, depth: number) {
    if (node.type !== "CallExpression") {
      return;
    }
    if (isObjectCall(node.callee, "assign")) {
      for (const source of node.arguments) {
        read(source, depth + 1);
      }
      return;
    }
    if (isObjectCall(node.callee, "fromEntries")) {
      let source = node.arguments[0] ? unwrap(node.arguments[0]) : null;
      while (source?.type === "CallExpression" && !isObjectCall(source.callee, "entries")) {
        source = source.callee.type === "MemberExpression" ? unwrap(source.callee.object) : null;
      }
      const entries = source?.type === "CallExpression" ? source.arguments[0] : null;
      if (entries) {
        read(entries, depth + 1);
      } else {
        hidden.push(node);
      }
      return;
    }
    const name = calleeName(node);
    if (name === "propertiesWhen") {
      const make = node.arguments[1];
      for (const made of isFunction(make) ? returnedValues(sourceCode, make) : [node]) {
        read(made, depth + 1);
      }
      return;
    }
    const given = node.arguments[HANDS_BACK.get(name ?? "") ?? -1];
    if (given) {
      read(given, depth + 1);
      return;
    }
    const callee = unwrap(node.callee);
    const fn =
      callee.type === "Identifier" ? localFunction(resolveVariable(sourceCode, callee)) : null;
    if (!fn) {
      hidden.push(node);
      return;
    }
    if (seen.has(fn)) {
      return;
    }
    seen.add(fn);
    for (const returned of returnedValues(sourceCode, fn)) {
      read(returned, depth + 1);
    }
  }

  function readObject(node: AstNode, depth: number) {
    if (node.type !== "ObjectExpression") {
      return;
    }
    for (const property of node.properties) {
      if (property.type === "SpreadElement") {
        read(property.argument, depth + 1);
      } else {
        const { key } = property;
        const name =
          property.computed || key.type !== "Identifier" ? staticText(sourceCode, key) : key.name;
        if (name) {
          fields.set(name, property.value);
        } else {
          hidden.push(key);
        }
      }
    }
  }

  function read(target: AstNode, depth: number) {
    const node = unwrap(target);
    if (depth > MAX_DEPTH) {
      hidden.push(node);
      return;
    }
    switch (node.type) {
      case "ObjectExpression":
        readObject(node, depth);
        return;
      case "ConditionalExpression":
        read(node.consequent, depth + 1);
        read(node.alternate, depth + 1);
        return;
      case "LogicalExpression":
        read(node.right, depth + 1);
        return;
      case "Literal":
        return;
      case "CallExpression":
        readCall(node, depth);
        return;
      case "Identifier": {
        const variable = resolveVariable(sourceCode, node);
        const definition = variable?.defs[0];
        const initializer =
          definition?.type === "Variable" &&
          definition.node.type === "VariableDeclarator" &&
          definition.node.id.type === "Identifier"
            ? definition.node.init
            : null;
        if (variable && initializer) {
          if (!seen.has(variable)) {
            read(initializer, depth + 1);
            readChanges(variable, depth);
          }
        } else if (node.name !== "undefined" && !(variable && readCallers(variable, depth))) {
          const isPart =
            definition?.node.type === "VariableDeclarator" &&
            definition.node.id.type === "ObjectPattern";
          readPart(node, isPart ? definition.node.init : null);
          if (variable) {
            readChanges(variable, depth);
          }
        }
        return;
      }
      case "MemberExpression":
        readPart(node, node.object);
        return;
      default:
        hidden.push(node);
    }
  }

  read(value, 0);
  return { fields, hidden };
}
