import { expect, test } from "bun:test";
import { nextFlockSize, paintingCrop } from "./alpinePainting";

test("every flock size can open the scene and the next pass always changes formation", () => {
  const sizes = [1, 2, 3];
  expect([0, 0.5, 0.999].map((sample) => nextFlockSize(0, sample))).toEqual(sizes);
  for (const previous of sizes) {
    expect(new Set([nextFlockSize(previous, 0), nextFlockSize(previous, 0.999)])).toEqual(
      new Set(sizes.filter((size) => size !== previous))
    );
  }
});

test("keeps the mask on the poster after wide and portrait object-cover crops", () => {
  expect(paintingCrop(1000, 400, 2, "50% 40%")).toEqual([1, 0.8, 0, (1 - 0.8) * 0.4]);
  expect(paintingCrop(400, 800, 2, "50% 40%")).toEqual([0.25, 1, 0.375, 0]);
});
