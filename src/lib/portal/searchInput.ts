/**
 * Pause after the last key before typed text becomes a query and a URL. The first letters wait
 * longer than most people pause between keys, so a six-letter word sends three searches, not six.
 */
const FIRST_LETTERS = 3;
const FIRST_LETTERS_DELAY_MS = 150;
const SEARCH_DELAY_MS = 90;

export interface PortalSearchInput {
  /** Commit pending text without waiting for the pause (Enter, blur). */
  commitNow: () => void;
  /** Receives committed text. The latest handler wins. */
  connect: (commit: (text: string) => void) => void;
  getText: () => string;
  /** Replace the text from outside the box and drop anything still pending. */
  reset: (text: string) => void;
  /** While an IME composes, pending text waits for the composition to end. */
  setComposing: (composing: boolean) => void;
  /** Stop the pending commit, if any. */
  stop: () => void;
  subscribe: (listener: () => void) => () => void;
  /** Hand over pending text for a caller that commits it itself; null when nothing is pending. */
  takePending: () => string | null;
  type: (text: string) => void;
}

/**
 * Holds what the search box shows, apart from the committed search that drives the query and URL.
 * Only the box subscribes, so a key press does not render the workspace.
 */
export function createPortalSearchInput(initialText: string): PortalSearchInput {
  const listeners = new Set<() => void>();
  let text = initialText;
  let pending = false;
  let composing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let commit: (text: string) => void = () => undefined;

  const show = (next: string) => {
    if (next === text) {
      return;
    }
    text = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const stopTimer = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const takePending = () => {
    stopTimer();
    if (!pending) {
      return null;
    }
    pending = false;
    return text;
  };
  const commitNow = () => {
    composing = false;
    const next = takePending();
    if (next !== null) {
      commit(next);
    }
  };
  const schedule = () => {
    stopTimer();
    if (!pending || composing) {
      return;
    }
    const letters = text.trim().length;
    if (letters === 0) {
      commitNow();
      return;
    }
    timer = setTimeout(
      commitNow,
      letters > FIRST_LETTERS ? SEARCH_DELAY_MS : FIRST_LETTERS_DELAY_MS
    );
  };

  return {
    commitNow,
    connect: (nextCommit) => {
      commit = nextCommit;
    },
    getText: () => text,
    reset: (next) => {
      stopTimer();
      pending = false;
      show(next);
    },
    setComposing: (next) => {
      composing = next;
      schedule();
    },
    stop: stopTimer,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    takePending,
    type: (next) => {
      pending = true;
      show(next);
      schedule();
    },
  };
}
