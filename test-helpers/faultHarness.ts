/**
 * Work that crosses to an outside service, or runs in steps, can break at every crossing. This runs
 * it once for each way it can break, then the way staff or a retry would run it again, and checks
 * what must hold in the end: nothing lost, nothing doubled, nothing stuck.
 *
 * The steps are found by running the work, so a new step is broken too without a word here. A
 * failure names the fault, and FAULT="3 after" runs only that one. See docs/FAULT_HARNESS.md.
 */

/**
 * before: the step fails and did nothing. after: it did its work, and the answer was lost.
 * twice: it is delivered two times, as a service or a queue may do.
 */
const FAULTS = ["before", "after", "twice"] as const;
export type FaultKind = (typeof FAULTS)[number];

/**
 * Wraps one crossing: a call to a service, or one transaction of a worker. `faults` leaves out what
 * cannot happen to it: a read changes nothing, and nobody sends an action's own transaction twice.
 */
export type Cross = <Result>(
  step: string,
  run: () => Promise<Result>,
  faults?: readonly FaultKind[]
) => Promise<Result>;

/** What a broken step throws: the words of Node, whose `fetch` also carries an action's own calls. */
const LOST = "fetch failed";

interface Plan {
  at: number;
  kind: FaultKind | "none";
}

function crossingsOf(plan: Plan, lost = LOST) {
  const steps: { faults: readonly FaultKind[]; name: string }[] = [];
  const cross: Cross = async (name, run, faults = FAULTS) => {
    steps.push({ faults, name });
    if (steps.length !== plan.at) {
      return await run();
    }
    if (plan.kind === "before") {
      throw new TypeError(lost);
    }
    if (plan.kind === "after") {
      await run();
      throw new TypeError(lost);
    }
    const first = await run();
    return plan.kind === "twice" ? await run() : first;
  };
  return { cross, steps };
}

const ASKED_PATTERN = /^(\d+) (before|after|twice)$/;

function askedFor({ at, kind }: Plan) {
  const { FAULT: asked } = process.env;
  if (!asked) {
    return true;
  }
  if (!ASKED_PATTERN.test(asked)) {
    throw new Error('FAULT must name a step and a fault, like "3 after"');
  }
  return asked === `${at} ${kind}`;
}

function failure<Cause>(title: string, cause: Cause) {
  const reason = cause instanceof Error ? cause.message : String(cause);
  // Assigned rather than passed: Convex's type check reads this file with an older library.
  return Object.assign(new Error(`${title}\n${reason}`), { cause });
}

export interface FaultyWork<World> {
  /** Must hold after the work was run again: nothing lost, doubled or stuck. */
  check: (world: World) => Promise<void> | void;
  /** Must hold right after the break too, before anybody tries again. */
  checkBroken?: (world: World) => Promise<void> | void;
  /** The time that goes by before somebody tries again, for work that holds a claim for a while. */
  later?: (world: World) => Promise<void> | void;
  /** Other words for a broken step, for code that reads them. */
  lost?: string;
  /** A new world for each fault. */
  start: () => Promise<World>;
  /**
   * One try, as staff or the schedule would start it. It may throw or answer with a failure. Every
   * crossing goes through `cross`; `crossEveryStep` in actionCrossings.ts finds those of a Convex action.
   */
  work: (world: World, cross: Cross) => Promise<void>;
}

const quietly = (run: Promise<void>) => run.catch(() => undefined);

/** Returns the steps it found, so that a test can say how many it expects at least. */
export async function underEveryFault<World>({
  check,
  checkBroken,
  later,
  lost,
  start,
  work,
}: FaultyWork<World>) {
  const clean = crossingsOf({ at: 0, kind: "none" });
  const world = await start();
  await work(world, clean.cross);
  await check(world);
  // Pressed two times, or run by two schedules one after the other.
  await quietly(work(world, crossingsOf({ at: 0, kind: "none" }).cross));
  try {
    await check(world);
  } catch (cause) {
    throw failure("Run two times without any fault, the work broke its own rule.", cause);
  }
  const plans = clean.steps.flatMap(({ faults }, index) =>
    faults.map((kind) => ({ at: index + 1, kind }))
  );
  for (const plan of plans.filter(askedFor)) {
    const step = `step ${plan.at} of ${clean.steps.length} (${clean.steps[plan.at - 1]?.name})`;
    const broken = {
      after: `${step} did its work and its answer was lost`,
      before: `${step} failed before it did anything`,
      twice: `${step} was delivered two times`,
    }[plan.kind];
    const again = `Repeat it with FAULT="${plan.at} ${plan.kind}".`;
    // biome-ignore lint/performance/noAwaitInLoops: one fault at a time, so the first bad one stops the run.
    const hurt = await start();
    await quietly(work(hurt, crossingsOf(plan, lost).cross));
    try {
      await checkBroken?.(hurt);
    } catch (cause) {
      throw failure(`Right after a fault: ${broken}. ${again}`, cause);
    }
    await later?.(hurt);
    await quietly(work(hurt, crossingsOf({ at: 0, kind: "none" }).cross));
    try {
      await check(hurt);
    } catch (cause) {
      throw failure(`Run again after a fault: ${broken}. ${again}`, cause);
    }
  }
  return clean.steps.map(({ name }) => name);
}

function orders<Item>(items: readonly Item[]): Item[][] {
  return items.length < 2
    ? [[...items]]
    : items.flatMap((item, index) =>
        orders(items.filter((_, other) => other !== index)).map((rest) => [item, ...rest])
      );
}

const MOST_MESSAGES = 5;

/**
 * Messages of a service arrive in any order, and more than once. Whatever the order, the end is the
 * same. Every order runs, each with its first message sent again at the end.
 */
export async function inEveryOrder<World, Message extends { name: string }>({
  deliver,
  messages,
  result,
  start,
}: {
  deliver: (world: World, message: Message) => Promise<void>;
  messages: readonly Message[];
  /** What the order may not change, written so that two ends can be compared as text. */
  result: (world: World) => Promise<string>;
  start: () => Promise<World>;
}) {
  if (messages.length > MOST_MESSAGES) {
    throw new Error(`Every order of more than ${MOST_MESSAGES} messages takes too long`);
  }
  let expected: string | undefined;
  for (const order of orders(messages)) {
    const sent = [...order, ...order.slice(0, 1)];
    // biome-ignore lint/performance/noAwaitInLoops: one order at a time, each in its own world.
    const world = await start();
    for (const message of sent) {
      // biome-ignore lint/performance/noAwaitInLoops: the order is what is tried.
      await deliver(world, message);
    }
    const end = await result(world);
    expected ??= end;
    if (end !== expected) {
      throw new Error(
        `The order of the messages changed the end.\n  In order: ${messages.map(({ name }) => name).join(", ")}\n    ${expected}\n  As: ${sent.map(({ name }) => name).join(", ")}\n    ${end}`
      );
    }
  }
}

/**
 * A refusal that is called final is never tried again, so nothing that staff can change may turn it
 * into a success. Each remedy is tried in a new world: refuse, change that one thing, try the same
 * again.
 */
export async function finalRefusalsAreFinal<World>({
  attempt,
  remedies,
  start,
}: {
  /** The same request each time. Says how it ended. */
  attempt: (world: World) => Promise<"accepted" | "refused for now" | "refused for good">;
  remedies: Record<string, (world: World) => Promise<void>>;
  start: () => Promise<World>;
}) {
  for (const [name, remedy] of Object.entries(remedies)) {
    // biome-ignore lint/performance/noAwaitInLoops: one remedy at a time, each in its own world.
    const world = await start();
    const first = await attempt(world);
    if (first === "accepted") {
      throw new Error("Nothing was refused, so there is nothing to check");
    }
    await remedy(world);
    const second = await attempt(world);
    if (second !== "accepted") {
      throw new Error(
        first === "refused for good"
          ? `The refusal is called final, but after "${name}" the request should go through. Call it retryable.`
          : `After "${name}" the same request is still refused, so it can never go through.`
      );
    }
  }
}
