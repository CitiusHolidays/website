import { isRuntimeString } from "../runtimeValues";
export const PORTAL_NAV_PERSISTENCE_KEYS = {
  collapsedPanels: "portal-nav-panel-collapsed",
  expandedGroups: "portal-nav-expanded-groups",
  expandedSections: "portal-nav-expanded-sections",
  expandedShortcuts: "portal-nav-expanded-shortcuts",
} as const;

/** The desktop sidebar's area panel, the only entry `collapsedPanels` holds today. */
export const PORTAL_AREA_PANEL = "panel";

/** Due soon, the only entry `expandedSections` holds today. */
export const PORTAL_DUE_SOON_SECTION = "due-soon";

/** `panel` is the rail with its area panel open, `rail` is the rail alone, `plain` has no rail. */
export type PortalSidebarForm = "panel" | "plain" | "rail";

/** The sidebar last drawn in this browser, so the next page load starts at its width. */
export const PORTAL_SIDEBAR_COOKIE = "portal-sidebar";
const PORTAL_SIDEBAR_COOKIE_SECONDS = 31_536_000;

export function readPortalSidebarForm(value: string | undefined): PortalSidebarForm {
  return value === "rail" || value === "plain" ? value : "panel";
}

/** Holds a layout word and nothing about the person. Only portal pages receive it. */
export function portalSidebarCookie(form: PortalSidebarForm): string {
  return `${PORTAL_SIDEBAR_COOKIE}=${form}; Path=/portal; Max-Age=${PORTAL_SIDEBAR_COOKIE_SECONDS}; SameSite=Lax`;
}

export function rememberPortalSidebar(form: PortalSidebarForm) {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from older Safari and Firefox.
  document.cookie = portalSidebarCookie(form);
}

export interface PortalNavPreferences {
  collapsedPanels: Set<string>;
  expandedGroups: Set<string>;
  expandedSections: Set<string>;
  expandedShortcuts: Set<string>;
}

interface StorageReader {
  getItem: (key: string) => string | null;
}

interface StorageWriter {
  setItem: (key: string, value: string) => void;
}

type PortalNavStorage = StorageReader & StorageWriter;

const SERVER_PORTAL_NAV_PREFERENCES: PortalNavPreferences = {
  collapsedPanels: new Set(),
  expandedGroups: new Set(),
  expandedSections: new Set(),
  expandedShortcuts: new Set(),
};
const PORTAL_NAV_STORAGE_KEYS = new Set<string>(Object.values(PORTAL_NAV_PERSISTENCE_KEYS));
const portalNavPreferenceListeners = new Set<() => void>();
let portalNavPreferencesSnapshot: PortalNavPreferences | null = null;

function readStoredSet(storage: StorageReader, key: string): Set<string> {
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return new Set();
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((value): value is string => isRuntimeString(value)))
      : new Set();
  } catch {
    return new Set();
  }
}

export function createInitialPortalNavPreferences(): PortalNavPreferences {
  return {
    collapsedPanels: new Set(),
    expandedGroups: new Set(),
    expandedSections: new Set(),
    expandedShortcuts: new Set(),
  };
}

export function getPortalNavStorage(
  storageAccessor: () => PortalNavStorage | null = () => window.localStorage
): PortalNavStorage | null {
  try {
    return storageAccessor();
  } catch {
    return null;
  }
}

export function readPortalNavPreferences(storage: StorageReader | null): PortalNavPreferences {
  if (!storage) {
    return createInitialPortalNavPreferences();
  }
  return {
    collapsedPanels: readStoredSet(storage, PORTAL_NAV_PERSISTENCE_KEYS.collapsedPanels),
    expandedGroups: readStoredSet(storage, PORTAL_NAV_PERSISTENCE_KEYS.expandedGroups),
    expandedSections: readStoredSet(storage, PORTAL_NAV_PERSISTENCE_KEYS.expandedSections),
    expandedShortcuts: readStoredSet(storage, PORTAL_NAV_PERSISTENCE_KEYS.expandedShortcuts),
  };
}

export function writePortalNavPreference(
  storage: StorageWriter | null,
  key: (typeof PORTAL_NAV_PERSISTENCE_KEYS)[keyof typeof PORTAL_NAV_PERSISTENCE_KEYS],
  value: Set<string>
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify([...value]));
  } catch {
    // Ignore browser storage failures; navigation remains usable for the current session.
  }
}

export function getPortalNavPreferencesSnapshot(): PortalNavPreferences {
  if (!portalNavPreferencesSnapshot) {
    portalNavPreferencesSnapshot = readPortalNavPreferences(getPortalNavStorage());
  }
  return portalNavPreferencesSnapshot;
}

export function getPortalNavServerSnapshot(): PortalNavPreferences {
  return SERVER_PORTAL_NAV_PREFERENCES;
}

export function subscribePortalNavPreferences(listener: () => void): () => void {
  portalNavPreferenceListeners.add(listener);
  const handleStorage = (event: StorageEvent) => {
    if (!event.key || PORTAL_NAV_STORAGE_KEYS.has(event.key)) {
      portalNavPreferencesSnapshot = readPortalNavPreferences(getPortalNavStorage());
      listener();
    }
  };

  window.addEventListener("storage", handleStorage);
  return () => {
    portalNavPreferenceListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function updatePortalNavPreference(
  preference: keyof PortalNavPreferences,
  value: Set<string>
): void {
  portalNavPreferencesSnapshot = {
    ...getPortalNavPreferencesSnapshot(),
    [preference]: new Set(value),
  };
  writePortalNavPreference(getPortalNavStorage(), PORTAL_NAV_PERSISTENCE_KEYS[preference], value);
  for (const listener of portalNavPreferenceListeners) {
    listener();
  }
}
