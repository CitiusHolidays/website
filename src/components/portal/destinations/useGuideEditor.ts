"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import type { SaveState } from "../travellerApp/SaveText";
import { useOffline } from "../travellerApp/useOffline";
import type { Guide } from "./destinationWords";
import { createGuideEditor, type GuideEditorState } from "./guideEditor";
import { type FieldProblem, guideProblems } from "./guideText";

const later = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/** What the head says about the last save. `wrong` is the first thing that must be put right. */
function saveState(
  { clash, gone, problem, savedAt, saving, unsaved }: GuideEditorState,
  offline: boolean,
  wrong: string | null
): SaveState | undefined {
  if (clash || gone) {
    return;
  }
  if (offline && (unsaved || saving)) {
    // Shorter than the shared sentence, which a phone's head would cut off.
    return { kind: "failed", reason: "Offline, not saved yet" };
  }
  if (saving) {
    return { kind: "saving" };
  }
  if (problem) {
    return { kind: "failed", reason: "Not saved" };
  }
  if (wrong) {
    return { kind: "failed", reason: `Not saved: ${wrong}` };
  }
  return unsaved ? { kind: "unsaved" } : { at: savedAt, kind: "saved" };
}

/**
 * The page being written. It saves by itself a moment after the last letter, and what still waits
 * when the page is left goes at once. Only work that cannot go asks before it is lost.
 */
export function useGuideEditor(guide: Guide, gone: boolean) {
  const { draft, id, revision, updatedAt, updatedByName } = guide;
  const saveDraft = useMutation(api.crm.destinationGuides.saveDraft);
  const [editor] = useState(() =>
    createGuideEditor(
      { draft, revision, updatedAt, updatedByName },
      { later, now: Date.now, save: (written) => saveDraft({ ...written, guideId: id }) }
    )
  );
  const state = useSyncExternalStore(editor.subscribe, editor.getState, editor.getState);
  useEffect(() => {
    editor.serverSent(gone ? null : { draft, revision, updatedAt, updatedByName });
  }, [draft, editor, gone, revision, updatedAt, updatedByName]);

  const offline = useOffline();
  /** The pair or field being written. Nobody is told that it is not finished while they finish it. */
  const [inside, setInside] = useState<string | null>(null);
  const { clash, problem, text, unsaved } = state;
  const problems = guideProblems(text);
  const shown = problems.filter(({ field }) => field !== inside && !field.startsWith(`${inside}-`));
  const stuck =
    unsaved && Boolean(offline || problem || clash || state.gone || problems.length > 0);
  useUnsavedChangesGuard({ close: editor.discard, unsaved: stuck });
  const holdPage = useEffectEvent((event: BeforeUnloadEvent) => {
    if (unsaved) {
      editor.flush();
      event.preventDefault();
    }
  });
  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") {
        editor.flush();
      }
    };
    const hold = (event: BeforeUnloadEvent) => holdPage(event);
    window.addEventListener("beforeunload", hold);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("beforeunload", hold);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      // The page closed: what still waited for a pause in typing goes now.
      editor.flush();
    };
  }, [editor]);

  return {
    editor,
    offline,
    /** What must be put right, without the field that is being written. */
    problems: shown,
    save: (nameOf: (wrong: FieldProblem) => string) => {
      const [wrong] = shown;
      return saveState(state, offline, wrong ? nameOf(wrong) : null);
    },
    setInside,
    state,
  };
}

export type GuideDesk = ReturnType<typeof useGuideEditor>;
