import { describe, expect, test } from "bun:test";
import {
  createInitialPortalNavPreferences,
  getPortalNavPreferencesSnapshot,
  getPortalNavServerSnapshot,
  getPortalNavStorage,
  portalSidebarCookie,
  readPortalNavPreferences,
  readPortalSidebarForm,
  updatePortalNavPreference,
  writePortalNavPreference,
} from "./portalNavPersistence";

describe("Portal navigation persistence", () => {
  test("Starts with deterministic empty preferences before client storage is restored", () => {
    expect(createInitialPortalNavPreferences()).toEqual({
      collapsedPanels: new Set(),
      expandedGroups: new Set(),
      expandedSections: new Set(),
      expandedShortcuts: new Set(),
    });
  });

  test("Restores only valid persisted navigation preference entries", () => {
    const storage = new Map<string, string>([
      ["portal-nav-panel-collapsed", '["panel", 3]'],
      ["portal-nav-expanded-groups", '["Enquiries", 12, "Job Cards"]'],
      ["portal-nav-expanded-shortcuts", '["/portal/queries", null]'],
      ["portal-nav-expanded-sections", "not-json"],
    ]);

    expect(
      readPortalNavPreferences({
        getItem: (key) => storage.get(key) ?? null,
      })
    ).toEqual({
      collapsedPanels: new Set(["panel"]),
      expandedGroups: new Set(["Enquiries", "Job Cards"]),
      expandedSections: new Set(),
      expandedShortcuts: new Set(["/portal/queries"]),
    });
  });

  test("Keeps navigation usable when browser storage access is blocked", () => {
    const unavailableStorage = getPortalNavStorage(() => {
      throw new Error("Storage is disabled");
    });

    expect(unavailableStorage).toBeNull();
    expect(readPortalNavPreferences(unavailableStorage)).toEqual(
      createInitialPortalNavPreferences()
    );
    expect(() => {
      writePortalNavPreference(
        unavailableStorage,
        "portal-nav-expanded-groups",
        new Set(["Sales"])
      );
    }).not.toThrow();
  });

  test("Keeps the SSR snapshot deterministic while updating the client navigation snapshot", () => {
    const serverSnapshot = getPortalNavServerSnapshot();
    const nextGroups = new Set(["Enquiries"]);

    updatePortalNavPreference("expandedGroups", nextGroups);

    expect(getPortalNavServerSnapshot()).toBe(serverSnapshot);
    expect(getPortalNavServerSnapshot().expandedGroups).toEqual(new Set());
    expect(getPortalNavPreferencesSnapshot().expandedGroups).toEqual(nextGroups);
  });

  test("Reads the remembered sidebar form from a cookie and refuses anything else", () => {
    expect(readPortalSidebarForm("rail")).toBe("rail");
    expect(readPortalSidebarForm("plain")).toBe("plain");
    expect(readPortalSidebarForm('panel"><script>')).toBe("panel");
    expect(readPortalSidebarForm(undefined)).toBe("panel");
    expect(portalSidebarCookie("rail")).toBe(
      "portal-sidebar=rail; Path=/portal; Max-Age=31536000; SameSite=Lax"
    );
  });
});
