import { expect } from "vitest";
import { freshInputs, SECRET } from "./calls.fixture";
import type { Company } from "./company.fixture";
import { ask, everyFunction } from "./everyFunction.fixture";

/** Every function that takes a secret refuses a wrong one, also from an Admin. */
export async function checkSecrets(company: Company) {
  const guarded: string[] = [];
  const letIn: string[] = [];
  for (const called of await everyFunction()) {
    // biome-ignore lint/performance/noAwaitInLoops: one call after another keeps the order
    const args = await freshInputs(company, called);
    const secret = Object.keys(args).find((name) => args[name] === SECRET);
    if (called.isPublic && secret) {
      guarded.push(called.id);
      const call = { ...args, [secret]: `${SECRET.slice(0, -1)}X` };
      await ask(company.as("Admin")[called.kind], called.id, call).then(
        () => letIn.push(called.id),
        () => undefined
      );
    }
  }
  expect(letIn).toEqual([]);
  expect(guarded.length).toBeGreaterThan(15);
}
