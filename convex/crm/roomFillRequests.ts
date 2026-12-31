import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { decideRoomFillStart, type RoomFillStart } from "./roomFillStart";

/** Changes that follow each other this closely, such as the batches of an import, are one run. */
const QUIET_MS = 5000;
/** A trip that keeps changing still gets its rooms after this long. */
const LONGEST_WAIT_MS = 60_000;

interface Requests {
  asked: Set<string>;
  paused: boolean;
  starts: Map<string, Promise<RoomFillStart>>;
}
const requests = new WeakMap<object, Requests>();

function requestsOf(ctx: MutationCtx) {
  const known = requests.get(ctx) ?? {
    asked: new Set<string>(),
    paused: false,
    starts: new Map(),
  };
  requests.set(ctx, known);
  return known;
}

/** The writes of a room run itself ask for no other run. */
export function pauseRoomFillRequests(ctx: MutationCtx) {
  requestsOf(ctx).paused = true;
}

/**
 * Asks for the rooms of a trip to be looked at again, in a moment. Called for every change that can
 * matter to a room; many changes together are one run. While automatic rooms are off, or the trip waits
 * for its button, only a change of somebody who has or had a room asks (`touchesRoom`), and the run
 * then moves nobody.
 */
export async function requestRoomFill(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  touchesRoom = false
) {
  const known = requestsOf(ctx);
  if (known.paused || known.asked.has(jobCardId)) {
    return;
  }
  const now = Date.now();
  const start = known.starts.get(jobCardId) ?? decideRoomFillStart(ctx, jobCardId);
  known.starts.set(jobCardId, start);
  if (!((await start) === "by_itself" || touchesRoom) || known.asked.has(jobCardId)) {
    return;
  }
  known.asked.add(jobCardId);
  const waiting = await ctx.db
    .query("roomFillRequests")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .unique();
  // A run that failed leaves its request behind; the next change starts it again.
  const isLost = waiting !== null && waiting.dueAt < now - LONGEST_WAIT_MS;
  if (waiting && !isLost) {
    const dueAt = Math.min(now + QUIET_MS, waiting.askedAt + LONGEST_WAIT_MS);
    await ctx.db.patch("roomFillRequests", waiting._id, { dueAt });
    return;
  }
  if (waiting) {
    await ctx.db.delete("roomFillRequests", waiting._id);
  }
  await ctx.db.insert("roomFillRequests", { askedAt: now, dueAt: now + QUIET_MS, jobCardId });
  await ctx.scheduler.runAfter(QUIET_MS, internal.crm.roomFill.fillWhenQuiet, { jobCardId });
}
