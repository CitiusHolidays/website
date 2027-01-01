import type { Context, CreateOnceRule, RuleMeta, Visitor } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";
import allowances from "../allowances.json" with { type: "json" };
import type { AstNode } from "./ast.ts";
import { isProductFile, repositoryPath } from "./files.ts";

interface Allowance {
  count: number;
  reason: string;
}

export type AllowanceList = Record<string, Record<string, Allowance>>;

export const GUARDS_PAGE = "docs/agents/guards.md";

/** `bun run guards` sets this to see every hit, listed or not. */
const SHOW_EVERYTHING = process.env.CITIUS_GUARDS === "all";

const reviewed: AllowanceList = allowances;

interface Hit {
  data: Record<string, string>;
  /** The name the hit is counted under in allowances.json. */
  guard: string;
  messageId: string;
  node: AstNode;
}

export interface GuardContext {
  context: Context;
  path: () => string;
  report: (hit: Omit<Hit, "data"> & { data?: Record<string, string> }) => void;
}

/** The hits to show: one more in a file than its entry says, and every hit in the file is shown. */
export function unlistedHits<Found extends { guard: string }>(hits: readonly Found[], path: string) {
  const counts = new Map<string, number>();
  for (const { guard } of hits) {
    counts.set(guard, (counts.get(guard) ?? 0) + 1);
  }
  return hits.filter(({ guard }) => {
    const allowed = SHOW_EVERYTHING ? 0 : (reviewed[guard]?.[path]?.count ?? 0);
    return (counts.get(guard) ?? 0) > allowed;
  });
}

/**
 * A lint rule that knows the old code reviewed in allowances.json. A file may hold as many hits as
 * its entry says; one more and every hit in the file is shown, so the new one cannot hide.
 */
export function guardRule(
  meta: RuleMeta & { messages: Record<string, string> },
  applies: (path: string) => boolean,
  visitor: (guard: GuardContext) => Visitor
): CreateOnceRule {
  return defineRule({
    createOnce(context: Context) {
      let hits: Hit[] = [];
      let path = "";
      const visits = visitor({
        context,
        path: () => path,
        report: (hit) => {
          // Counted by the code itself, so that breaking a line in two changes no count.
          const isSame = hits.some(({ guard, node }) => guard === hit.guard && node === hit.node);
          if (!isSame) {
            hits.push({ data: {}, ...hit });
          }
        },
      });
      const atEnd = visits["Program:exit"];
      return {
        ...visits,
        before() {
          hits = [];
          path = repositoryPath(context.filename, context.cwd);
          return isProductFile(path) && applies(path);
        },
        "Program:exit"(node) {
          atEnd?.(node);
          for (const { data, guard, messageId, node: found } of unlistedHits(hits, path)) {
            context.report({ data: { ...data, guard }, messageId, node: found });
          }
        },
      };
    },
    meta,
  });
}
