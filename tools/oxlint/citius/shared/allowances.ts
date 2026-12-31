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
      const line = (node: AstNode) => context.sourceCode.getLoc(node).start.line;
      const visits = visitor({
        context,
        path: () => path,
        report: (hit) => {
          // One statement with three getters is one thing to fix.
          const isSameLine = hits.some(
            ({ guard, node }) => guard === hit.guard && line(node) === line(hit.node)
          );
          if (!isSameLine) {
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
          const counts = new Map<string, number>();
          for (const { guard } of hits) {
            counts.set(guard, (counts.get(guard) ?? 0) + 1);
          }
          for (const hit of hits) {
            const allowed = SHOW_EVERYTHING ? 0 : (reviewed[hit.guard]?.[path]?.count ?? 0);
            if ((counts.get(hit.guard) ?? 0) > allowed) {
              context.report({
                data: { ...hit.data, guard: hit.guard },
                messageId: hit.messageId,
                node: hit.node,
              });
            }
          }
        },
      };
    },
    meta,
  });
}
