import { ConvexError } from "convex/values";
import type { ActionCtx } from "../../_generated/server";

const TRIES = 7;
const FIRST_WAIT_MS = 60;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sends a mutation again when it fails for any reason but a refusal of its own. */
export async function sendAgain<Answer>(send: () => Promise<Answer>): Promise<Answer> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: each try follows the one that failed.
      return await send();
    } catch (error) {
      if (error instanceof ConvexError || attempt === TRIES) {
        throw error;
      }
      // Spread out, so that those who lost the same race do not meet again.
      await wait(FIRST_WAIT_MS * 2 ** (attempt - 1) * (0.5 + Math.random()));
    }
  }
}

/**
 * The same context, whose mutations go through `sendAgain`. Convex gives up on a mutation after a
 * few lost races for a busy record, and many uploads and workers move the same trip's numbers. A
 * mutation that lost such a race wrote nothing. One whose answer was lost on the way did write, so a
 * mutation called through this must bear being sent twice: above all, it never deletes a stored file
 * that the first one gave to somebody.
 */
export function withSteadyWrites(ctx: ActionCtx): ActionCtx {
  const runMutation: ActionCtx["runMutation"] = (mutation, ...args) =>
    sendAgain(() => ctx.runMutation(mutation, ...args));
  return { ...ctx, runMutation };
}
