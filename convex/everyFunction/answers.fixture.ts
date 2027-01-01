import type { Value } from "convex/values";
import { expect } from "vitest";
import { ALL_ROLES } from "../crm/lib/rolePolicy";
import { isRuntimeObject } from "../lib/runtimeValues";
import { freshInputs, type Inputs, moreReads, NOT_REACHED } from "./calls.fixture";
import { type Company, CUSTOMER, ORGANIZER, STRANGER } from "./company.fixture";
import { ask, type BackendFunction, everyFunction } from "./everyFunction.fixture";
import { plain, readEverything, rowsOf } from "./ledger.fixture";
import { compareWithRecord } from "./record.fixture";

/** Its rows are written side by side in the same moment, so which of them comes first is luck. */
const ORDER_IS_LUCK = new Set(["crm/settings:listOperationalEffectReceipts"]);

/** One line for each row or part of an answer, so that a difference points at it. */
function answerLines(answer: Value): string[] {
  const rows = rowsOf(answer);
  const lines = (rows ?? []).map((row) => `  - ${JSON.stringify(row)}`);
  if (rows?.length === 0) {
    lines.push("  no rows");
  }
  if (Array.isArray(answer)) {
    return lines;
  }
  if (!(answer && isRuntimeObject(answer)) || answer instanceof ArrayBuffer) {
    return [`  ${JSON.stringify(answer)}`];
  }
  return lines.concat(
    Object.entries(answer)
      .filter(([name]) => !(rows && name === "page") && name !== "continueCursor")
      .map(([name, value]) => `  ${name}: ${JSON.stringify(value)}`)
  );
}

const isEmpty = (answer: Value) => answer === null || rowsOf(answer)?.length === 0;

/** Every read answers with the same rows, amounts and dates as before. */
export async function checkAnswers(company: Company) {
  const { labels } = await readEverything(company);
  const modules = new Map<string, string>();
  const functions = (await everyFunction()).filter(
    ({ id, isPublic, kind }) => isPublic && kind === "query" && !NOT_REACHED.has(id)
  );
  const reads: { called: BackendFunction; inputs: Inputs; when: string }[] = [
    ...functions.map((called) => ({ called, inputs: {}, when: "" })),
    ...moreReads(company).flatMap(({ id, inputs, when }) =>
      functions.filter((each) => each.id === id).map((called) => ({ called, inputs, when }))
    ),
  ];
  for (const { called, inputs, when } of reads) {
    let best: { answer: Value; who: string } | null = null;
    for (const who of ["Admin", CUSTOMER, ORGANIZER, ...ALL_ROLES, STRANGER]) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: one call after another keeps the order
        const args = { ...(await freshInputs(company, called)), ...inputs };
        const answer = await ask(company.as(who).query, called.id, args);
        best ??= { answer, who };
        if (!isEmpty(answer)) {
          best = { answer, who };
          break;
        }
      } catch {
        // Not for this person: the access record says so.
      }
    }
    if (best) {
      const [area] = called.id.split(":");
      const answer = answerLines(plain(best.answer, labels));
      const lines = [
        `${called.id}${when && ` when ${when}`} for ${best.who}`,
        ...(ORDER_IS_LUCK.has(called.id)
          ? [...answer].sort((left, right) => (left < right ? -1 : 1))
          : answer),
      ];
      modules.set(area, `${modules.get(area) ?? ""}${lines.join("\n")}\n`);
    }
  }
  expect(compareWithRecord("answers", modules)).toBe("");
}
