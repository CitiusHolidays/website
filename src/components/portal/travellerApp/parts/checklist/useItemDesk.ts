"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
import { usePortalToast } from "@/components/portal/PortalToast";
import type { SaveState } from "../../SaveText";
import { OFFLINE_MESSAGE, useOffline } from "../../useOffline";
import { refusedWords } from "./checklistWords";
import { cleaned, type Item, type ServerList, sameItems } from "./itemEdits";

/** What is written here and not saved, with the draft it was written on. */
interface Edits {
  base: Item[];
  items: Item[];
}

const EMPTY: Item[] = [];

/**
 * Writing the trip's list. The server's draft stands until something is changed; from then on this
 * person's items do, until they are saved, dropped, or another person's draft is taken instead.
 */
export function useItemDesk(jobCardId: string, list: ServerList | undefined) {
  const saveDraft = useMutation(api.crm.travellerChecklists.saveDraft);
  const publishDraft = useMutation(api.crm.travellerChecklists.publish);
  const toast = usePortalToast();
  const offline = useOffline();
  const [edits, setEdits] = useState<Edits | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const running = useRef(false);

  const theirs = list?.draft ?? EMPTY;
  const items = edits?.items ?? theirs;
  const unsaved = edits !== null && !sameItems(edits.items, theirs);
  /** While it saves, the draft that arrives is this person's own. */
  const clash = unsaved && !saving && !sameItems(edits.base, theirs);
  const started = (list?.revision ?? 0) > 0;
  const published = list?.published ?? null;
  const changed = !(published && sameItems(items, published));

  /** One command at a time; a second press while it runs does nothing. */
  const run = async (step: () => Promise<void>) => {
    if (running.current) {
      return;
    }
    running.current = true;
    setSaving(true);
    await step().finally(() => {
      running.current = false;
      setSaving(false);
    });
  };
  /** Saves what is written here, if it is not saved yet, and gives the number to publish. */
  const store = async () => {
    const revision = list?.revision ?? 0;
    if (!unsaved && started) {
      return revision;
    }
    const saved = await saveDraft({ expectedRevision: revision, items: cleaned(items), jobCardId });
    setEdits(null);
    setProblem(null);
    return saved.revision;
  };

  let save: SaveState | undefined;
  if (saving) {
    save = { kind: "saving" };
  } else if (problem) {
    save = { kind: "failed", reason: problem };
  } else if (unsaved) {
    save = offline ? { kind: "offline" } : { kind: "unsaved" };
  } else if (savedAt) {
    save = { at: savedAt, kind: "saved" };
  }

  return {
    /** Something here is not what travellers read. */
    changed,
    clash,
    drop: () => {
      setEdits(null);
      setProblem(null);
    },
    edit: (change: (items: readonly Item[]) => Item[]) => {
      setProblem(null);
      setSavedAt(null);
      setEdits((now) => ({ base: now?.base ?? theirs, items: change(now?.items ?? theirs) }));
    },
    items,
    /** Goes on from the other person's draft with this person's items. */
    keepMine: () => setEdits((now) => now && { ...now, base: theirs }),
    offline,
    /** Throws what the server said, for the question that is open. */
    publish: () =>
      run(async () => {
        if (offline) {
          throw new Error(OFFLINE_MESSAGE);
        }
        const expectedRevision = await store();
        await publishDraft({ expectedRevision, jobCardId, shown: true });
        toast.success(published ? "Checklist published again" : "Checklist published");
      }),
    published,
    save,
    saveDraft: () =>
      run(async () => {
        if (offline) {
          setProblem("You are offline. Your changes are still here: save them when you are back.");
          return;
        }
        try {
          await store();
          setSavedAt(Date.now());
        } catch (cause) {
          setProblem(refusedWords(cause));
        }
      }),
    saving,
    started,
    takeAway: () =>
      run(async () => {
        if (offline) {
          throw new Error(OFFLINE_MESSAGE);
        }
        await publishDraft({
          expectedRevision: list?.revision ?? 0,
          jobCardId,
          shown: false,
        });
        toast.success("Travellers no longer see the checklist");
      }),
    unsaved,
  };
}

export type ItemDesk = ReturnType<typeof useItemDesk>;
