/** 11:30 on a Thursday in India, when both clocks agree on the day. */
export const NOW = Date.parse("2026-11-12T06:00:00Z");
export const TRIP = { travelEndDate: "2026-12-15", travelStartDate: "2026-12-10" } as const;

const STRIDE = 16_807;
const LARGEST = 2_147_483_647;
const RealDate = Date;
let moment = NOW;
let turn = 0;

/** What the clock says in the test, for whoever writes "now" instead of a time. */
export const currentMoment = () => moment;
export const setMoment = (time: number) => {
  moment = time;
};
/** Codes and ids that are made up on the way start again, so that two runs can be compared. */
export const restartCodes = () => {
  turn = 0;
};

/** The usual Date, except that its "now" is the moment set above. */
class StoppedDate extends RealDate {
  constructor(...given: [] | [number]) {
    super(...(given.length === 0 ? ([moment] as const) : given));
  }
  static override now() {
    return moment;
  }
}

const madeUp = () => {
  turn = (turn * STRIDE + 7) % LARGEST;
  return turn / LARGEST;
};

/**
 * The same moment, secrets and codes on every run, and no way out to the network. It uses nothing of
 * a test runner, because the staff flows run without one. Gives back what lets the network, timers
 * and codes go on: the date stays, or every trip here would soon be over.
 */
export function stopTheWorld(environment: Record<string, string>) {
  setMoment(NOW);
  restartCodes();
  const { console, crypto, fetch, setTimeout } = globalThis;
  const { getRandomValues, randomUUID } = crypto;
  const { error } = console;
  const { random } = Math;
  Object.assign(process.env, environment);
  Object.assign(globalThis, {
    Date: StoppedDate,
    fetch: () => Promise.reject(new Error("The made-up company has no network")),
    // What is scheduled waits until the test runs it.
    setTimeout: () => 0,
  });
  Object.assign(crypto, {
    getRandomValues: <Filled extends ArrayBufferView>(array: Filled) => {
      if (array instanceof Uint8Array) {
        for (const [index] of array.entries()) {
          array[index] = Math.floor(madeUp() * 256);
        }
      }
      return array;
    },
    randomUUID: () => {
      turn += 1;
      return `10000000-0000-4000-8000-${String(turn).padStart(12, "0")}`;
    },
  });
  Math.random = madeUp;
  console.error = () => undefined;
  return function goOn() {
    Object.assign(globalThis, { fetch, setTimeout });
    Object.assign(crypto, {
      getRandomValues: getRandomValues.bind(crypto),
      randomUUID: randomUUID.bind(crypto),
    });
    Math.random = random;
    console.error = error;
  };
}

const setDate = (date: typeof RealDate | typeof StoppedDate) =>
  Object.assign(globalThis, { Date: date });
const LAST_ANSWERS_MS = 100;
let lastAnswers = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, LAST_ANSWERS_MS);
  });
/** For whoever knows when the last answer is in, and has no need to wait for so long. */
export function knowLastAnswers(areIn: typeof lastAnswers) {
  lastAnswers = areIn;
}

/**
 * Does the work on the made-up date, for tests that share a process with others. The real date comes
 * back once the last answers are in: a clock on a page that never goes back would keep it.
 */
export async function onTheMadeUpDate<Result>(work: () => Promise<Result>) {
  setDate(StoppedDate);
  try {
    return await work();
  } finally {
    await lastAnswers();
    setDate(RealDate);
  }
}

/** A command id that is the same on every run. */
export const commandId = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
