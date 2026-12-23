"use client";

import { type ComponentProps, createContext, use } from "react";
import type {
  SaveCurrentViewOptions,
  SavedViewRecord,
} from "@/components/portal/workspace/workspaceStateTypes";

export interface PortalNavShortcut {
  href: string;
  id: string;
  label: string;
}

export type PortalNavShortcuts = Record<string, PortalNavShortcut[]>;

export type PortalSavedView = SavedViewRecord;

export interface PortalChromeSavedViewActions {
  applySavedView?: (view: PortalSavedView) => void;
  deleteSavedView?: (view: PortalSavedView) => void | Promise<void>;
  /** Filters or a search are on, so there is a view to save. */
  filtersActive?: boolean;
  saveCurrentView?: (name: string, options?: SaveCurrentViewOptions) => Promise<void>;
  savedViews?: PortalSavedView[];
  toggleSavedViewFavorite?: (view: PortalSavedView) => void | Promise<void>;
}

export interface PortalChromeQuickAction {
  label: string;
  run: () => void;
}

/** `intent` goes on the control that opens the search, so its code is there by the press. */
export interface PortalCommandSearch {
  intent?: Pick<ComponentProps<"button">, "onFocus" | "onPointerEnter" | "onTouchStart">;
  open: () => void;
}

export interface PortalChromeValue {
  commandSearch: PortalCommandSearch | null;
  navShortcuts?: PortalNavShortcuts;
  quickAction: PortalChromeQuickAction | null;
  savedViewActions: PortalChromeSavedViewActions | null;
  setCommandSearch: (search: PortalCommandSearch | null) => void;
  setQuickAction: (action: PortalChromeQuickAction | null) => void;
  setSavedViewActions: (actions: PortalChromeSavedViewActions | null) => void;
}

const noopSetSavedViewActions = (): void => undefined;
const noopSetQuickAction = (): void => undefined;

export const PortalChromeContext = createContext<PortalChromeValue>({
  commandSearch: null,
  navShortcuts: undefined,
  quickAction: null,
  savedViewActions: null,
  setCommandSearch: () => undefined,
  setQuickAction: noopSetQuickAction,
  setSavedViewActions: noopSetSavedViewActions,
});

export function usePortalChrome(): PortalChromeValue {
  return use(PortalChromeContext);
}
