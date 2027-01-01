import { fromAny } from "@total-typescript/shoehorn";

/** Counted in looks and not in time: loading a page's code stops the clock of this process too. */
const SAME_LOOKS = 12;
const MOST_LOOKS = 1500;
export const BETWEEN_LOOKS_MS = 4;
/** What the app itself does this soon belongs to the step before. A longer one is a reminder or a poll. */
const SOON_MS = 250;

const { clearTimeout: forget, setTimeout: start } = globalThis;
const due = new Set<unknown>();

/** Notes every short timer of the app, so that a look need not wait as long as the longest of them. */
function noteShortTimers() {
  const noted = (work: (...args: unknown[]) => void, wait = 0, ...args: unknown[]) => {
    const timer = start(() => {
      due.delete(timer);
      work(...args);
    }, wait);
    if (wait > 0 && wait <= SOON_MS) {
      due.add(timer);
    }
    return timer;
  };
  globalThis.setTimeout = fromAny(noted);
  globalThis.clearTimeout = fromAny((timer: Parameters<typeof forget>[0]) => {
    due.delete(timer);
    forget(timer);
  });
}
noteShortTimers();

export const pause = (wait: number) => new Promise<void>((resolve) => start(resolve, wait));

/** What is there once it is the same look after look, and the app has nothing more to do soon. */
export async function onceStill(
  idle: () => boolean,
  look: () => readonly string[],
  { looks = SAME_LOOKS } = {}
) {
  let same = 0;
  let last = "";
  for (let turn = 0; turn < MOST_LOOKS && same < looks; turn += 1) {
    const now = look().join("\n");
    same = idle() && due.size === 0 && now === last ? same + 1 : 0;
    last = now;
    // biome-ignore lint/performance/noAwaitInLoops: one look after another
    await pause(BETWEEN_LOOKS_MS);
  }
  return last;
}
