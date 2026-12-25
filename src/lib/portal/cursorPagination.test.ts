import { describe, expect, test } from "bun:test";
import { shouldContinueCursorPage } from "./cursorPagination";

describe("Portal cursor pagination policy", () => {
  test("Fills past access-filtered source pages until the visible target is reached", () => {
    expect(
      shouldContinueCursorPage({
        automaticLoads: 0,
        loadedCount: 12,
        maxAutomaticLoads: 2,
        status: "CanLoadMore",
        targetCount: 50,
      })
    ).toBe(true);
    expect(
      shouldContinueCursorPage({
        automaticLoads: 0,
        loadedCount: 50,
        maxAutomaticLoads: 2,
        status: "CanLoadMore",
        targetCount: 50,
      })
    ).toBe(false);
  });

  test("Never drains the cursor after the visible target is filled", () => {
    expect(
      shouldContinueCursorPage({
        automaticLoads: 0,
        loadedCount: 50,
        maxAutomaticLoads: 2,
        status: "CanLoadMore",
        targetCount: 50,
      })
    ).toBe(false);
    expect(
      shouldContinueCursorPage({
        automaticLoads: 1,
        loadedCount: 20,
        maxAutomaticLoads: 2,
        status: "CanLoadMore",
        targetCount: 50,
      })
    ).toBe(true);
  });

  test("Stops automatic fill after a bounded number of sparse pages", () => {
    expect(
      shouldContinueCursorPage({
        automaticLoads: 2,
        loadedCount: 1,
        maxAutomaticLoads: 2,
        status: "CanLoadMore",
        targetCount: 50,
      })
    ).toBe(false);
  });

  test("Keeps reading while there is no row at all, and stops at the end of the list", () => {
    const empty = (status: "CanLoadMore" | "Exhausted" | "LoadingMore") =>
      shouldContinueCursorPage({
        automaticLoads: 40,
        loadedCount: 0,
        maxAutomaticLoads: 2,
        status,
        targetCount: 50,
      });
    expect(empty("CanLoadMore")).toBe(true);
    expect(empty("LoadingMore")).toBe(false);
    expect(empty("Exhausted")).toBe(false);
  });
});
