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
function packGuard(name: keyof typeof outtrue.rules, guard: string): Rule {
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
          hits.push({ guard, message, node: node as Ranged });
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
/** `text-brand-text` with no such color in the theme draws nothing. */
export const unknownColorRule = packGuard("known-tokens", "unknown-color");
