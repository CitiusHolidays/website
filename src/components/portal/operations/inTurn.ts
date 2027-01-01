/** A change for many people that stopped on the way: those before it are saved. */
export class StoppedHalfWay extends Error {
  readonly done: number;
  readonly total: number;

  constructor(done: number, total: number, cause: unknown) {
    super("Stopped half way", { cause });
    this.done = done;
    this.total = total;
  }
}

/** Hears after every step how many are done. */
export type OnStep = (done: number, total: number) => void;

/**
 * A few at a time, one part after the other. The people of a trip share its rooms and its saved counts,
 * so changes sent side by side would run into each other on the server.
 */
export async function partsInTurn<Item, Result>(
  items: readonly Item[],
  size: number,
  change: (part: Item[]) => Promise<Result>,
  onStep?: OnStep
) {
  for (let done = 0; done < items.length; done += size) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: Going in turn is what this function is for.
      await change(items.slice(done, done + size));
    } catch (error) {
      throw items.length > size ? new StoppedHalfWay(done, items.length, error) : error;
    }
    onStep?.(Math.min(done + size, items.length), items.length);
  }
}

/** The same for a function that takes one at a time. */
export const inTurn = <Item, Result>(
  items: readonly Item[],
  change: (item: Item) => Promise<Result>,
  onStep?: OnStep
) => partsInTurn(items, 1, ([item]) => change(item), onStep);
