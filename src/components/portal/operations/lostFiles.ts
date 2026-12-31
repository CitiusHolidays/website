import { useSyncExternalStore } from "react";
import { isRuntimeNumber, isRuntimeString } from "@/lib/runtimeValues";

/**
 * Passports that were dropped and did not get in, by trip, so that they are still named after the
 * window was closed. A file's name is often a person's name: it stays in this browser, never on the
 * server, and goes when the file is dropped again, when the note is closed, or after two weeks.
 */
export interface LostFile {
  at: number;
  id: string;
  name: string;
  trip: string;
  why: string;
}

const KEY = "citius:operations:lost-files";
const KEPT_MS = 14 * 86_400_000;
const NONE: readonly LostFile[] = [];

const listeners = new Set<() => void>();
let saved = "";
let files = NONE;

function parse(text: string) {
  try {
    const list: Partial<LostFile>[] = JSON.parse(text || "[]");
    const oldest = Date.now() - KEPT_MS;
    return list.filter(
      (one): one is LostFile =>
        isRuntimeNumber(one.at) &&
        one.at > oldest &&
        [one.id, one.name, one.trip, one.why].every(isRuntimeString)
    );
  } catch {
    return NONE;
  }
}

function read() {
  let text = saved;
  try {
    text = window.localStorage.getItem(KEY) ?? "";
  } catch {
    // A browser that refuses storage keeps them for this visit only.
  }
  if (text !== saved) {
    saved = text;
    files = parse(text);
  }
  return files;
}

/** Changes the list of one trip. */
export function changeLostFiles(
  trip: string,
  change: (list: readonly LostFile[]) => readonly LostFile[]
) {
  const now = read();
  files = [
    ...now.filter((one) => one.trip !== trip),
    ...change(now.filter((one) => one.trip === trip)),
  ];
  saved = JSON.stringify(files);
  try {
    window.localStorage.setItem(KEY, saved);
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
export const useLostFiles = () => useSyncExternalStore(subscribe, read, () => NONE);

/** Without the files of these names: one goes for each file that is dropped again. */
export function withoutNames(list: readonly LostFile[], names: readonly string[]) {
  const again = [...names];
  return list.filter(({ name }) => {
    const at = again.indexOf(name);
    if (at >= 0) {
      again.splice(at, 1);
    }
    return at < 0;
  });
}
