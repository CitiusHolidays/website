import { relative, sep } from "node:path";

const TEST_FILE = /\.(?:test|spec|fixture|contract|stories)\.|\.convex\.integration\.|\.mounted\./;
const GENERATED = /(?:^|\/)_generated\//;
const TEST_ONLY =
  /^src\/flows\/|^convex\/crm\/(?:lib\/)?e2e[A-Z]|^src\/components\/portal\/record\/recordList(?:Cases|TestPage)\./;

export function repositoryPath(filename: string, cwd: string) {
  return relative(cwd, filename).split(sep).join("/");
}

/** Code staff, customers or the live server run. Tests, fixtures and the test backend are not. */
export function isProductFile(path: string) {
  return (
    (path.startsWith("src/") || path.startsWith("convex/")) &&
    !(TEST_FILE.test(path) || GENERATED.test(path) || TEST_ONLY.test(path))
  );
}
