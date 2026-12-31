import { useSyncExternalStore } from "react";

/*
 * The one thing the game last said: "+120 points, Kedarnath Temple is lit". It is shown on the map
 * and read out once by a screen reader, from the single live region in GameSession.
 */

export interface Said {
  detail: string;
  /** False for something only a screen reader needs, such as the lamp an arrow key moved to. */
  isShown: boolean;
  title: string;
  /** Goes up each time, so that the same words twice are still two messages. */
  turn: number;
}

const listeners = new Set<() => void>();
let latest: Said | null = null;

function publish(title: string, detail: string, isShown: boolean) {
  latest = { detail, isShown, title, turn: (latest?.turn ?? 0) + 1 };
  for (const listener of listeners) {
    listener();
  }
}

export const say = (title: string, detail: string) => publish(title, detail, true);
export const readOut = (title: string, detail: string) => publish(title, detail, false);

export function unsay() {
  if (latest) {
    latest = null;
    for (const listener of listeners) {
      listener();
    }
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const silence = () => null;

export function useSaid(): Said | null {
  return useSyncExternalStore(subscribe, () => latest, silence);
}
