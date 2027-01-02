import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * A customer read "Job card", "Confirmed offer received" and "Confirmed trip packet" under their own
 * trip. What the office calls its records stays out of every text of the Customer Account.
 */
const OFFICE_WORDS =
  /\b(?:job cards?|packets?|confirmed offers?|offer received|organi[sz]er access|traveller access|visa records?|passport records?|sales decision|contracting|spoc|handoff)\b/i;
const COMMENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm;
const TEXTS = />([^<>{}]*[a-z][^<>{}]*)<|"([^"\n]* [^"\n]*)"|`([^`\n]* [^`\n]*)`|"([A-Z][^"\n]*)"/g;
const CODE = /\.(?:jsx?|tsx?)$/;

test("No text of the Customer Account uses the office's words", () => {
  const found = readdirSync(import.meta.dir, { recursive: true })
    .map(String)
    .filter((name) => CODE.test(name) && !name.includes(".test."))
    .flatMap((name) => {
      const code = readFileSync(join(import.meta.dir, name), "utf8").replace(COMMENTS, "");
      return [...code.matchAll(TEXTS)]
        .map((texts) => (texts.slice(1).find(Boolean) ?? "").replace(/\s+/g, " ").trim())
        .filter((text) => OFFICE_WORDS.test(text))
        .map((text) => `${name}: ${text}`);
    });
  expect(found).toEqual([]);
});
