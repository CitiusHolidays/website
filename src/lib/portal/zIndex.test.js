import { describe, expect, test } from "bun:test";
import { PORTAL_Z, PORTAL_Z_INDEX } from "./zIndex";

describe("Portal z-index stack", () => {
  test("Toolbar stays below header chrome so header dropdowns are not covered", () => {
    expect(PORTAL_Z_INDEX.toolbar).toBeLessThan(PORTAL_Z_INDEX.chrome);
  });

  test("The panel's edge covers a stuck toolbar and stays below the sidebar", () => {
    expect(PORTAL_Z_INDEX.panelEdge).toBeGreaterThan(PORTAL_Z_INDEX.toolbar);
    expect(PORTAL_Z_INDEX.panelEdge).toBeLessThan(PORTAL_Z_INDEX.chrome);
  });

  test("Header dropdowns sit above toolbar chrome layer", () => {
    expect(PORTAL_Z_INDEX.dropdownBackdrop).toBeGreaterThan(PORTAL_Z_INDEX.chrome);
    expect(PORTAL_Z_INDEX.dropdown).toBeGreaterThan(PORTAL_Z_INDEX.dropdownBackdrop);
  });

  test("The record drawer covers the phone header and stays below menus and dialogs", () => {
    expect(PORTAL_Z_INDEX.recordDrawer).toBeGreaterThan(PORTAL_Z_INDEX.chrome);
    expect(PORTAL_Z_INDEX.recordDrawer).toBeLessThan(PORTAL_Z_INDEX.dropdown);
    expect(PORTAL_Z_INDEX.recordDrawer).toBeLessThan(PORTAL_Z_INDEX.entityModal);
  });

  test("Command palette opens over every panel and record, and under a question and a preview", () => {
    for (const under of ["dropdown", "mobileDrawer", "recordDrawer", "entityModal"]) {
      expect(PORTAL_Z_INDEX.commandPalette).toBeGreaterThan(PORTAL_Z_INDEX[under]);
    }
    for (const over of ["nestedModal", "confirm"]) {
      expect(PORTAL_Z_INDEX.commandPalette).toBeLessThan(PORTAL_Z_INDEX[over]);
    }
  });

  test("Toasts sit above modals so validation feedback is visible", () => {
    expect(PORTAL_Z_INDEX.entityModal).toBeGreaterThan(PORTAL_Z_INDEX.mobileDrawer);
    expect(PORTAL_Z_INDEX.nestedModal).toBeGreaterThan(PORTAL_Z_INDEX.entityModal);
    expect(PORTAL_Z_INDEX.toast).toBeGreaterThan(PORTAL_Z_INDEX.nestedModal);
  });

  test("Confirm dialogs stay above toasts", () => {
    expect(PORTAL_Z_INDEX.confirm).toBeGreaterThan(PORTAL_Z_INDEX.toast);
  });

  test("PORTAL_Z_INDEX keys mirror PORTAL_Z keys", () => {
    expect(Object.keys(PORTAL_Z_INDEX).sort()).toEqual(Object.keys(PORTAL_Z).sort());
  });
});
