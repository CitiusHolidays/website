import { ConvexError } from "convex/values";

/** How the two commands over old values run: page by page, until the last one. */

const MOST_TRIES = 5;
const WAIT_MS = 1000;
/** An action may take ten minutes. What is left after eight is for the next run. */
const LONGEST_RUN_MS = 8 * 60_000;
const wait = () => new Promise<void>((resolve) => setTimeout(resolve, WAIT_MS));

/** One page, again when it met another save. What it says no to itself it says no to every time. */
async function tryStep<Step>(run: () => Promise<Step>, tries = 1): Promise<Step> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ConvexError || tries >= MOST_TRIES) {
      throw error;
    }
    await wait();
    return await tryStep(run, tries + 1);
  }
}

/** Every page, one after the other. A page that an import still holds up is asked for again. */
export async function runPages<Notes>(
  run: () => Promise<{
    changed: number;
    importsRunning: number;
    next: object | null;
    notes: Notes;
  }>,
  addNotes: (left: Notes, right: Notes) => Notes,
  noNotes: Notes
) {
  const startedAt = Date.now();
  let changed = 0;
  let notes = noNotes;
  let secondsWaited = 0;
  let isDone = false;
  while (!isDone && Date.now() - startedAt < LONGEST_RUN_MS) {
    // biome-ignore lint/performance/noAwaitInLoops: each page goes on where the last one stopped.
    const step = await tryStep(run);
    changed += step.changed;
    notes = addNotes(notes, step.notes);
    isDone = step.next === null;
    if (step.importsRunning > 0) {
      secondsWaited += WAIT_MS / 1000;
      await wait();
    }
  }
  return {
    changed,
    isDone,
    notes,
    seconds: Math.ceil((Date.now() - startedAt) / 1000),
    secondsWaited,
  };
}
