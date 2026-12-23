import { describe, expect, test } from "bun:test";
import { desktopPinnedColumnClass, preparePortalColumns } from "@/lib/portal/portalDataGrid";

const OWN_COLOUR = /amber|red|blue|group-hover/u;

describe("Responsive data cards", () => {
  test("Models mobile presentation from typed column metadata", () => {
    const columns = preparePortalColumns([
      { id: "query", kind: "identity", label: "Query", render: () => "Q-0001" },
      { id: "workflow", kind: "status", label: "Workflow", render: () => "Pending" },
      { id: "audit", kind: "data", label: "Action", render: () => "Audit note" },
      { id: "open", kind: "action", label: "Open", render: () => "Open" },
    ]);

    expect(columns.map(({ id, mobile }) => [id, mobile])).toEqual([
      ["query", "primary"],
      ["workflow", "status"],
      ["audit", "secondary"],
      ["open", "action"],
    ]);
  });

  test("Pins only columns explicitly modeled as actions", () => {
    expect(desktopPinnedColumnClass("action", "header")).toContain("sticky -right-px");
    expect(desktopPinnedColumnClass("data", "cell")).toBe("");
    expect(desktopPinnedColumnClass(undefined, "cell")).toBe("");
  });

  test("Pins record identity to the left without using the action treatment", () => {
    expect(desktopPinnedColumnClass("identity", "header")).toContain("sticky left-0");
    expect(desktopPinnedColumnClass("identity", "cell")).toContain("sticky left-0");
    expect(desktopPinnedColumnClass("status", "cell")).toBe("");
    expect(desktopPinnedColumnClass("identity", "cell", "none")).toBe("");
  });

  test("Pinned cells take the row background, so no row state needs a pinned colour of its own", () => {
    for (const kind of ["identity", "action"]) {
      const className = desktopPinnedColumnClass(kind, "cell");
      expect(className).toContain("bg-inherit");
      expect(className).not.toMatch(OWN_COLOUR);
    }
  });
});
