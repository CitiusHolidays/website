/**
 * Random cases for rules that must hold whatever staff do: "any order of steps adds up". Each case
 * comes from a numbered seed, so a failure names the seed and the steps that led to it and can be
 * repeated. No clock and no Math.random: the same commit always runs the same cases.
 *
 * RANDOM_CASES=2000 runs that many cases instead of the few a normal run takes, and
 * RANDOM_CASES=417-417 runs only case 417.
 */
export interface RandomCase {
  /** True once in `outOf` times. */
  chance: (outOf: number) => boolean;
  /** A whole number from `least` to `most`, both included. */
  int: (least: number, most: number) => number;
  /** Writes down a step, for the message when the case fails. */
  note: (step: string) => void;
  pick: <T>(choices: readonly T[]) => T;
}

/** Park and Miller's generator: small, repeatable, and good enough to shuffle steps. */
function randomCase(seed: number, steps: string[]): RandomCase {
  // Neighbouring seeds start far apart.
  let state = ((seed * 7919 + 1) % 2_147_483_646) + 1;
  const below = (limit: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return Math.floor((state / 2_147_483_647) * limit);
  };
  return {
    chance: (outOf) => below(outOf) === 0,
    int: (least, most) => least + below(most - least + 1),
    note: (step) => {
      steps.push(step);
    },
    pick: (choices) => {
      if (choices.length === 0) {
        throw new Error("Nothing to pick from");
      }
      const choice = choices[below(choices.length)];
      // SAFETY: the list isn't empty and `below` stays under its length, so this is one of its values.
      return choice as (typeof choices)[number];
    },
  };
}

const CASES_PATTERN = /^(?:([1-9]\d*)-)?([1-9]\d*)$/;

/** The first and last case to run. */
function requestedCases(usualCases: number) {
  const asked = process.env.RANDOM_CASES;
  if (!asked) {
    return { first: 1, last: usualCases };
  }
  const [, first = "1", last] = CASES_PATTERN.exec(asked) ?? [];
  if (!last || Number(first) > Number(last)) {
    throw new Error("RANDOM_CASES must be a number of cases, or the first and last like 401-800");
  }
  return { first: Number(first), last: Number(last) };
}

export async function forRandomCases(
  usualCases: number,
  check: (random: RandomCase) => Promise<void> | void
) {
  const { first, last } = requestedCases(usualCases);
  for (let seed = first; seed <= last; seed += 1) {
    const steps: string[] = [];
    try {
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time, so the first broken one stops the run.
      await check(randomCase(seed, steps));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      const failure = new Error(
        [
          `Random case ${seed} broke the rule. Repeat it with RANDOM_CASES=${seed}-${seed}.`,
          ...steps.map((step, index) => `  ${index + 1}. ${step}`),
          reason,
        ].join("\n")
      );
      // Assigned rather than passed: Convex's type check reads this file with an older library.
      throw Object.assign(failure, { cause });
    }
  }
}
