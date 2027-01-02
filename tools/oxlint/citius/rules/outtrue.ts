import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Ranged, Rule } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";
import outtrue from "outtrue";
import { GUARDS_PAGE, unlistedHits } from "../shared/allowances.ts";
import { isProductFile, repositoryPath } from "../shared/files.ts";

/**
 * A ready-made rule as one of our guards: only on product code, with its old hits counted in
 * allowances.json, and with a message that names the guard. Its automatic fix is left out, because
 * every hit changes what somebody sees.
 */
function packGuard(
  name: keyof typeof outtrue.rules,
  guard: string,
  reword = (message: string, _cwd: string) => message
): Rule {
  return defineRule({
    create(context) {
      const path = repositoryPath(context.filename, context.cwd);
      if (!(path.startsWith("src/") && isProductFile(path))) {
        return {};
      }
      const hits: { guard: string; message: string; node: Ranged }[] = [];
      const visits = outtrue.rules[name].create({
        cwd: context.cwd,
        filename: context.filename,
        id: context.id,
        options: [],
        report: ({ message, node }) => {
          // SAFETY: the node comes from Oxlint's own tree, where every node has its place.
          hits.push({ guard, message: reword(message, context.cwd), node: node as Ranged });
        },
        settings: {},
        sourceCode: context.sourceCode,
      });
      const atEnd = visits["Program:exit"];
      return {
        ...visits,
        "Program:exit"(program) {
          atEnd?.(program);
          for (const { message, node } of unlistedHits(hits, path)) {
            context.report({ message: `${message} See ${GUARDS_PAGE}, \`${guard}\`.`, node });
          }
        },
      };
    },
    meta: { type: "problem" },
  });
}

/** `transition-[transform]` leaves Tailwind 4's `scale-*` and `translate-*` to jump. */
export const jumpyPressRule = packGuard("transition-covers-change", "jumpy-press");
/** A button that is off still shrinks under the finger. */
export const pressWhenOffRule = packGuard("no-press-when-disabled", "press-when-off");
const THEME_FILE = "src/app/globals.css";
const THEME_COLOR = /--color-([a-z][\w-]*)\s*:/g;
/** The class as it is written, and the one the package would have in its place, which is a guess. */
const SUGGESTED = /^(\S+) names a color .* Write (\S+?)(?:\.|, or add .*)$/;
/** Its other ways on that leave somebody without a color to choose. */
const GUESS = /(?<=so it renders nothing\.) (?:Write|Add) .*$/;
const themes = new Map<string, string[]>();

function colorsOfTheme(cwd: string) {
  const file = join(cwd, THEME_FILE);
  const known = themes.get(file);
  const colors =
    known ??
    (existsSync(file)
      ? [
          ...new Set(
            Array.from(readFileSync(file, "utf8").matchAll(THEME_COLOR), ([, name]) => name)
          ),
        ].sort()
      : []);
  themes.set(file, colors);
  return colors;
}

/**
 * `text-brand-drak` is a slip. `bg-brand-night` is not, though `light` is one letter away and nearly
 * white: a slip keeps the first letter of its word, and is no word the theme has in another color.
 */
function isSlip(written: string, meant: string, colors: readonly string[]) {
  const [now, then] = [written, meant].map((name) => name.split("-"));
  const words = new Set(colors.flatMap((color) => color.split("-")));
  const other = now.filter((word, index) => word !== then[index]);
  const [word = ""] = other;
  return (
    now.length === then.length &&
    other.length === 1 &&
    word[0] === then[now.indexOf(word)][0] &&
    !words.has(word)
  );
}

/** Names what there is to choose from, and a close spelling only where it was surely meant. */
function withThemeColors(message: string, cwd: string) {
  const colors = colorsOfTheme(cwd);
  const [, written = "", meant = ""] = SUGGESTED.exec(message) ?? [];
  const slip = meant && isSlip(written, meant, colors) ? ` If you meant ${meant}, write that. Otherwise choose` : " Choose";
  const choice = ` a color that ${THEME_FILE} defines: ${colors.join(", ")}.`;
  const said = message.replace(GUESS, () => slip + choice);
  return `${said} Then check that the text can be read on its background.`;
}

/** `text-brand-text` with no such color in the theme draws nothing. */
export const unknownColorRule = packGuard("known-tokens", "unknown-color", withThemeColors);
