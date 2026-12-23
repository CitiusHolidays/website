"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { mapMutationError } from "@/lib/portal/runMutation";
import type { SaveState } from "../../SaveText";
import { useOffline } from "../../useOffline";
import type { TripPage } from "./useTripPage";

export const NOTE_LIMIT = 600;

/** What is typed, and the saved note it was typed over. */
interface Draft {
  over: string;
  text: string;
}

/**
 * The trip's own note, saved with a button. The server keeps no version of it, so the note it was
 * typed over is held here and sent along: when someone else saves another one meanwhile, the server
 * refuses, and this person chooses.
 */
export function useTripNote(jobCardId: string, { chosenId, note }: TripPage) {
  const setForTrip = useMutation(api.crm.destinationGuides.setForTrip);
  const offline = useOffline();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const running = useRef(false);
  const text = draft ? draft.text : note;
  const changed = draft !== null && draft.text.trim() !== note;
  // While it saves, the note that arrives is this person's own.
  const clash = changed && !saving && draft.over !== note;

  const undo = () => {
    setDraft(null);
    setProblem(null);
  };
  useUnsavedChangesGuard({ busy: () => saving, close: undo, unsaved: changed });

  const save = async () => {
    const sent = text.trim();
    const seen = { guideId: chosenId, note: draft ? draft.over : note };
    if (running.current || clash || offline) {
      return false;
    }
    let done = false;
    running.current = true;
    setSaving(true);
    setProblem(null);
    try {
      await setForTrip({ guideId: chosenId, jobCardId, note: sent, seen });
      // Typing goes on while it saves: what came after stays, over the note that is saved now.
      setDraft((now) => (now === null || now.text.trim() === sent ? null : { ...now, over: sent }));
      setSaved(true);
      done = true;
    } catch (cause) {
      setProblem(mapMutationError(cause, "Not saved. Try again."));
    }
    running.current = false;
    setSaving(false);
    return done;
  };

  /** What stands beside the buttons while there is something to save. */
  let state: SaveState | undefined;
  if (saving) {
    state = { kind: "saving" };
  } else if (changed && offline) {
    state = { kind: "offline" };
  } else if (changed && problem) {
    state = { kind: "failed", reason: problem };
  } else if (changed) {
    state = { kind: "unsaved" };
  }
  return {
    changed,
    clash,
    keepMine: () => {
      setProblem(null);
      setDraft({ over: note, text });
    },
    save,
    /** The note on screen was saved from here. */
    saved: saved && draft === null,
    saving,
    state,
    text,
    type: (next: string) => {
      setProblem(null);
      setDraft((now) => (next === note ? null : { over: now ? now.over : note, text: next }));
    },
    undo,
  };
}

export type TripNote = ReturnType<typeof useTripNote>;
