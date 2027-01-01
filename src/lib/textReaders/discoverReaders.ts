import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/**
 * Every exported function that reads outside text, found in the code: its name says so (`parse`,
 * `read`, `normalize`, `clean`, `extract`, `is` and the like) and its first argument is text.
 */
export const REPOSITORY = join(import.meta.dirname, "../../..");
const FOLDERS = ["convex", "src/components/portal", "src/lib"];
const SOURCE = /\.[jt]s$/;
const NOT_SOURCE = /\.(?:test|fixture|integration|d)\.|test\.setup|_generated|betterAuth\/|e2e/i;
const READS = /^(?:clean|extract|is|normali[sz]e|parse|read)(?=[A-Z])/;
const TEXT_TYPE =
  /^(?:string|JsonValue|RuntimeValue|WorkbookCellValue)(?: \| (?:null|undefined))*$/;
const SHEET_TYPE = "WorkbookRows";
/** JavaScript files name no types, so there the name of the argument has to say that it is text. */
const TEXT_NAME = /^(?:code|email|input|name|phone|raw|text|value)$/;

export interface TextReader {
  file: string;
  /** Arguments after the first that have to be given. */
  moreArguments: number;
  name: string;
  reads: "sheet" | "text";
}

type AnyFunction = ts.ArrowFunction | ts.FunctionDeclaration | ts.FunctionExpression;

function exportedFunctions(statement: ts.Statement): { name: string; node: AnyFunction }[] {
  const exported =
    ts.canHaveModifiers(statement) &&
    ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword);
  if (!exported) {
    return [];
  }
  if (ts.isFunctionDeclaration(statement) && statement.name) {
    return [{ name: statement.name.text, node: statement }];
  }
  return ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap(({ initializer, name }) =>
        initializer &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) &&
        ts.isIdentifier(name)
          ? [{ name: name.text, node: initializer }]
          : []
      )
    : [];
}

function whatItReads(argument: ts.ParameterDeclaration): TextReader["reads"] | null {
  if (argument.initializer) {
    return null;
  }
  const type = argument.type?.getText();
  if (type === SHEET_TYPE) {
    return "sheet";
  }
  return (type ? TEXT_TYPE.test(type) : TEXT_NAME.test(argument.name.getText())) ? "text" : null;
}

export function readersIn(file: string, source: string): TextReader[] {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  return parsed.statements.flatMap(exportedFunctions).flatMap(({ name, node }) => {
    const [first, ...more] = node.parameters;
    // What answers later asks a service or a key, and needs more than a table of texts.
    const answersLater = node.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.AsyncKeyword);
    const reads = !answersLater && first && READS.test(name) && whatItReads(first);
    const needed = more.filter(({ initializer, questionToken }) => !(initializer || questionToken));
    return reads ? [{ file, moreArguments: needed.length, name, reads }] : [];
  });
}

export function discoverReaders(): TextReader[] {
  return FOLDERS.flatMap((folder) =>
    readdirSync(join(REPOSITORY, folder), { encoding: "utf8", recursive: true })
      .map((file) => `${folder}/${file}`)
      .filter((file) => SOURCE.test(file) && !NOT_SOURCE.test(file))
      .sort()
      .flatMap((file) => readersIn(file, readFileSync(join(REPOSITORY, file), "utf8")))
  );
}
