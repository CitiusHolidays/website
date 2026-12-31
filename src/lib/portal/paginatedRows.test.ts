import { describe, expect, test } from "bun:test";
import { mergeFocusedRow, pageAfterRowsChange, shouldResetLoadedPage } from "./paginatedRows";

describe("Paginated row semantics", () => {
  test("Keeps the visible page for a prefix-preserving cursor append", () => {
    expect(shouldResetLoadedPage(["a", "b"], ["a", "b", "c"])).toBe(false);
  });

  test("Returns to page one when a filter replaces the loaded result set", () => {
    expect(shouldResetLoadedPage(["a", "b", "c"], ["b"])).toBe(true);
    expect(shouldResetLoadedPage(["a", "b"], ["b", "a"])).toBe(true);
  });

  test("Prepends one focused row and removes cursor duplicates without reordering the page", () => {
    const rows = [
      { id: "a", value: 1 },
      { id: "b", value: 2 },
      { id: "b", value: 3 },
    ];
    expect(mergeFocusedRow(rows, { id: "focus", value: 0 })).toEqual([
      { id: "focus", value: 0 },
      { id: "a", value: 1 },
      { id: "b", value: 2 },
    ]);
    expect(mergeFocusedRow(rows, { id: "b", value: 9 })).toEqual([
      { id: "b", value: 9 },
      { id: "a", value: 1 },
    ]);
  });
});

describe("The page after rows change", () => {
  const ids = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => `r-${from + index}`);
  const same = (rows: string[]) => ({ loaded: rows, shown: rows });
  const at = (
    pageIndex: number,
    previous: { loaded: string[]; shown: string[] },
    next: { loaded: string[]; shown: string[] },
    advance = false
  ) => pageAfterRowsChange({ advance, next, pageIndex, pageSize: 25, previous });

  test("Next on a full last page opens the page the new rows start", () => {
    expect(at(1, same(ids(1, 50)), same(ids(1, 60)), true)).toBe(2);
  });

  test("a load that brings nothing leaves the page alone", () => {
    expect(at(1, same(ids(1, 50)), same(ids(1, 50)), true)).toBe(1);
  });

  test("rows added to a part-full page stay on it", () => {
    expect(at(1, same(ids(1, 30)), same(ids(1, 80)))).toBe(1);
  });

  test("a new first row starts the list again, because every page moved", () => {
    expect(at(1, same(ids(1, 50)), same(["new", ...ids(1, 50)]), true)).toBe(0);
  });

  test("a sort that puts new rows among those already shown starts the list again", () => {
    const loaded = ids(1, 30);
    const next = [...loaded, "a-1"];
    expect(at(1, same(loaded), { loaded: next, shown: ["a-1", ...loaded] })).toBe(0);
    expect(at(1, same(loaded), { loaded: next, shown: next })).toBe(1);
  });

  test("a sorted page stays the page it is when a list reads its own rows", () => {
    const loaded = ids(1, 60);
    const input = { advance: false, keepsPage: true, pageIndex: 1, pageSize: 25 };
    const previous = same(loaded);
    const added = { loaded: [...loaded, "a-1"], shown: ["a-1", ...loaded] };
    expect(pageAfterRowsChange({ ...input, next: added, previous })).toBe(1);
    expect(pageAfterRowsChange({ ...input, next: same(["other"]), previous })).toBe(0);
  });

  test("a sort that adds rows after the page on screen leaves it", () => {
    const loaded = ids(1, 75);
    const next = { loaded: [...loaded, "a-1"], shown: [...ids(1, 60), "a-1", ...ids(61, 75)] };
    expect(at(1, same(loaded), next)).toBe(1);
    expect(at(2, same(loaded), next)).toBe(0);
  });

  test("fewer rows never leave an empty page", () => {
    expect(at(2, same(ids(1, 60)), same(ids(1, 20)))).toBe(0);
  });
});
