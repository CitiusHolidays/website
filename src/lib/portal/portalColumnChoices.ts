"use client";

import { useState, useSyncExternalStore } from "react";
import { isRuntimeBoolean } from "../runtimeValues";

/** Columns this person turned on or off. A column that is absent follows its own default. */
export type PortalColumnChoices = Readonly<Record<string, boolean>>;

const STORAGE_PREFIX = "portal-columns:";
const listeners = new Set<() => void>();
/** Keeps a choice for the visit when the browser refuses storage. */
const memory = new Map<string, string>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readRaw(key: string): string {
  try {
    return memory.get(key) ?? window.localStorage.getItem(key) ?? "";
  } catch {
    return memory.get(key) ?? "";
  }
}

function writeRaw(key: string, raw: string) {
  try {
    window.localStorage.setItem(key, raw);
    memory.delete(key);
  } catch {
    // Storage is full or blocked: the choice still holds until the page is closed.
    memory.set(key, raw);
  }
  for (const listener of listeners) {
    listener();
  }
}

function parseChoices(raw: string): PortalColumnChoices {
  if (!raw) {
    return {};
  }
  try {
    return Object.fromEntries(
      Object.entries(JSON.parse(raw) ?? {}).filter((entry): entry is [string, boolean] =>
        isRuntimeBoolean(entry[1])
      )
    );
  } catch {
    return {};
  }
}

/** Column choices for one table: remembered in this browser under `columnsId`, or kept in memory without it. */
export function usePortalColumnChoices(columnsId?: string) {
  const [local, setLocal] = useState("");
  const key = columnsId ? `${STORAGE_PREFIX}${columnsId}` : undefined;
  const stored = useSyncExternalStore(
    subscribe,
    () => (key ? readRaw(key) : ""),
    () => ""
  );
  const choices = parseChoices(key ? stored : local);
  /** Takes the place of every choice, for a saved layout. */
  const replace = (next: PortalColumnChoices) => {
    const raw = JSON.stringify(next);
    if (key) {
      writeRaw(key, raw);
    } else {
      setLocal(raw);
    }
  };
  const choose = (columnId: string, visible: boolean) =>
    replace({ ...choices, [columnId]: visible });
  return { choices, choose, replace };
}
