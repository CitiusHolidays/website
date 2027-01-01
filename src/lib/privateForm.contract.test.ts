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

const isShared = (one: ts.JsxAttributeLike, file: ts.SourceFile) =>
  ts.isJsxSpreadAttribute(one) && one.expression.getText(file) === "PRIVATE_FORM";
const decides = (one: ts.JsxAttributeLike) =>
  ts.isJsxAttribute(one) && ts.isIdentifier(one.name) && DECIDES.has(one.name.text);

/** What is wrong with the forms of one file: each could put its fields in the address. */
function problemsIn(source: string, path = "part.tsx") {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const problems: string[] = [];
  const look = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(file);
      const own = [...node.attributes.properties];
      const shared = own.map((one) => isShared(one, file)).lastIndexOf(true);
      const after = own
        .slice(shared + 1)
        .some((one) => ts.isJsxSpreadAttribute(one) || decides(one));
      if (name === "form" && (shared < 0 || after)) {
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
  ])("The check sees %s", (source, problem) => {
    expect(problemsIn(source)).toEqual([problem]);
  });

  test("The check lets a good form pass", () => {
    expect(problemsIn("<form {...props} {...PRIVATE_FORM} noValidate onSubmit={send} />")).toEqual(
      []
    );
  });
});
