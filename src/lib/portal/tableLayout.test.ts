import { describe, expect, test } from "bun:test";
import { fitLayout, moveColumn, orderColumns } from "./tableLayout";

const column = (id: string, over: Partial<Parameters<typeof fitLayout>[0][number]> = {}) => ({
  hideable: true,
  id,
  kind: "data" as const,
  sortable: true,
  ...over,
});
const COLUMNS = [
  column("code", { hideable: false, kind: "identity" }),
  column("client"),
  column("dates"),
  column("status", { hideable: false }),
  column("actions", { hideable: false, kind: "action", sortable: false }),
];
const ids = (columns: { id: string }[]) => columns.map(({ id }) => id).join(" ");

describe("the order of columns", () => {
  test("the name stays first and the buttons last, whatever the order says", () => {
    expect(ids(orderColumns(COLUMNS, ["actions", "status", "dates", "client", "code"]))).toBe(
      "code status dates client actions"
    );
  });
  test("without an order nothing moves", () => {
    expect(ids(orderColumns(COLUMNS, []))).toBe(ids(COLUMNS));
    expect(ids(orderColumns(COLUMNS, ["gone"]))).toBe(ids(COLUMNS));
  });
  test("a column nobody ordered stays behind its neighbour, and none is lost or doubled", () => {
    expect(ids(orderColumns(COLUMNS, ["status", "client", "client", "gone"]))).toBe(
      "code status client dates actions"
    );
  });
  test("one step up or down, and not past the ends", () => {
    expect(moveColumn(COLUMNS, "dates", -1)).toEqual(["dates", "client", "status"]);
    expect(moveColumn(COLUMNS, "client", -1)).toEqual(["client", "dates", "status"]);
    expect(moveColumn(COLUMNS, "status", 1)).toEqual(["client", "dates", "status"]);
  });
});

describe("a saved layout on the columns someone has", () => {
  const layout = {
    columns: ["code", "margin", "status", "client"],
    hidden: ["client", "status", "code"],
    sort: { columnId: "margin", direction: "asc" as const },
  };
  test("a column they do not have stays away, also as the sorting", () => {
    const fit = fitLayout(COLUMNS, layout);
    // Status and the name cannot be hidden, and dates is newer than the layout.
    expect(fit).toEqual({ order: layout.columns, shown: { client: false }, sort: null });
    expect(ids(orderColumns(COLUMNS, fit?.order ?? []))).not.toContain("margin");
  });
  test("a hidden column does not sort the list", () => {
    const sort = { columnId: "client", direction: "desc" as const };
    expect(fitLayout(COLUMNS, { ...layout, sort })?.sort).toBeNull();
    expect(fitLayout(COLUMNS, { ...layout, hidden: [], sort })?.sort).toEqual(sort);
  });
  test("one that fits nothing any more says so", () => {
    expect(fitLayout(COLUMNS, { columns: ["gone"], hidden: [], sort: null })).toBeNull();
  });
});
