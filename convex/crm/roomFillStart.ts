import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { type OperationalControlKey, resolveOperationalControl } from "./lib/operationalControls";

export const AUTOMATIC_ROOMS_CONTROL = "operations.automatic_rooms" satisfies OperationalControlKey;

/**
 * The switch, and since when it stands as it does. `at` only matters for a switch with an end time,
 * which a query leaves to the next change.
 */
export async function resolveRoomsSwitch(ctx: QueryCtx, at: number) {
  const { enabled } = await resolveOperationalControl(ctx, AUTOMATIC_ROOMS_CONTROL, { at });
  if (!enabled) {
    return { enabled, since: 0 };
  }
  const row = await ctx.db
    .query("operationalControlStates")
    .withIndex("by_key", (q) => q.eq("key", AUTOMATIC_ROOMS_CONTROL))
    .first();
  return { enabled, since: row?.updatedAt ?? 0 };
}
type RoomsSwitch = Awaited<ReturnType<typeof resolveRoomsSwitch>>;

export const areRoomsAutomatic = async (ctx: QueryCtx, at: number) =>
  (await resolveRoomsSwitch(ctx, at)).enabled;

/**
 * Whether the CRM may fill the rooms of a trip by itself. New trips fill by themselves. A trip that
 * already had people when Automatic rooms was switched on waits until a person presses "fill the
 * rooms", so that nothing happens to it by surprise; after that it is like any other. The answer is
 * stored with the first look, so no later change of people, hotel or limit can turn it round.
 */
export type RoomFillStart =
  /** Fills by itself. */
  | "by_itself"
  /** Had people before the switch: offers the button, and moves nobody until it is pressed. */
  | "waits"
  /** Nobody is on the trip yet, so there is nothing to decide. */
  | "nobody_yet"
  /** Automatic rooms are off. */
  | "off";

const startOf = (ctx: QueryCtx, jobCardId: Id<"jobCards">) =>
  ctx.db
    .query("roomFillStarts")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .unique();

const firstPerson = (ctx: QueryCtx, jobCardId: Id<"jobCards">) =>
  ctx.db
    .query("travellers")
    .withIndex("by_jobCardId_createdAt", (q) => q.eq("jobCardId", jobCardId))
    .first();

/** The last change the CRM made by itself. What staff did is listed beside those, and is none. */
export async function lastFilling(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const runs = ctx.db
    .query("roomFillRuns")
    .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", jobCardId))
    .order("desc");
  for await (const run of runs) {
    if (!run.byStaff) {
      return run;
    }
  }
  return null;
}

/**
 * Whether what is stored still holds. A trip that was new under an earlier period of the switch had
 * people when it was switched on again, unless the CRM has filled its rooms before.
 */
async function stillHolds(ctx: QueryCtx, start: Doc<"roomFillStarts">, onSince: number) {
  if (start.state !== "new" || start.decidedAt >= onSince) {
    return true;
  }
  return (await lastFilling(ctx, start.jobCardId)) !== null;
}

export async function roomFillStart(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  { enabled, since }: RoomsSwitch
): Promise<RoomFillStart> {
  if (!enabled) {
    return "off";
  }
  const start = await startOf(ctx, jobCardId);
  if (start && (await stillHolds(ctx, start, since))) {
    return start.state === "waits" ? "waits" : "by_itself";
  }
  const person = await firstPerson(ctx, jobCardId);
  if (!person) {
    return "nobody_yet";
  }
  // In the same moment nobody can say which came first, so it waits.
  return person.createdAt <= since ? "waits" : "by_itself";
}

async function save(
  ctx: MutationCtx,
  jobCardId: Id<"jobCards">,
  state: Doc<"roomFillStarts">["state"]
) {
  const start = await startOf(ctx, jobCardId);
  const row = { decidedAt: Date.now(), jobCardId, state };
  if (start) {
    await ctx.db.replace("roomFillStarts", start._id, row);
  } else {
    await ctx.db.insert("roomFillStarts", row);
  }
}

/** The same answer for a change that may start a run, stored so that it stays. */
export async function decideRoomFillStart(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const control = await resolveRoomsSwitch(ctx, Date.now());
  const answer = await roomFillStart(ctx, jobCardId, control);
  if (answer === "by_itself" || answer === "waits") {
    const start = await startOf(ctx, jobCardId);
    if (!(start && (await stillHolds(ctx, start, control.since)))) {
      await save(ctx, jobCardId, answer === "waits" ? "waits" : "new");
    }
  }
  return answer;
}

/**
 * Whether this change can still be taken back on its own: not one from before the first filling was
 * undone, which emptied the rooms the CRM had given.
 */
export async function isRunCurrent(ctx: QueryCtx, run: Doc<"roomFillRuns">) {
  const start = await startOf(ctx, run.jobCardId);
  return start?.state !== "waits" && !(start?.state === "asked" && run.createdAt < start.decidedAt);
}

/**
 * The filling of the press on the button, while its way back is open: since that press the CRM gives the
 * rooms, whatever changes came later. Also one whose way back has begun and is not at its end.
 */
export async function openFirstFilling(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  const start = await startOf(ctx, jobCardId);
  if (!start || start.state === "new") {
    return null;
  }
  const runs = ctx.db
    .query("roomFillRuns")
    .withIndex("by_jobCardId_and_createdAt", (q) => q.eq("jobCardId", jobCardId))
    .order("desc");
  for await (const run of runs) {
    if (run.isFirst) {
      const isBegun = run.undoneByName !== undefined;
      const isOpen = start.state === "asked" ? run.createdAt >= start.decidedAt : isBegun;
      return isOpen && run.undoneAt === undefined ? run : null;
    }
  }
  return null;
}

/** Whether the first filling is undone and nobody pressed the button again since. */
export async function isWaitingForPress(ctx: QueryCtx, jobCardId: Id<"jobCards">) {
  return (await startOf(ctx, jobCardId))?.state === "waits";
}

/** Somebody pressed the button: from now on the trip works like any other. */
export async function startRoomFill(ctx: MutationCtx, jobCardId: Id<"jobCards">) {
  const wasWaiting = (await decideRoomFillStart(ctx, jobCardId)) === "waits";
  if (wasWaiting) {
    await save(ctx, jobCardId, "asked");
  }
  return wasWaiting;
}

/** The run of that press is undone: the trip offers its button again. */
export const waitForRoomFill = (ctx: MutationCtx, jobCardId: Id<"jobCards">) =>
  save(ctx, jobCardId, "waits");
