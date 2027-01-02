import { knowLastAnswers } from "@convex/everyFunction/moment.fixture";
import { afterEach, expect } from "vitest";
import { endOfWalk, installPageClock, settle } from "./pageClock";

/** What `scripts/flow-worker.ts` does for its walks, for those that Vitest runs. */
installPageClock();
knowLastAnswers(() => settle());
afterEach(async () => {
  expect(await endOfWalk()).toEqual([]);
});
