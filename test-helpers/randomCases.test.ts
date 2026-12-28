import { afterEach, expect, test } from "bun:test";
import { forRandomCases } from "./randomCases";

const asked = process.env.RANDOM_CASES;
afterEach(() => {
  if (asked === undefined) {
    delete process.env.RANDOM_CASES;
  } else {
    process.env.RANDOM_CASES = asked;
  }
});

/** What each case drew, so two runs can be compared. */
async function draws(range: string) {
  process.env.RANDOM_CASES = range;
  const drawn: number[][] = [];
  await forRandomCases(1, (random) => {
    drawn.push([random.int(1, 6), random.pick([10, 20, 30]), random.chance(2) ? 1 : 0]);
  });
  return drawn;
}

test("A case draws the same things alone as it does among the others", async () => {
  const all = await draws("400");
  expect(all).toHaveLength(400);
  expect(await draws("37-37")).toEqual(all.slice(36, 37));
  expect(new Set(all.map(([number]) => number))).toEqual(new Set([1, 2, 3, 4, 5, 6]));
  expect(new Set(all.map(([, choice]) => choice))).toEqual(new Set([10, 20, 30]));
});

test("A broken rule names its case and the steps before it", async () => {
  process.env.RANDOM_CASES = "5-9";
  const run = forRandomCases(1, (random) => {
    random.note("opened the door");
    throw new Error("It was locked");
  });
  await expect(run).rejects.toThrow(
    "Random case 5 broke the rule. Repeat it with RANDOM_CASES=5-5.\n  1. opened the door\nIt was locked"
  );
});

test("A range that makes no sense is refused instead of running nothing", async () => {
  await expect(draws("0")).rejects.toThrow("RANDOM_CASES must be");
  await expect(draws("9-5")).rejects.toThrow("RANDOM_CASES must be");
  await expect(draws("many")).rejects.toThrow("RANDOM_CASES must be");
});
