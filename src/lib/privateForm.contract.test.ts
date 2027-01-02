import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import ts from "typescript";

const SRC = join(import.meta.dir, "..");
const MADE_BY_HAND = /createElement$/;
const NOT_THE_SITE = /\.test\.|^flows\//;
/** Attributes that decide where a form goes and how, on the form or on the button that sends it. */
const DECIDES = new Set([
  "action",
  "formAction",
  "formMethod",
  "formaction",
  "formmethod",
  "method",
]);

/** Attributes that name the element a component draws. */
const AS = new Set(["as", "component"]);

const isShared = (one: ts.JsxAttributeLike, file: ts.SourceFile) =>
  ts.isJsxSpreadAttribute(one) && one.expression.getText(file) === "PRIVATE_FORM";
const decides = (one: ts.JsxAttributeLike) =>
  ts.isJsxAttribute(one) && ts.isIdentifier(one.name) && DECIDES.has(one.name.text);

/** The words of an expression, but not of a component or a function inside it. */
function textsIn(node: ts.Node): string[] {
  if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
    return [];
  }
  const inside: string[] = [];
  ts.forEachChild(node, (child) => {
    inside.push(...textsIn(child));
  });
  return ts.isStringLiteralLike(node) ? [node.text] : inside;
}

/** Names that can stand for a form in this file: `const Tag = isOpen ? "form" : "div"`, `{ as: Tag = "form" }`. */
function namesOfForms(file: ts.SourceFile) {
  const names = new Set<string>();
  const nextForms = new Set<string>();
  const look = (node: ts.Node) => {
    if (
      (ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isParameter(node)) &&
      node.initializer &&
      ts.isIdentifier(node.name) &&
      textsIn(node.initializer).includes("form")
    ) {
      names.add(node.name.text);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      textsIn(node.right).includes("form")
    ) {
      names.add(node.left.getText(file));
    } else if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text === "next/form" &&
      node.importClause?.name
    ) {
      nextForms.add(node.importClause.name.text);
    }
    ts.forEachChild(node, look);
  };
  look(file);
  return { names, nextForms };
}

/** What is wrong with the forms of one file: each could put its fields in the address. */
function problemsIn(source: string, path = "part.tsx") {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems: string[] = [];
  const { names, nextForms } = namesOfForms(file);
  /** `form`, `m.form`, a tag held in a variable, or `<Group as="form">`. */
  const isForm = (tag: string, own: readonly ts.JsxAttributeLike[]) =>
    tag === "form" ||
    tag.endsWith(".form") ||
    names.has(tag) ||
    names.has(tag.split(".").at(0) ?? "") ||
    own.some(
      (one) =>
        ts.isJsxAttribute(one) &&
        AS.has(one.name.getText(file)) &&
        one.initializer &&
        textsIn(one.initializer).includes("form")
    );
  const look = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(file);
      const own = [...node.attributes.properties];
      const shared = own.map((one) => isShared(one, file)).lastIndexOf(true);
      const after = own
        .slice(shared + 1)
        .some((one) => ts.isJsxSpreadAttribute(one) || decides(one));
      if (nextForms.has(name)) {
        // Its whole work is to put the fields in the address of the next page.
        problems.push("a form of next/form");
      } else if (isForm(name, own) && (shared < 0 || after)) {
        problems.push(shared < 0 ? "a form without PRIVATE_FORM" : "something after PRIVATE_FORM");
      }
      if (["button", "Button", "input"].includes(name) && own.some(decides)) {
        problems.push("a button that sends its form by itself");
      }
    } else if (
      ts.isCallExpression(node) &&
      MADE_BY_HAND.test(node.expression.getText(file)) &&
      node.arguments[0]?.getText(file) === '"form"'
    ) {
      problems.push("a form made by hand");
    }
    ts.forEachChild(node, look);
  };
  look(file);
  return problems;
}

const files = [...new Glob("**/*.{js,jsx,ts,tsx}").scanSync(SRC)].filter(
  (file) => !NOT_THE_SITE.test(file)
);

describe("Forms", () => {
  test("None can put its fields in the address when it is sent without its scripts", () => {
    const found = files.flatMap((file) =>
      problemsIn(readFileSync(join(SRC, file), "utf8"), file).map(
        (problem) => `${file}: ${problem}`
      )
    );
    // `<form {...PRIVATE_FORM} onSubmit={send}>`. In the Staff Workspace use `PortalForm`.
    expect(found).toEqual([]);
  });

  test("The ones with a password or an enquiry are looked at too", () => {
    for (const file of ["components/auth/AuthLoginForm.js", "components/ui/ModernContactForm.js"]) {
      expect(files).toContain(file);
      const source = readFileSync(join(SRC, file), "utf8");
      expect(problemsIn(source)).toEqual([]);
      // The old fault, planted: the check has to see it.
      expect(problemsIn(source.replace("{...PRIVATE_FORM}", ""))).toEqual([
        "a form without PRIVATE_FORM",
      ]);
    }
  });

  test.each([
    ["<form onSubmit={send}><input name='password' /></form>", "a form without PRIVATE_FORM"],
    ['<form method="post" onSubmit={send} />', "a form without PRIVATE_FORM"],
    ['<form {...PRIVATE_FORM} method="get" />', "something after PRIVATE_FORM"],
    ["<form {...PRIVATE_FORM} {...props} />", "something after PRIVATE_FORM"],
    ['<button formMethod="get" />', "a button that sends its form by itself"],
    ['React.createElement("form", { onSubmit: send })', "a form made by hand"],
    ["<m.form onSubmit={send}><input name='phone' /></m.form>", "a form without PRIVATE_FORM"],
    ["<motion.form {...PRIVATE_FORM} {...props} />", "something after PRIVATE_FORM"],
    ['const Tag = isOpen ? "form" : "div"; <Tag onSubmit={send} />', "a form without PRIVATE_FORM"],
    [
      'const Box = ({ as: Tag = "form" }) => <Tag onSubmit={send} />',
      "a form without PRIVATE_FORM",
    ],
    ['let Tag; Tag = "form"; <Tag onSubmit={send} />', "a form without PRIVATE_FORM"],
    ['const Moving = m.create("form"); <Moving onSubmit={send} />', "a form without PRIVATE_FORM"],
    ['const TAGS = { edit: "form" }; <TAGS.edit />', "a form without PRIVATE_FORM"],
    ['<Reorder.Group as="form" />', "a form without PRIVATE_FORM"],
    ['import Form from "next/form"; <Form action="/places" />', "a form of next/form"],
    ['import Go from "next/form"; <Go {...PRIVATE_FORM} />', "a form of next/form"],
  ])("The check sees %s", (source, problem) => {
    expect(problemsIn(source)).toEqual([problem]);
  });

  test.each([
    "<form {...props} {...PRIVATE_FORM} noValidate onSubmit={send} />",
    "<m.form {...PRIVATE_FORM} noValidate onSubmit={send} />",
    'const Tag = isOpen ? "form" : "div"; <Tag {...PRIVATE_FORM} onSubmit={send} />',
    'const Tag = isOpen ? "section" : "div"; <Tag />',
    'const Panel = () => { const kind = "form"; return <p>{kind}</p>; }; <Panel />',
    'import { Form } from "./Form"; <Form />',
  ])("The check lets %s pass", (source) => {
    expect(problemsIn(source)).toEqual([]);
  });
});
