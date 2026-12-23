import type { DayPlanDay } from "@convex/lib/dayPlan";
import { mapMutationError } from "@/lib/portal/runMutation";
import { type Plan, planDays, planFromDays, planProblems } from "./planEdits";

/** A draft as the server has it. */
export interface StoredDraft {
  days: DayPlanDay[];
  id: string;
  revision: number;
  title: string;
  updatedAt: number;
  updatedByName: string | null;
}

/** Someone else's work, met while something here was not saved. "gone": the draft was published or thrown away. */
export type Theirs = { draft: StoredDraft; kind: "changed" } | { kind: "gone" };

export interface PlanEditorState {
  canRedo: boolean;
  canUndo: boolean;
  /** What the server last took from here, or gave: null until there is a draft. */
  draft: { id: string; revision: number } | null;
  /** Nothing is left to edit here: the draft went away while everything was saved. */
  ended: boolean;
  plan: Plan;
  /** Why the last save did not work. */
  problem: string | null;
  savedAt: number | null;
  saving: boolean;
  theirs: Theirs | null;
  /** Something on screen is not on the server. */
  unsaved: boolean;
}

/** What goes to the server, with the draft it was written on. */
export interface WrittenDraft {
  days: DayPlanDay[];
  /** Null when there was no draft. */
  draftId: string | null;
  expectedRevision: number;
  title: string;
}

interface PlanEditorOptions {
  /** Runs `run` after `ms`, unless the function it returns is called first. */
  later: (run: () => void, ms: number) => () => void;
  now: () => number;
  save: (written: WrittenDraft) => Promise<{ id: string; revision: number }>;
}

const AUTOSAVE_MS = 800;
const MAX_STEPS = 200;

/**
 * One plan being written, for the trip or for one group: what is on screen, the steps back, and its
 * saving. It lives outside the views, so both show the same draft and neither can lose it.
 */
export function createPlanEditor(
  start:
    | { draft: StoredDraft }
    | { plan: Plan /** Saved at once, without waiting for a change. */; save?: boolean },
  { later, now, save }: PlanEditorOptions
) {
  const first = "draft" in start ? start.draft : null;
  const firstPlan = "draft" in start ? planFromDays(start.draft) : start.plan;
  /** The plan the server holds; the same object while nothing is unsaved. */
  let stored: Plan | null = "save" in start && start.save ? null : firstPlan;
  let past: Plan[] = [];
  let future: Plan[] = [];
  /** The field being typed in: its letters are one step back, not one each. */
  let typing: string | null = null;
  let stopWaiting: (() => void) | null = null;
  let sending: Promise<void> | null = null;
  /** What the server sent while a save was on its way. */
  let heard: { draft: StoredDraft | null } | null = null;
  let state: PlanEditorState = {
    canRedo: false,
    canUndo: false,
    draft: first ? { id: first.id, revision: first.revision } : null,
    ended: false,
    plan: firstPlan,
    problem: null,
    savedAt: first?.updatedAt ?? null,
    saving: false,
    theirs: null,
    unsaved: stored !== firstPlan,
  };
  const listeners = new Set<() => void>();

  const set = (next: Partial<PlanEditorState>) => {
    const plan = next.plan ?? state.plan;
    state = {
      ...state,
      ...next,
      canRedo: future.length > 0,
      canUndo: past.length > 0,
      unsaved: plan !== stored,
    };
    for (const listener of listeners) {
      listener();
    }
  };

  const adopt = (draft: StoredDraft) => {
    const plan = planFromDays(draft);
    stored = plan;
    typing = null;
    set({
      draft: { id: draft.id, revision: draft.revision },
      plan,
      problem: null,
      savedAt: draft.updatedAt,
      theirs: null,
    });
  };

  /** Compares what the server sent with what this editor knows to be there. */
  const meet = (draft: StoredDraft | null) => {
    const known = state.draft;
    if (!draft) {
      if (known) {
        set(state.unsaved ? { problem: null, theirs: { kind: "gone" } } : { ended: true });
      }
      return;
    }
    const older = draft.id === known?.id && draft.revision <= known.revision;
    if (older) {
      return;
    }
    if (state.unsaved) {
      set({ problem: null, theirs: { draft, kind: "changed" } });
    } else {
      // Their steps are not this person's to take back.
      past = [];
      future = [];
      adopt(draft);
    }
  };

  const takeHeard = () => {
    const news = heard;
    heard = null;
    return news;
  };

  const stopTimer = () => {
    stopWaiting?.();
    stopWaiting = null;
  };

  const saveOnce = async () => {
    const sent = state.plan;
    const wrong = planProblems(sent).at(0);
    if (wrong) {
      const what = wrong.field === "time" || wrong.field === "endTime" ? "a time" : "a long text";
      set({ problem: `Not saved: ${what} needs putting right.` });
      return;
    }
    heard = null;
    set({ problem: null, saving: true });
    try {
      const draft = await save({
        days: planDays(sent),
        draftId: state.draft?.id ?? null,
        expectedRevision: state.draft?.revision ?? 0,
        title: sent.title,
      });
      stored = sent;
      set({ draft, savedAt: now(), saving: false });
    } catch (error) {
      set({ problem: mapMutationError(error, "Not saved. Try again."), saving: false });
    }
    const news = takeHeard();
    // "No draft" heard during a save that worked is from before it.
    if (news && (news.draft || state.problem)) {
      meet(news.draft);
    }
    if (canSend() && !state.problem && !stopWaiting) {
      wait();
    }
  };

  const canSend = () => state.unsaved && !(state.ended || state.saving || state.theirs);

  const send = () => {
    stopTimer();
    if (canSend()) {
      sending = saveOnce();
    }
    return sending;
  };

  /** Saves now, and again what was typed meanwhile. True when everything on screen is on the server. */
  const flush = async (): Promise<boolean> => {
    await sending;
    if (!canSend()) {
      return !(state.unsaved || state.theirs);
    }
    await send();
    return state.problem ? false : flush();
  };

  const wait = () => {
    stopTimer();
    if (!state.theirs) {
      stopWaiting = later(() => {
        stopWaiting = null;
        send();
      }, AUTOSAVE_MS);
    }
  };

  const show = (plan: Plan) => {
    set({ plan });
    wait();
  };

  return {
    /** `field` joins the letters typed in one field into one step back. */
    change: (edit: (plan: Plan) => Plan, field: string | null = null) => {
      const plan = edit(state.plan);
      if (plan === state.plan) {
        return;
      }
      if (!(field && field === typing)) {
        past = [...past.slice(1 - MAX_STEPS), state.plan];
      }
      typing = field;
      future = [];
      show(plan);
    },
    /** Lets go of what is not on the server. The desk opens the draft again as the server has it. */
    discard: () => {
      stopTimer();
      stored = state.plan;
      set({ ended: true, problem: null, theirs: null });
    },
    /**
     * Publishes or throws away the draft with `finish`, which gets it as last known, or null when
     * nothing was ever saved. When that works there is nothing left to edit here.
     */
    end: async (finish: (draft: PlanEditorState["draft"]) => Promise<void>) => {
      stopTimer();
      await sending;
      try {
        await finish(state.theirs?.kind === "changed" ? state.theirs.draft : state.draft);
      } catch (error) {
        if (canSend()) {
          wait();
        }
        throw error;
      }
      stored = state.plan;
      set({ ended: true, problem: null, theirs: null });
    },
    /** The field was left: what is typed next, even there, is a step of its own. */
    endTyping: () => {
      typing = null;
    },
    flush,
    getState: () => state,
    /** This person's version goes over the other one, which was shown to them. */
    keepMine: () => {
      const { theirs } = state;
      if (theirs) {
        stored = null;
        set({
          draft:
            theirs.kind === "changed"
              ? { id: theirs.draft.id, revision: theirs.draft.revision }
              : null,
          problem: null,
          theirs: null,
        });
        send();
      }
    },
    redo: () => {
      const plan = future.at(-1);
      if (plan) {
        future = future.slice(0, -1);
        past = [...past, state.plan];
        typing = null;
        show(plan);
      }
    },
    /** The server's draft each time it changes; null when there is none. */
    serverSent: (draft: StoredDraft | null) => {
      if (state.saving) {
        heard = { draft };
      } else {
        meet(draft);
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Their version comes on screen, and one step back returns this person's. */
    takeTheirs: () => {
      const { theirs } = state;
      if (theirs?.kind === "changed") {
        past = [...past, state.plan];
        future = [];
        adopt(theirs.draft);
      } else if (theirs) {
        stored = state.plan;
        set({ ended: true, theirs: null });
      }
    },
    /** Puts the last change in order. It is part of that change, not a step of its own. */
    tidy: (edit: (plan: Plan) => Plan) => {
      const plan = edit(state.plan);
      if (plan !== state.plan && past.length > 0) {
        show(plan);
      }
    },
    undo: () => {
      const plan = past.at(-1);
      if (plan) {
        past = past.slice(0, -1);
        future = [...future, state.plan];
        typing = null;
        show(plan);
      }
    },
  };
}

export type PlanEditor = ReturnType<typeof createPlanEditor>;
