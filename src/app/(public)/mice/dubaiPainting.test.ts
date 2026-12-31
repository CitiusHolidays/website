import { expect, test } from "bun:test";
import { paintingCrop } from "./dubaiPainting";

test("keeps the mask on the poster after wide and portrait object-cover crops", () => {
  expect(paintingCrop(1000, 400, 2, "50% 40%")).toEqual([1, 0.8, 0, (1 - 0.8) * 0.4]);
  expect(paintingCrop(400, 800, 2, "50% 40%")).toEqual([0.25, 1, 0.375, 0]);
});
