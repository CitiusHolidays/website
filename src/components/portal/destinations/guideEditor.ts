import type { DestinationGuideContent } from "@convex/lib/destinationGuide";
import { mapMutationError } from "@/lib/portal/runMutation";
import {
  contentOf,
  differingParts,
  type GuideText,
  guideProblems,
  type PartKey,
  textOf,
  withParts,
} from "./guideText";

/** The page as the server has it. */
export interface StoredGuide {
  draft: DestinationGuideContent;
  revision: number;
  updatedAt: number;
  updatedByName: string;
}

export interface GuideEditorState {
  /** Someone else changed the same parts. Nothing is saved until this person chooses. */
  clash: { by: string; parts: PartKey[]; theirs: GuideText } | null;
  /** Someone else removed the page. */
  gone: boolean;
  /** Why the server refused the last save. */
  problem: string | null;
  savedAt: number;
  saving: boolean;
  text: GuideText;
  /** Something on screen is not on the server. */
  unsaved: boolean;
}

interface GuideEditorOptions {
  /** Runs `run` after `ms`, unless the function it returns is called first. */
  later: (run: () => void, ms: number) => () => void;
  now: () => number;
  save: (written: {
    content: DestinationGuideContent;
    expectedRevision: number;
  }) => Promise<{ revision: number }>;
}

const AUTOSAVE_MS = 800;

/**
 * One destination page being written: what is on screen and its saving. Text that cannot be saved
 * yet, such as half a pair, waits here with everything else. Another person's change to other parts
 * joins what is written here; only a part both changed needs a choice.
 */
export function createGuideEditor(start: StoredGuide, { later, now, save }: GuideEditorOptions) {
  /** The page the server holds, as far as this editor knows. */
  let stored = textOf(start.draft);
  let { revision } = start;
  let stopWaiting: (() => void) | null = null;
  let sending: Promise<void> | null = null;
  /** A command such as publishing runs: a save now would name a revision that is about to change. */
  let holding = false;
  /** What the server sent while a save or a command was on its way. */
  let heard: StoredGuide | null = null;
  let state: GuideEditorState = {
    clash: null,
    gone: false,
    problem: null,
    savedAt: start.updatedAt,
    saving: false,
    text: stored,
    unsaved: false,
  };
  const listeners = new Set<() => void>();

  const set = (next: Partial<GuideEditorState>) => {
    const text = next.text ?? state.text;
    state = { ...state, ...next, unsaved: differingParts(text, stored).length > 0 };
    for (const listener of listeners) {
      listener();
    }
  };

  const stopTimer = () => {
    stopWaiting?.();
    stopWaiting = null;
  };
  const canSend = () =>
    state.unsaved &&
    !(state.saving || state.clash || state.gone || holding) &&
    guideProblems(state.text).length === 0;

  const wait = () => {
    stopTimer();
    stopWaiting = later(() => {
      stopWaiting = null;
      send();
    }, AUTOSAVE_MS);
  };

  const meet = (guide: StoredGuide) => {
    if (guide.revision <= revision) {
      return;
    }
    const { text } = state;
    const theirs = textOf(guide.draft, text);
    const mine = differingParts(text, stored);
    const others = new Set(differingParts(theirs, stored));
    const apart = new Set(differingParts(theirs, text));
    const open = new Set([...others, ...(state.clash?.parts ?? [])]);
    const parts = mine.filter((part) => open.has(part) && apart.has(part));
    const written = new Set(mine);
    const merged = withParts(
      text,
      theirs,
      [...others].filter((part) => !written.has(part))
    );
    stored = theirs;
    ({ revision } = guide);
    set({
      clash: parts.length > 0 ? { by: guide.updatedByName, parts, theirs } : null,
      problem: null,
      savedAt: guide.updatedAt,
      text: merged,
    });
    if (canSend()) {
      wait();
    }
  };

  const takeHeard = () => {
    const news = heard;
    heard = null;
    if (news) {
      meet(news);
    }
  };

  const saveOnce = async () => {
    const sent = state.text;
    set({ problem: null, saving: true });
    try {
      const saved = await save({ content: contentOf(sent), expectedRevision: revision });
      stored = sent;
      ({ revision } = saved);
      set({ savedAt: now(), saving: false });
    } catch (error) {
      set({ problem: mapMutationError(error, "Not saved. Try again."), saving: false });
    }
    takeHeard();
    if (canSend() && !state.problem && !stopWaiting) {
      wait();
    }
  };

  function send() {
    stopTimer();
    if (canSend()) {
      sending = saveOnce();
    }
    return sending;
  }

  /** Saves now, and again what was typed meanwhile. True when everything on screen is on the server. */
  const flush = async (): Promise<boolean> => {
    await sending;
    if (!canSend()) {
      return !state.unsaved;
    }
    await send();
    return state.problem ? false : flush();
  };

  const show = (text: GuideText) => {
    if (text !== state.text) {
      set({ text });
      wait();
    }
  };

  return {
    change: (edit: (text: GuideText) => GuideText) => show(edit(state.text)),
    /** Runs a command on the saved page, such as publishing it, and learns its new revision. */
    command: async (run: (expectedRevision: number) => Promise<{ revision: number }>) => {
      holding = true;
      try {
        ({ revision } = await run(revision));
      } finally {
        holding = false;
        takeHeard();
        if (canSend()) {
          wait();
        }
      }
    },
    /** Lets go of what is not on the server. */
    discard: () => {
      stopTimer();
      set({ clash: null, problem: null, text: stored });
    },
    flush,
    getState: () => state,
    /** This person's version of the parts both changed goes over the other one, which they were shown. */
    keepMine: () => {
      set({ clash: null });
      send();
    },
    /** The saved page as this person found it. */
    openedWith: start.draft,
    /** The page each time the server sends it; null once someone removed it. */
    serverSent: (guide: StoredGuide | null) => {
      if (!guide) {
        stopTimer();
        set({ clash: null, gone: true, problem: null });
      } else if (state.saving || holding) {
        heard = guide;
      } else {
        meet(guide);
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Their version of the parts both changed; everything else written here stays. */
    takeTheirs: () => {
      if (state.clash) {
        const { parts, theirs } = state.clash;
        set({ clash: null, text: withParts(state.text, theirs, parts) });
        if (canSend()) {
          wait();
        }
      }
    },
  };
}

export type GuideEditor = ReturnType<typeof createGuideEditor>;
